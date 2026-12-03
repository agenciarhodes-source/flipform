from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def read(p):return (ROOT/p).read_text(encoding="utf-8")
def test_gojus_card_is_developer_only_and_tenant_gated():
    page=read("app/(app)/integrations/page.tsx")
    assert "session.role === 'developer' && await personalAccountsAuthorized(session)" in page
    assert "selected==='gojus' && gojus && <GoJusIntegrationCard />" in page
    assert "if (!can(session.role, 'INTEGRATIONS_VIEW'))" in page
def test_gojus_card_only_sends_credentials_to_protected_internal_route():
    card=read("app/(app)/integrations/gojus-integration-card.tsx")
    assert 'Configuração GoJus' in card and 'DialogTrigger' not in card
    assert "<fieldset disabled={!status?.available||busy||account.status==='conflict'}" in card
    assert "fetch('/api/integrations/gojus'" in card
    assert "localStorage" not in card and "sessionStorage" not in card
    assert "password.current.value=''" in card
    assert "Não representa sessão ativa" in card and "Acesso por navegador" in card
    assert (ROOT/"public/gojus-logo.svg").is_file()
def test_gojus_vault_and_worker_fail_closed():
    route=read("app/api/integrations/gojus/route.ts")
    vault=read("lib/gojus/login-vault.ts")
    worker=read("workers/gojus/login-worker.mjs")
    assert "session.role!=='developer'" in route and "personalAccountsAuthorized(session)" in route
    assert "sealCredential(JSON.stringify(login)" in vault and "binding(actor,row.id)" in vault
    assert "GOJUS_LOGIN_CONFIG_ENABLED!=='1'" in vault and "GOJUS_LOGIN_TEST_ENABLED!=='1'" in vault
    assert "enabled:false" in vault and "ciphertext:envelope.ciphertext" in vault
    assert "redirect:'error'" in vault and "private, no-store" in route
    assert "GOJUS_LOGIN_EGRESS_VERIFIED!=='1'" in worker
    assert "browser.close()" in worker and "127.0.0.1" in worker
    assert "getByRole('button',{name:'Pré-cadastrar cliente',exact:true})" in worker
    assert "submit.click()" in worker and "storageState" not in worker
    assert "providerId: { not: 'gojus_browser' }" in read("lib/universal-connectors/registry.ts")

def test_gojus_real_login_staging_and_chromium_guards():
    vault=read('lib/gojus/login-vault.ts')
    worker=read('workers/gojus/login-worker.mjs')
    assert "process.env.VERCEL_ENV==='production'" in vault
    assert 'flipform-staging-' in vault and "process.env.FLIP_BROWSER_QA_ENABLED==='0'" in vault
    assert vault.count('!stagingLoginAllowed()') == 2
    assert 'chromiumSandbox:true' in worker
    assert "env.GOJUS_LOGIN_TEST_ENABLED!=='1'" in worker
    assert "env.FLIP_BROWSER_QA_ENABLED!=='0'" in worker
    assert "typeof context.routeWebSocket!=='function'" in worker

def test_gojus_pilot_dispatch_requires_access_and_admission():
    route=read('app/api/integrations/gojus/pilot/route.ts')
    assert "withPermission('INTEGRATIONS_EDIT'" in route
    assert "session.role!=='developer'" in route and "'gojus_robot'" in route
    assert 'await emptyPilotPost(req)' in route and 'req.nextUrl.origin' in route
    guard=read('workers/browser/pilot-request.mjs')
    assert "req.headers.has('transfer-encoding')" in guard and "req.headers.get('content-length')!=='0'" in guard
    assert 'chunk.value.byteLength!==0' in guard and 'Promise.race' in guard
    assert route.index('await emptyPilotPost(req)') < route.index('await admitGoJusLogin(session.tenantId)')
    assert "req.headers.get('x-vercel-oidc-token')" in route
    assert route.index('await admitGoJusLogin(session.tenantId)') < route.index('issuePilotClaim(config.key)') < route.index('await fetch(workerUrl')
    assert 'await gojusAdmissionOpen()' in route
    assert 'https://flip-browser-staging.vercel.app/api/login-pilot' in route
    assert "redirect:'error'" in route and 'size>2048' in route
    assert 'data.vmStopped!==true' in route
    assert 'openCredential' not in route and 'login-vault' not in route

def test_gojus_pilot_stop_is_platform_only_and_never_resumes():
    route=read('app/api/admin/gojus/pilot/stop/route.ts')
    retired=read('app/api/integrations/gojus/pilot/stop/route.ts')
    assert "404" in retired and 'closeGoJusAdmission' not in retired and 'fetch(' not in retired
    worker=read('workers/browser/api/login-pilot-stop.mjs')+read('workers/browser/pilot-stop.mjs')
    dispatch=read('app/api/integrations/gojus/pilot/route.ts')
    assert 'withPlatformAdmin' in route and "session.role!=='platform_admin'" in route and "session.globalRole!=='platform_admin'" in route
    assert 'session.tenantId' in route and 'now-mfa>900' in route and 'actor.mfaEnabledAt' in route
    assert 'req.nextUrl.origin' in route and 'await emptyPilotPost(req)' in route
    assert route.index('await emptyPilotPost(req)') < route.index('await closeGoJusAdmission(')
    assert "session.role!=='developer'" not in route
    assert "closeGoJusAdmission({userId:session.userId})" in route
    assert "where:{slug:'gojus-qa'}" in route and route.index('await closeGoJusAdmission(') < route.index('await prisma.tenant.findUnique(')
    assert route.index('await closeGoJusAdmission(') < route.index('await fetch(workerUrl')
    assert 'verificationRequired:true' in route and 'prisma.auditLog.create' in route
    assert 'resume:false' in worker and 'await sandbox.stop()' in worker
    assert 'Sandbox.create' not in worker and 'getOrCreate' not in worker
    assert 'sleep(22000)' in worker and 'flip-browser-pilot-' in worker
    assert dispatch.index('issuePilotClaim(config.key)') < dispatch.index('await gojusAdmissionOpen()') < dispatch.index('await fetch(workerUrl')

def test_personal_gojus_accounts_remain_developer_only_and_cannot_launch():
    route=read("app/api/integrations/gojus/route.ts")
    vault=read("lib/gojus/personal-account-vault.ts")
    rules=read("lib/gojus/personal-account-rules.ts")
    assert "withPermission('INTEGRATIONS_EDIT'" in route and "session.role!=='developer'" in route
    assert "mutatePersonalAccount(session,body)" in route
    assert "testGoJusLogin" not in route and "['save','remove']" in route
    assert "FOR UPDATE" in vault and "tenant_id=" in vault
    assert "tenantId:actor.tenantId,role:'agent',status:'active'" in vault
    assert "personalVaultBinding(actor.tenantId,member,row.id)" in vault
    assert "testAvailable:false" in vault and "openCredential" not in vault
    assert "https://sistema.gojus.com.br/user/login" in rules
    assert "GOJUS_PERSONAL_ACCOUNTS_ENABLED==='1'" in rules
    assert "GOJUS_LOGIN_TEST_ENABLED==='0'" in rules

def test_production_gojus_is_storage_only_and_requires_lifecycle_guard():
    rules=read("lib/gojus/personal-account-rules.ts")
    vault=read("lib/gojus/personal-account-vault.ts")
    route=read("app/api/integrations/gojus/route.ts")
    migration=read("prisma/migrations/20261203153000_gojus_personal_credential_lifecycle/migration.sql")
    assert "GOJUS_PERSONAL_ACCOUNTS_PRODUCTION_TENANT_ID===tenantId" in rules
    assert "GOJUS_PERSONAL_ACCOUNTS_PRODUCTION_ENABLED==='1'" in rules
    assert "'gojus_personal_accounts' as const" in rules
    assert "GOJUS_PRODUCTION_VAULT_KEY" in vault
    assert "await lifecycleGuardInstalled(tx)" in vault
    assert "testAvailable:false" in vault and "openCredential" not in vault and "fetch(" not in vault
    assert "testGoJusLogin" not in route
    assert "provider_id='gojus_browser'" in migration and "auth_method=account_scope" in migration
    assert "AFTER UPDATE OF id, tenant_id, user_id, role, status OR DELETE" in migration

def test_shared_ai_query_slot_is_not_a_member_or_execution_endpoint():
    card=read("app/(app)/integrations/gojus-integration-card.tsx")
    vault=read("lib/gojus/personal-account-vault.ts")
    rules=read("lib/gojus/personal-account-rules.ts")
    assert "Conta da IA — Consultas globais" in card and "queryAccount" in card
    assert "Execução e consultas reais ainda bloqueadas" in card
    assert "browser_login:ai_query:v1" in rules
    assert "parsed??queryAccountMutation(input)" in vault
    assert "queryVaultBinding(actor.tenantId,row.id)" in vault
    assert "gojus.ai_query_credential." in vault
    assert "tenantUser.create" not in vault and "user.create" not in vault
    assert "openCredential" not in vault and "fetch(" not in vault

def test_query_vault_verification_never_launches_external_login():
    route=read("app/api/integrations/gojus/query-vault/verify/route.ts")
    helper=read("lib/gojus/query-credential-integrity.ts")
    vault=read("lib/gojus/personal-account-vault.ts")
    assert "withPermission('INTEGRATIONS_EDIT'" in route
    assert "session.role!=='developer'" in route and "personalAccountsAuthorized(session)" in route
    assert "await emptyPilotPost(req)" in route and "req.nextUrl.origin" in route
    assert "externalLogin:false" in route and "private, no-store" in route
    assert "openCredential" in helper and "queryVaultBinding" in helper
    assert "):boolean" in helper and "fetch(" not in helper
    assert "verifySavedQueryEnvelope" in vault and "integrity_verified" in vault
    assert "fetch(" not in route and "Sandbox" not in route

def test_transport_fixture_is_not_a_real_credential_or_browser_path():
    issuer=read("app/api/integrations/gojus/transport-fixture/route.ts")
    consume=read("app/api/integrations/gojus/transport-fixture/consume/route.ts")
    worker=read("workers/browser/api/credential-transport-fixture.mjs")
    policy=read("workers/browser/transport-fixture-policy.mjs")
    admission=read("lib/gojus/transport-fixture-admission.ts")
    assert "await emptyPilotPost(req)" in issuer and "qa.id!==session.tenantId" in issuer
    assert "GOJUS_TRANSPORT_FIXTURE_ENABLED!=='1'" in policy and "GOJUS_LOGIN_TEST_ENABLED!=='0'" in policy
    assert "transportBearer" in consume and "validConsumeClaim" in consume
    assert "count=0" in admission and "reset_at>clock_timestamp()" in admission
    assert worker.index("response.status!==204") < worker.index("if(!verifyTransportFixture")
    for source in (issuer,consume,worker,policy,admission):
        assert "openCredential" not in source and "Sandbox.create" not in source and "sistema.gojus.com.br" not in source
