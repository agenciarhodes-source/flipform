import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getVerifiedSession } from '@/lib/auth';
import { can, getLeadScopeForRole } from '@/lib/rbac';
import { scopeFromStored } from './stored-scope';
import { operationPipelineWhere, operationLeadWhere, operationConversationWhere } from './policy';
import { getInboxConversationWhere, withInboxScope } from '@/lib/inbox/access';

/**
 * Read-only backend candidate. No route calls this yet; do not expose until all other
 * routes, SSR, jobs, and mutations are gated. No caller-controlled identity.
 * Existing RBAC and ownership must intersect with the operation boundary.
 */
export async function readOperationWorkspace() {
  const session = await getVerifiedSession();
  if (!session?.tenantId || !session.userId ||
      !can(session.role, 'PIPELINES_VIEW') || !can(session.role, 'LEADS_VIEW') ||
      !can(session.role, 'INBOX_VIEW')) return null;
  // Existing inbox restrictions are intersected, never replaced.
  const inbox = await withInboxScope(session);
  return prisma.$transaction(async tx => {
    const [membership, config, legacy] = await Promise.all([
      tx.tenantUser.findUnique({
        where: { tenantId_userId: { tenantId: session.tenantId, userId: session.userId } },
        select: { id: true, role: true, status: true, operationRestriction: {
          select: { grants: { where: { revokedAt: null }, select: { pipelineId: true } } },
        } },
      }),
      tx.operationAccessConfig.findUnique({
        where: { tenantId: session.tenantId },
        select: { enabled: true, _count: { select: { restrictions: true } }, operations: {
          select: { pipelineId: true, whatsappConnectionId: true,
            pipeline: { select: { isArchived: true } },
            whatsapp: { select: { status: true, revokedAt: true } },
          },
        } },
      }),
      tx.tenantWhatsAppConnection.findFirst({
        where: { tenantId: session.tenantId, status: 'connected' },
        orderBy: [{ connectedAt: 'asc' }, { id: 'asc' }], select: { id: true },
      }),
    ]);
    const scope = scopeFromStored(session, {
      membership: membership ? { ...membership, restriction: membership.operationRestriction } : null,
      config, legacyNumberId: legacy?.id ?? null,
    });
    if (scope.kind === 'deny' || scope.kind === 'legacy') return null;
    const [pipelines, leads, conversations] = await Promise.all([
      tx.pipeline.findMany({
        where: { AND: [operationPipelineWhere(scope), { isArchived: false }] },
        select: { id: true, name: true }, orderBy: { id: 'asc' }, take: 100,
      }),
      tx.lead.findMany({
        where: { AND: [operationLeadWhere(scope), getLeadScopeForRole(session)] },
        select: { id: true, pipelineId: true, stageId: true }, orderBy: { id: 'asc' }, take: 100,
      }),
      tx.conversation.findMany({
        where: { AND: [operationConversationWhere(scope), getInboxConversationWhere(inbox)] },
        select: { id: true, channel: true, whatsappConnectionId: true, leadId: true },
        orderBy: { id: 'asc' }, take: 100,
      }),
    ]);
    return { pipelines, leads, conversations };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
