from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(path: str) -> str:
    return (ROOT / path).read_text(encoding='utf-8')


def test_inbox_permissions_and_navigation_are_explicit():
    rbac = read('lib/rbac.ts')
    shell = read('components/app-shell.tsx')
    page = read('app/(app)/inbox/page.tsx')

    assert "INBOX_VIEW: ['owner', 'admin', 'manager', 'agent', 'viewer']" in rbac
    assert "INBOX_MANAGE: ['owner', 'admin', 'manager', 'agent']" in rbac
    assert "viewer" not in rbac[rbac.index("INBOX_MANAGE:"):rbac.index("KANBAN_VIEW_ALL:")]
    assert 'href: "/inbox"' in shell
    assert 'permission: "INBOX_VIEW"' in shell
    assert "can(session.role, 'INBOX_VIEW')" in page
    assert "can(session.role, 'LEADS_CONTACT_WHATSAPP')" in page
    assert "canSendInstagram={can(session.role, 'INBOX_MANAGE')}" in page


def test_inbox_access_scope_is_tenant_safe_and_agents_are_assignment_scoped():
    src = read('lib/inbox/access.ts')

    assert "tenantId: session.tenantId" in src
    assert "session.role !== 'agent'" in src
    assert "{ assignedTo: session.userId }" in src
    assert "lead: { is: { assignedTo: session.userId } }" in src
    assert "findAccessibleInboxConversation" in src
    assert "id," in src
    assert "...getInboxConversationWhere(await withInboxScope(session))" in src


def test_inbox_read_routes_use_server_session_permissions_and_effective_time():
    conversations = read('app/api/inbox/conversations/route.ts')
    messages = read('app/api/inbox/conversations/[id]/messages/route.ts')
    mark_read = read('app/api/inbox/conversations/[id]/read/route.ts')

    assert "withPermission('INBOX_VIEW'" in conversations
    assert "const scope = await withInboxScope(session);" in conversations
    assert "getInboxConversationWhere(scope)," in conversations
    assert "take: 100" in conversations
    assert "lastMessageAt: { sort: 'desc', nulls: 'last' }" in conversations
    assert "COALESCE(provider_timestamp, created_at) DESC" in conversations
    assert "tenant_id = ${session.tenantId}" in conversations
    assert "Prisma.join(conversationIds)" in conversations
    assert "withPermission('INBOX_VIEW'" in messages
    assert "findAccessibleInboxConversation(session, ctx.params.id)" in messages
    assert "tenant_id = ${session.tenantId}" in messages
    assert "conversation_id = ${conversation.id}" in messages
    assert "COALESCE(provider_timestamp, created_at) DESC" in messages
    assert "LIMIT ${INBOX_MESSAGES_PAGE_SIZE + 1}" in messages
    assert ".sort(compareMessages)" in messages
    assert "splitMessagePage(rows)" in messages
    assert "hasMore," in messages
    assert "req.nextUrl.searchParams.get('before')" in messages
    assert "where: { id: before, tenantId: session.tenantId, conversationId: conversation.id }" in messages
    assert "if (!anchor) return NextResponse.json({ error: 'Cursor inválido.' }, { status: 400 });" in messages
    assert "(COALESCE(provider_timestamp, created_at), created_at, id) < (" in messages
    assert messages.count("tenant_id = ${session.tenantId}") >= 2
    assert messages.count("conversation_id = ${conversation.id}") >= 2
    assert "OFFSET" not in messages
    assert "withPermission('INBOX_MANAGE'" in mark_read
    assert "findAccessibleInboxConversation(session, ctx.params.id)" in mark_read
    assert "tenantId: session.tenantId" in mark_read
    assert "unreadCount: { gt: 0 }" in mark_read
    assert "data: { unreadCount: 0 }" in mark_read


def test_inbox_discards_stale_message_requests_after_selection_changes():
    client = read('app/(app)/inbox/inbox-client.tsx')

    assert "selectedIdRef = useRef<string | null>(null)" in client
    assert "selectedIdRef.current = selectedId" in client
    assert "selectedIdRef.current !== conversationId" in client
    selection_segment = client[client.index("useEffect(() => {\n    resetMessageHistory();"):]
    assert "setMessages([])" in client[client.index("function resetMessageHistory()"):client.index("function updateHasOlder")]
    assert "setLoadingMessages(true)" in selection_segment
    assert "setDraft('')" in selection_segment
    assert "historyGenerationRef.current === generation" in client
    assert "requestId < latestAppliedRef.current" in client
    assert "loadingOlderRef.current" in client
    assert "mergeMessagePages(messageHistoryRef.current, incoming)" in client
    assert "Carregar mensagens anteriores" in client
    assert "Início da conversa" in client
    assert "useLayoutEffect" in client


def test_inbox_client_sends_whatsapp_only_without_provider_authority_fields():
    client = read('app/(app)/inbox/inbox-client.tsx')

    assert "/messages/${endpoint}`" in client
    assert "const endpoint = selected.channel === 'instagram' ? 'instagram' : 'whatsapp';" in client
    assert "/messages/instagram`" not in client
    assert "idempotencyKey: createIdempotencyKey()" in client
    assert "text," in client
    assert "conversation.channel === 'whatsapp'" in client
    assert "selected.channel !== 'whatsapp'" in client
    assert "selectedIdRef.current === conversationId" in client
    send_segment = client[client.index("async function sendMessage()"):client.index("return (", client.index("async function sendMessage()"))]
    assert "phoneNumberId" not in send_segment
    assert "waba" not in send_segment.lower()
    assert "recipient" not in send_segment.lower()
    assert "instagramUserId" not in send_segment
    assert "tenantId" not in send_segment
    assert "accessToken" not in send_segment
    assert "appSecret" not in send_segment


def test_inbox_shows_whatsapp_and_instagram():
    page = read('app/(app)/inbox/page.tsx')
    client = read('app/(app)/inbox/inbox-client.tsx')

    assert "canSendInstagram={can(session.role, 'INBOX_MANAGE')}" in page
    # Inbox lists the WhatsApp and Direct the Instagram; a link to the other channel moves page.
    assert "all.filter((conversation) => conversation.channel === channel)" in client
    assert "fetch(`/api/inbox/conversations?channel=${channel}${numberParam}`" in client
    assert "CHANNEL_PAGE: Record<InboxChannel, string> = { whatsapp: '/inbox', instagram: '/direct' }" in client
    direct = read('app/(app)/direct/page.tsx')
    assert 'channel="instagram"' in direct
    assert "can(session.role, 'INBOX_VIEW')" in direct
    shell = read('components/app-shell.tsx')
    assert '{ href: "/direct", label: "Direct", icon: Instagram, permission: "INBOX_VIEW" }' in shell
    assert "/messages/${endpoint}`" in client
    # Instagram: only inside Meta's 24 h window; templates and voice notes stay WhatsApp-only.
    assert "selected.channel === 'instagram' && !isServiceWindowOpen(selected.lastInboundAt)" in client
    assert "{selected.channel === 'whatsapp' ? <VoiceRecorder" in client
    assert "const needsTemplate = Boolean(selected && selected.channel === 'whatsapp'" in client


def test_inbox_does_not_add_or_mutate_prisma_schema():
    # Inbox reuses the existing Conversation/Message core and WhatsApp outbox.
    assert not (ROOT / 'prisma/migrations/20260816_add_inbox').exists()
    client = read('app/(app)/inbox/inbox-client.tsx')
    assert "fetch(`/api/inbox/conversations?channel=" in client
    assert "unreadCount" in client


def test_inbox_outbound_messages_expose_tenant_scoped_sender_identity_and_role():
    conversations = read('app/api/inbox/conversations/route.ts')
    messages = read('app/api/inbox/conversations/[id]/messages/route.ts')
    client = read('app/(app)/inbox/inbox-client.tsx')

    for route in (conversations, messages):
        assert 'sentByUserId' in route
        assert 'sentByUser' in route
        assert 'tenantId: session.tenantId' in route
        assert 'prisma.tenantUser.findMany({' in route
        assert 'userId: { in: senderUserIds }' in route
        assert 'select: { userId: true, role: true }' in route

    assert "function senderRoleLabel" in client
    assert "return 'Atendente'" in client
    assert "message.sentByUser?.name || 'WhatsApp da empresa'" in client
    assert "senderRoleLabel(message.sentByUser?.role)" in client
    assert "outboundSenderLabel(last)" in client
    assert "'Você: '" not in client
