import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { withPermission } from '@/lib/rbac-server';
import { findAccessibleInboxConversation } from '@/lib/inbox/access';
import { compareMessages, INBOX_MESSAGES_PAGE_SIZE, splitMessagePage } from '@/lib/inbox/message-pages';

export const GET = withPermission('INBOX_VIEW', async (req: NextRequest, session, ctx: { params: { id: string } }) => {
  const conversation = await findAccessibleInboxConversation(session, ctx.params.id);
  if (!conversation) {
    return NextResponse.json({ error: 'Conversa não encontrada.' }, { status: 404 });
  }

  const before = req.nextUrl.searchParams.get('before');
  if (before !== null) {
    if (!before || before.length > 128) {
      return NextResponse.json({ error: 'Cursor inválido.' }, { status: 400 });
    }
    const anchor = await prisma.message.findFirst({
      where: { id: before, tenantId: session.tenantId, conversationId: conversation.id },
      select: { id: true },
    });
    if (!anchor) return NextResponse.json({ error: 'Cursor inválido.' }, { status: 400 });
  }

  // Compare the actual database tuple, not timestamps round-tripped through JavaScript.
  const cursorCondition = before === null ? Prisma.empty : Prisma.sql`
    AND (COALESCE(provider_timestamp, created_at), created_at, id) < (
      SELECT COALESCE(provider_timestamp, created_at), created_at, id
      FROM public.messages
      WHERE tenant_id = ${session.tenantId}
        AND conversation_id = ${conversation.id}
        AND id = ${before}
    )`;
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id
    FROM public.messages
    WHERE tenant_id = ${session.tenantId}
      AND conversation_id = ${conversation.id}
      ${cursorCondition}
    ORDER BY
      COALESCE(provider_timestamp, created_at) DESC,
      created_at DESC,
      id DESC
    LIMIT ${INBOX_MESSAGES_PAGE_SIZE + 1}
  `);
  const { page: messageRows, hasMore } = splitMessagePage(rows);

  const selectedMessages = messageRows.length > 0
    ? await prisma.message.findMany({
        where: {
          tenantId: session.tenantId,
          conversationId: conversation.id,
          id: { in: messageRows.map((row) => row.id) },
        },
        include: {
          sentByUser: {
            select: { id: true, name: true },
          },
        },
      })
    : [];

  const senderUserIds = [...new Set(
    selectedMessages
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

  const messages = selectedMessages
    .map((message) => ({
      ...message,
      sentByUser: message.sentByUser
        ? {
            ...message.sentByUser,
            role: message.sentByUserId ? senderRoleByUserId.get(message.sentByUserId) || null : null,
          }
        : null,
    }))
    .sort(compareMessages);

  // Corrections of messages the team sent: the bubble shows the latest text, marked "editada".
  const ids = messages.map((message) => message.id);
  const edits = ids.length
    ? await prisma.$queryRaw<Array<{ message_id: string; new_text: string; total: bigint }>>(Prisma.sql`
      SELECT DISTINCT ON (message_id) message_id, new_text, COUNT(*) OVER (PARTITION BY message_id) AS total
      FROM message_edits WHERE tenant_id = ${session.tenantId} AND message_id IN (${Prisma.join(ids)})
      ORDER BY message_id, created_at DESC`).catch(() => [])
    : [];
  const editOf = new Map(edits.map((edit) => [edit.message_id, { text: edit.new_text, count: Number(edit.total) }]));

  return NextResponse.json({
    conversation,
    hasMore,
    messages: messages.map((message) => {
      const edit = editOf.get(message.id);
      return edit ? { ...message, originalText: message.text, text: edit.text, editCount: edit.count } : message;
    }),
  });
});
