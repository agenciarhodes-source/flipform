import { stagingOperationReadAllowed } from './staging-perimeter';
import type { Prisma } from '@prisma/client';
import { can, getLeadScopeForRole } from '../rbac';
import { numberScopeFor, numberScopeWhere } from '../inbox/number-access-rules';
import { scopeFromStored, type ScopeIdentity } from './stored-scope';
import { operationPipelineWhere, operationLeadWhere, operationConversationWhere } from './policy';
import type { ReadQuery } from './qa-read-policy';

/** Minimal operation read service. Staging mode additionally requires explicit server flags. Caller authenticates and verifies billing. */
export async function readOperationResource(tx: Prisma.TransactionClient, identity: ScopeIdentity, query: ReadQuery, mode: 'qa' | 'staging' = 'qa') {
  const tenantId = identity.tenantId;
  const permission = query.resource === 'pipelines' ? 'PIPELINES_VIEW' :
    query.resource === 'leads' ? 'LEADS_VIEW' : 'INBOX_VIEW';
  if (!tenantId || !identity.userId || !can(identity.role, permission)) return null;
  const loaded = await loadQaOperationScope(tx, identity, mode);
  if (!loaded) return null;
  const { scope, legacyNumberId } = loaded;
  const legacy = legacyNumberId === null ? null : { id: legacyNumberId };
  const idFilter = query.id === undefined ? {} : { id: query.id };
  const take = query.id ? 1 : 101;
  if (query.resource === 'pipelines') {
    return tx.pipeline.findMany({
      where: { AND: [operationPipelineWhere(scope), { isArchived: false }, idFilter] },
      select: { id: true, name: true }, orderBy: { id: 'asc' }, take,
    });
  }
  if (query.resource === 'leads') {
    return tx.lead.findMany({
      where: { AND: [operationLeadWhere(scope), getLeadScopeForRole(identity), { pipeline: { tenantId, isArchived: false }, stage: { pipeline: { tenantId } } }, idFilter] },
      select: { id: true, pipelineId: true, stageId: true }, orderBy: { id: 'asc' }, take,
    });
  }
  const [marked, settings, connections] = await Promise.all([
    tx.whatsAppNumberAccess.findMany({ where: { tenantId, userId: identity.userId }, select: { connectionId: true } }),
    tx.tenantWhatsAppSettings.findUnique({ where: { tenantId }, select: { unassignedViewerUserIds: true } }),
    tx.tenantWhatsAppConnection.findMany({ where: { tenantId, status: 'connected', revokedAt: null }, select: { id: true } }),
  ]);
  const connectedIds = new Set(connections.map(c => c.id));
  // If marked numbers are disconnected, do not silently interpret zero usable marks as all.
  if (identity.role !== 'owner' && marked.length && marked.every(m => !connectedIds.has(m.connectionId))) return [];
  const numberScope = numberScopeFor({
    role: identity.role, markedNumberIds: marked.map(m => m.connectionId).filter(id => connectedIds.has(id)),
    legacyNumberId: legacy?.id ?? null,
  });
  const legacyWhere = numberScopeWhere(numberScope);
  const ownerWhere: Prisma.ConversationWhereInput = identity.role !== 'agent' ? {} : {
    OR: [
      { assignedTo: identity.userId },
      { lead: { is: { tenantId, assignedTo: identity.userId } } },
      ...(settings?.unassignedViewerUserIds.includes(identity.userId) ? [
        { assignedTo: null, OR: [{ leadId: null }, { lead: { is: { tenantId, assignedTo: null } } }] },
      ] : []),
    ],
  };
  return tx.conversation.findMany({
    where: { AND: [
      operationConversationWhere(scope), ownerWhere,
      ...(legacyWhere ? [legacyWhere as Prisma.ConversationWhereInput] : []),
      { externalContactIdentity: { tenantId } },
      { OR: [{ leadId: null }, { lead: { is: { tenantId, pipeline: { tenantId, isArchived: false } } } }] },
      { OR: [{ channel: { not: 'whatsapp' }, whatsappConnectionId: null },
        { channel: 'whatsapp', whatsappConnectionId: { in: [...connectedIds] } },
        ...(legacy ? [{ channel: 'whatsapp', whatsappConnectionId: null }] : [])] },
      idFilter,
    ] },
    select: { id: true, channel: true, whatsappConnectionId: true, leadId: true }, orderBy: { id: 'asc' }, take,
  });
}

/** Shared resolver: synthetic QA by default; explicit staging admission only. */
export async function loadQaOperationScope(tx: Prisma.TransactionClient, identity: ScopeIdentity, mode: 'qa' | 'staging' = 'qa') {
  const tenantId = identity.tenantId;
  if (mode === 'staging' && !stagingOperationReadAllowed(process.env, tenantId)) return null;
  const [tenant, membership, config, legacy] = await Promise.all([
    tx.tenant.findUnique({ where: { id: tenantId }, select: { slug: true, status: true } }),
    tx.tenantUser.findUnique({
      where: { tenantId_userId: { tenantId, userId: identity.userId } },
      select: { id: true, role: true, status: true, operationRestriction: {
        select: { grants: { where: { revokedAt: null }, select: { pipelineId: true } } },
      } },
    }),
    tx.operationAccessConfig.findUnique({
      where: { tenantId },
      select: { enabled: true, _count: { select: { restrictions: true } }, operations: {
        select: { pipelineId: true, whatsappConnectionId: true,
          pipeline: { select: { isArchived: true } },
          whatsapp: { select: { status: true, revokedAt: true } },
        },
      } },
    }),
    tx.tenantWhatsAppConnection.findFirst({
      where: { tenantId, status: 'connected', revokedAt: null },
      orderBy: [{ connectedAt: 'asc' }, { id: 'asc' }], select: { id: true },
    }),
  ]);
  if (!tenant || tenant.status !== 'active' || (mode === 'qa' && !/^cc0[23]-qa-[a-z0-9-]+$/.test(tenant.slug))) return null;
  const scope = scopeFromStored(identity, {
    membership: membership ? { ...membership, restriction: membership.operationRestriction } : null,
    config, legacyNumberId: legacy?.id ?? null,
  });
  if (scope.kind === 'deny' || scope.kind === 'legacy') return null;
  return { scope, legacyNumberId: legacy?.id ?? null };
}
