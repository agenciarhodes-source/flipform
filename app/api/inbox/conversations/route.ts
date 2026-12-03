import { NextRequest, NextResponse } from 'next/server';
import { messagingPlanRequired, tenantHasMessagingPlan } from '@/lib/billing/plan-access';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { withPermission } from '@/lib/rbac-server';
import { operationListScope, operationNumberVisible } from '@/lib/operation-access/route-scope';
import { operationConversationWhere } from '@/lib/operation-access/policy';
import { getInboxConversationWhere, withInboxScope } from '@/lib/inbox/access';
import { isWhatsAppAiEnabledForTenant, whatsAppAiAudience } from '@/lib/whatsapp-ai/pause';
import { instagramAiAudience, isInstagramAiEnabledForTenant } from '@/lib/instagram-ai/audience';
import { legacyWhatsAppNumberId } from '@/lib/inbox/number-access';
import { mayUseNumber, numberMatch } from '@/lib/inbox/number-access-rules';
import { numberDisplayName } from '@/lib/meta/whatsapp-number-rules';

const ALLOWED_STATUS = new Set(['open', 'pending', 'resolved']);
const ALLOWED_CHANNEL = new Set(['whatsapp', 'instagram']);

type LatestMessageRow = {
  id: string;
  conversation_id: string;
};

export const GET = withPermission('INBOX_VIEW', async (req: NextRequest, session) => {
  if (!(await tenantHasMessagingPlan(session.tenantId))) return messagingPlanRequired();
  const url = new URL(req.url);
  const rawStatus = url.searchParams.get('status')?.trim() || '';
  const rawChannel = url.searchParams.get('channel')?.trim() || '';
  const rawNumber = url.searchParams.get('number')?.trim() || '';

  // Several WhatsApp numbers: the ones this person sees, by name, for the filter and the badge.
  const operationScope = await operationListScope(session, req.nextUrl.hostname);
  if (operationScope?.kind === 'deny') return NextResponse.json({ error: 'Acesso não autorizado.' }, { status: 403 });
  const scope = await withInboxScope(session);
  const [connectedNumbers, legacyNumberId] = await Promise.all([
    prisma.tenantWhatsAppConnection.findMany({
      where: { tenantId: session.tenantId, status: 'connected' },
      orderBy: { connectedAt: 'asc' },
      select: { id: true, label: true, displayPhoneNumber: true, verifiedName: true },
    }),
    legacyWhatsAppNumberId(session.tenantId),
  ]);
  const visibleNumbers = connectedNumbers
    .filter((number) => mayUseNumber(scope.numberScope, { channel: 'whatsapp', whatsappConnectionId: number.id }) && operationNumberVisible(operationScope, number.id))
    .map((number) => ({ id: number.id, name: numberDisplayName(number) }));
  const numberName = new Map(visibleNumbers.map((number) => [number.id, number.name]));
  if (operationScope && rawNumber && !visibleNumbers.some(number => number.id === rawNumber)) return NextResponse.json({ error: 'Não encontrado.' }, { status: 404 });
  const filterNumber = visibleNumbers.some((number) => number.id === rawNumber) ? rawNumber : '';

  const where: Prisma.ConversationWhereInput = {
    AND: [
      getInboxConversationWhere(scope),
      ...(operationScope ? [operationConversationWhere(operationScope)] : []),
      {
        provider: 'meta',
        channel: filterNumber
          ? 'whatsapp'
          : ALLOWED_CHANNEL.has(rawChannel)
            ? rawChannel
            : { in: ['whatsapp', 'instagram'] },
        ...(ALLOWED_STATUS.has(rawStatus) ? { status: rawStatus } : {}),
      },
      ...(filterNumber ? [numberMatch(filterNumber, legacyNumberId)] : []),
    ],
  };
  const numbers = operationScope ? visibleNumbers : visibleNumbers.length > 1 ? visibleNumbers : [];

  const baseConversations = await prisma.conversation.findMany({
    where,
    orderBy: [
      { lastMessageAt: { sort: 'desc', nulls: 'last' } },
      { updatedAt: 'desc' },
    ],
    take: 100,
    include: {
      externalContactIdentity: {
        select: {
          id: true,
          externalUserId: true,
          username: true,
          displayName: true,
          phone: true,
          email: true,
        },
      },
      lead: {
        select: {
          id: true,
          name: true,
          phone: true,
          email: true,
          assignedTo: true,
          assignedUser: { select: { id: true, name: true } },
          pipelineId: true,
        },
      },
      assignee: {
        select: { id: true, name: true },
      },
    },
  });

  const restrictedOperation = operationScope?.kind === 'restricted';
  const whatsappAi = await isWhatsAppAiEnabledForTenant(session.tenantId);
  const instagramAi = await isInstagramAiEnabledForTenant(session.tenantId);
  if (baseConversations.length === 0) {
    if (restrictedOperation) return NextResponse.json({ conversations: [], whatsappAi: { enabled: false }, instagramAi: { enabled: false }, numbers });
    return NextResponse.json({ conversations: [], whatsappAi, instagramAi, numbers });
  }

  const conversationIds = baseConversations.map((conversation) => conversation.id);
  const latestRows = await prisma.$queryRaw<LatestMessageRow[]>(Prisma.sql`
    SELECT DISTINCT ON (conversation_id)
      id,
      conversation_id
    FROM public.messages
    WHERE tenant_id = ${session.tenantId}
      AND conversation_id IN (${Prisma.join(conversationIds)})
    ORDER BY
      conversation_id,
      COALESCE(provider_timestamp, created_at) DESC,
      created_at DESC,
      id DESC
  `);

  const latestMessages = latestRows.length > 0
    ? await prisma.message.findMany({
        where: {
          tenantId: session.tenantId,
          id: { in: latestRows.map((row) => row.id) },
        },
        select: {
          id: true,
          conversationId: true,
          direction: true,
          type: true,
          text: true,
          status: true,
          sentByUserId: true,
          sentByUser: {
            select: { id: true, name: true },
          },
          providerTimestamp: true,
          createdAt: true,
        },
      })
    : [];

  const senderUserIds = [...new Set(
    latestMessages
      .map((message) => message.sentByUserId)
      .filter((userId): userId is string => Boolean(userId)),
  )];
  const senderMemberships = senderUserIds.length > 0
    ? await prisma.tenantUser.findMany({
        where: {
          tenantId: session.tenantId,
          userId: { in: senderUserIds },
        },
        select: { userId: true, role: true },
      })
    : [];
  const senderRoleByUserId = new Map(senderMemberships.map((membership) => [membership.userId, membership.role]));

  const latestMessagesWithSender = latestMessages.map((message) => ({
    ...message,
    sentByUser: message.sentByUser
      ? {
          ...message.sentByUser,
          role: message.sentByUserId ? senderRoleByUserId.get(message.sentByUserId) || null : null,
        }
      : null,
  }));

  const messageById = new Map(latestMessagesWithSender.map((message) => [message.id, message]));
  const latestMessageIdByConversation = new Map(latestRows.map((row) => [row.conversation_id, row.id]));

  // Who paused the AI, by name, for the conversations where a person did it.
  const pauserIds = [...new Set(baseConversations.map((conversation) => conversation.aiPausedBy).filter((id): id is string => Boolean(id)))];
  const pausers = pauserIds.length
    ? await prisma.user.findMany({ where: { id: { in: pauserIds } }, select: { id: true, name: true } })
    : [];
  const pauserName = new Map(pausers.map((user) => [user.id, user.name]));
  const aiAnswers = !restrictedOperation && whatsappAi.enabled ? await whatsAppAiAudience(session.tenantId) : () => false;
  const instagramAiAnswers = !restrictedOperation && instagramAi.enabled ? await instagramAiAudience(session.tenantId) : () => false;

  const conversations = baseConversations.map((conversation) => {
    const messageId = latestMessageIdByConversation.get(conversation.id);
    const message = messageId ? messageById.get(messageId) : undefined;
    return {
      ...conversation,
      aiPausedByName: conversation.aiPausedBy ? pauserName.get(conversation.aiPausedBy) || null : null,
      // False when the AI is off for this contact (only test numbers, or switched off): the team attends.
      aiActive: conversation.channel === 'whatsapp'
        ? aiAnswers(conversation.externalContactIdentity.externalUserId)
        : conversation.channel === 'instagram' && instagramAiAnswers(conversation.externalContactIdentity.username),
      messages: message ? [message] : [],
      // The number's name, shown when the company has several numbers.
      whatsappNumberName: numbers.length && conversation.channel === 'whatsapp'
        ? numberName.get(conversation.whatsappConnectionId ?? legacyNumberId ?? '') || null
        : null,
    };
  });

  if (restrictedOperation) return NextResponse.json({ conversations, whatsappAi: { enabled: false }, instagramAi: { enabled: false }, numbers });
  return NextResponse.json({ conversations, whatsappAi, instagramAi, numbers });
});
