import 'server-only';
import {manualSigningTenantEnabled,MANUAL_PROVIDER} from '@/lib/gojus/manual-signing-rules';

import { prisma } from '@/lib/prisma';
import { tenantHasFeature } from '@/lib/billing/tenant-features';
import { signedClosingReview } from './signed-review';
import { moveLeadToStage } from '@/lib/leads/move-stage';
import { enqueueAndDispatchWhatsAppDocumentMessage, enqueueAndDispatchWhatsAppTextMessage } from '@/lib/meta/whatsapp-outbound';
import { closingDocuments, readClosingTemplate } from './store';
import {
  CLOSING_RESEND_GAP_MS,
  closingInstruction,
  shouldMoveAfterSending,
  signingInstructions,
  templatesForCase,
  type SigningSituation,
} from './send-rules';

const SENT_ACTION = 'closing_documents.sent';

async function caseOf(tenantId: string, conversationId: string) {
  const row = await prisma.conversationDocumentCase.findUnique({ where: { conversationId }, select: { checklistId: true, tenantId: true } }).catch(() => null);
  return row && row.tenantId === tenantId ? row.checklistId : null;
}

async function lastSent(tenantId: string, conversationId: string) {
  const row = await prisma.auditLog.findFirst({
    where: { tenantId, entityType: 'conversation', entityId: conversationId, action: SENT_ACTION },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  }).catch(() => null);
  return row?.createdAt || null;
}

/** What the AI must know about the closing documents in this conversation, or null when off. */
export async function closingDocumentsContext(tenantId: string, conversationId: string) {
  // Do not run the old automatic flow alongside the explicitly authorized manual pilot.
  if(manualSigningTenantEnabled(tenantId))return null;
  if(await prisma.leadContract.findFirst({where:{tenantId,conversationId,provider:MANUAL_PROVIDER},select:{id:true}}).catch(()=>null))return null;
  const settings = await closingDocuments(tenantId).catch(() => null);
  if (!settings?.ready || !settings.enabled || !settings.storageReady || !settings.sendWhen.trim()) return null;
  const templates = templatesForCase(settings.templates, await caseOf(tenantId, conversationId));
  if (!templates.length) return null;
  const sentAt = await lastSent(tenantId, conversationId);
  const review = await signedClosingReview(tenantId,conversationId).catch(()=>null);
  return {
    templates,
    stageId: settings.stageId,
    instruction: closingInstruction({ sendWhen: settings.sendWhen, fileNames: templates.map((template) => template.name), sentAt, signedReview: review?.instruction }),
    sentAt,
  };
}

/**
 * Sends the files of this conversation's case as they are, then how to fill and sign them.
 * A second send only after an hour, so a repeated marker never floods the customer.
 */
export async function sendClosingDocuments(input: {
  tenantId: string;
  conversationId: string;
  agent: { id: string; name: string };
  situation: SigningSituation;
  requestKey: string;
  now?: Date;
}) {
  const now = input.now || new Date();
  const context = await closingDocumentsContext(input.tenantId, input.conversationId);
  if (!context) return { sent: 0, reason: 'off' as const };
  if (context.sentAt && now.getTime() - context.sentAt.getTime() < CLOSING_RESEND_GAP_MS) return { sent: 0, reason: 'recent' as const };

  const signedCheckEnabled = await tenantHasFeature(input.tenantId, 'closing_signed_check');
  const confirmedTemplates: Array<{ id: string; name: string }> = [];
  let sent = 0;
  for (const template of context.templates) {
    const file = await readClosingTemplate(input.tenantId, template.id);
    if (!file) continue;
    const result = await enqueueAndDispatchWhatsAppDocumentMessage({
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      idempotencyKey: `closing-${input.requestKey}-${template.id}`,
      aiSender: { agentId: input.agent.id, agentName: input.agent.name },
      file: { bytes: file.bytes, mimeType: file.mime, fileName: `${file.name}.${file.kind}` },
    }).catch(() => null);
    if (result && result.status !== 'failed') {
      sent += 1;
      if (signedCheckEnabled && result.status === 'sent') confirmedTemplates.push({ id: template.id, name: template.name });
    }
  }
  if (!sent) return { sent: 0, reason: 'failed' as const };
  await enqueueAndDispatchWhatsAppTextMessage({
    tenantId: input.tenantId,
    conversationId: input.conversationId,
    requestedByUserId: '',
    text: signingInstructions(input.situation, sent),
    idempotencyKey: `closing-${input.requestKey}-how`,
    aiSender: { agentId: input.agent.id, agentName: input.agent.name },
  }).catch(() => null);
  await prisma.auditLog.create({
    data: {
      tenantId: input.tenantId, userId: null, entityType: 'conversation', entityId: input.conversationId,
      action: SENT_ACTION, metadata: { situation: input.situation, files: context.templates.map((template) => template.name), sent,
        ...(signedCheckEnabled ? { confirmedTemplates, sendComplete: confirmedTemplates.length === context.templates.length } : {}) },
    },
  }).catch(() => undefined);
  await moveAfterSending({ tenantId: input.tenantId, conversationId: input.conversationId, stageId: context.stageId })
    .catch((error) => console.error('Closing documents stage move failed', { errorType: error instanceof Error ? error.name : 'unknown' }));
  return { sent, reason: 'sent' as const };
}

/** "Contrato enviado": the lead goes to the stage the company chose, forward only. */
async function moveAfterSending(input: { tenantId: string; conversationId: string; stageId: string | null }) {
  if (!input.stageId) return;
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, tenantId: input.tenantId },
    select: { lead: { select: { id: true, pipelineId: true, stage: { select: { orderIndex: true } } } } },
  });
  const lead = conversation?.lead;
  if (!lead) return;
  const target = await prisma.pipelineStage.findFirst({
    where: { id: input.stageId, isArchived: false, pipeline: { tenantId: input.tenantId, isArchived: false } },
    select: { id: true, pipelineId: true, orderIndex: true },
  });
  if (!target) return;
  if (!shouldMoveAfterSending({ lead: { pipelineId: lead.pipelineId, stageOrderIndex: lead.stage.orderIndex }, target })) return;
  await moveLeadToStage({
    tenantId: input.tenantId,
    leadId: lead.id,
    stageId: target.id,
    changedBy: null,
    auditAction: 'lead.moved_by_closing_documents',
    auditMetadata: { conversationId: input.conversationId },
  });
}
