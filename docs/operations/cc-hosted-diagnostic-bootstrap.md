# Cessão — diagnóstico hospedado e preparação de identidades

Pré-requisitos: PR #746 integrado; quarentena HTTP confirmada; projeto exclusivo
`flipform-cessao-staging`, branch Neon `cessao-credit-homologation`, tenant
`77d013d1-d7f2-4ee8-b311-d6efed740002`. O target técnico Vercel production
deste projeto é staging, não produção FlipForm. Não reaplicar schema, copiar
credenciais, habilitar jobs, desabilitar proteção Vercel ou alterar outros projetos.

## 1. Diagnóstico temporário

Após CI e merge humano, confirme o SHA do deployment dedicado. Gere localmente,
sem enviar o resultado ao chat, um token aleatório, seu SHA-256 e uma expiração UTC.
Exemplo PowerShell (Node instalado):

```powershell
node -e "const c=require('crypto');const t=c.randomBytes(32).toString('base64url');console.log('TOKEN (privado): '+t);console.log('HASH: '+c.createHash('sha256').update(t).digest('hex'));console.log('EXPIRES: '+new Date(Date.now()+55*60*1000).toISOString())"
```

Configure somente no target Production do projeto exclusivo:
- CESSAO_DIAGNOSTIC_ENABLED=1
- CESSAO_DIAGNOSTIC_TOKEN_SHA256 (sensitive): HASH, nunca o token
- CESSAO_DIAGNOSTIC_EXPIRES_AT: EXPIRES (UTC; janela máxima de uma hora)

Preserve CESSAO_DEDICATED_STAGING=1, CESSAO_STAGING_HTTP_QUARANTINE=1 e
PR629_BLOCK_EXTERNAL_EGRESS=true. Confirme um deployment que inclua as envs
e o SHA aprovado. Não fazer múltiplos builds desnecessários.

MFA nativo usa INTEGRATION_SECRET_KEY, não a chave do cofre universal.
Antes de inspecionar a prontidão MFA, gere uma chave independente no PC
com `node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64url'))" | Set-Clipboard`
e cadastre-a como sensitive somente no projeto dedicado. Não substituir chaves existentes.
Agrupar as quatro envs no mesmo deployment.

Abra o deployment imutável aprovado, autenticando na Vercel. No console
do navegador, no próprio domínio, rode (digite o token apenas no prompt local):

```js
(async () => {
  const token = window.prompt('Token temporário local');
  if (!token) return;
  const r = await fetch('/api/operation-access/staging/diagnostic', {
    headers: {'x-cessao-diagnostic-token': token}, cache: 'no-store'
  });
  console.log(r.status, await r.json());
})();
```

Resultado esperado: 200, CESSAO_RUNTIME_DATABASE_OK, vaultReady=true,
mfaCryptoReady=true. Isso verifica a conexão pooled Prisma, o catálogo
(129 tabelas e oito da Cessão), tenant único esperado e roundtrips criptográficos
em memória. Não verifica conexão direta, fluxo MFA completo, API externa,
histórico de migrations nem isolamento de todos os workers. O resultado não
contém IDs, contagens, credenciais ou detalhes de erros. Token inválido:
404; target/catalog divergente ou indisponibilidade: 503; flag ausente ou expirada:
quarentena. O token não é sessão FlipForm nem bypass Vercel. Não compartilhar,
não pôr em URLs, não guardar em repositório. Após diagnóstico, remover/desativar
as três envs na configuração futura; deployments antigos também expiram
por relógio, sem depender de redeploy.

## 2. Bootstrap local — somente após diagnóstico aprovado

O script `scripts/cessao-homologation-bootstrap.ts` é deliberadamente local,
manual, transacional e de execução única. Não entra no build e recusa CI/Vercel,
URLs fora dos dois hosts exatos do compute, confirmação divergente e banco
com identidades, leads ou conexões existentes. Não execute se catálogo divergente.
Não usar senha/URL de produção. O operador deve aprovar explicitamente os dois
usuários sintéticos e o entitlement temporário antes de executar.

Com o checkout do SHA aprovado e dependências já instaladas, em PowerShell,
preencha DATABASE_URL e DIRECT_URL com as URLs Neon exclusivas por mecanismo
local seguro, sem registrar em histórico ou chat. Defina também as duas senhas
independentes (16–72 bytes) por prompt seguro local. Exemplo PowerShell 7:

```powershell
$env:CESSAO_BOOTSTRAP_CONFIRM='77d013d1-d7f2-4ee8-b311-d6efed740002'
$env:DATABASE_URL=Read-Host 'URL pooled da branch exclusiva' -MaskInput
$env:DIRECT_URL=Read-Host 'URL direta da branch exclusiva' -MaskInput
$env:CESSAO_QA_OWNER_PASSWORD=Read-Host 'Senha QA owner' -MaskInput
$env:CESSAO_QA_DEVELOPER_PASSWORD=Read-Host 'Senha QA developer' -MaskInput
try {
  npx.cmd --no-install tsx scripts/cessao-homologation-bootstrap.ts
} finally {
  'DATABASE_URL','DIRECT_URL','CESSAO_BOOTSTRAP_CONFIRM','CESSAO_QA_OWNER_PASSWORD','CESSAO_QA_DEVELOPER_PASSWORD' | ForEach-Object { Remove-Item "Env:$_" -ErrorAction SilentlyContinue }
}
```

Usuários exclusivamente sintéticos: cessao-owner@example.invalid (owner),
cessao-developer@example.invalid (viewer com globalRole developer_account e
grant técnico restrito ao tenant). Entitlement cessao_credit_config por 48h,
com aprovação registrada no owner de teste. MFA não é preenchido artificialmente;
o developer só ganha papel efetivo após o fluxo nativo de MFA. Sem platform_admin,
sem emails reais, sem credenciais financeiras. Não repetir se houver sucesso.
Não remover dados para contornar a proteção de execução única.

## 3. Transição para UI ainda não autorizada por este PR

Quarentena permanece ativa e login/configuração continuam bloqueados.
Antes de liberar, revisar e testar allowlist exata de login, seleção de tenant,
enrollment e confirmação MFA, logout e rotas de configuração, com sessão
verificada, sem liberar layout/SSR geral, jobs, callbacks ou egress.
Não criar sessão assinada artificialmente nem conceder papel developer direto.
Somente após esse gate, configurar chave financeira por interface segura e
homologar o GET /me com autorização do fornecedor.
