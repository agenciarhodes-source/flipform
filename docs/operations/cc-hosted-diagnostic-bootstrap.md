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

## 3. Configuração e teste da API em homologação isolada

Após o diagnóstico aprovado, bootstrap manual das identidades e CI/merge
humano deste PR, configure em conjunto, exclusivamente no projeto
flipform-cessao-staging (target Production técnico):
- CESSAO_CONFIG_STAGING_ENABLED=1
- CESSAO_CONFIG_STAGING_TENANT_ID=77d013d1-d7f2-4ee8-b311-d6efed740002
- CESSAO_OPERATION_PERIMETER_ENABLED=1
- CESSAO_PROBE_STAGING_ENABLED=1 (somente quando o fornecedor autorizar a chave de homologação)
- CESSAO_DIAGNOSTIC_ENABLED=0 (diagnóstico já concluído)

Preservar CESSAO_DEDICATED_STAGING=1, CESSAO_STAGING_HTTP_QUARANTINE=1,
PR629_BLOCK_EXTERNAL_EGRESS=true, Vercel Authentication e todas as chaves
existentes. Não ativar CESSAO_OPERATION_READ_ENABLED ou CESSAO_BINDING_DRAFT_ENABLED.
O único egress permitido por esta entrega, mediante opt-in e MFA, é o probe
existente, fixo em GET https://financas.junqueiraadv.online/api/cessao/v1/me.
Sem novos transports, importação, webhooks, jobs ou permissões de produção.

Abra /cessao-homologacao no deployment imutável que contém o SHA aprovado e
as flags. Use cessao-developer@example.invalid com a senha definida localmente
no bootstrap. Selecione explicitamente a empresa, ative MFA pelo autenticador,
guarde os códigos de recuperação localmente, entre novamente e confirme um
novo código. O próprio backend verifica a sessão, o grant, o entitlement e
o plano antes de permitir o cartão nativo. O acesso é somente ao tenant de QA.

Cadastre a chave financeira autorizada no campo de senha do cartão existente.
Não envie chave ou QR code pelo chat, nem logs ou prints com segredos.
Clique Testar conexão; resultado accepted_http confirma HTTP 200 JSON,
não o escopo nem o conteúdo do contrato. A credencial continua desativada.
Rejeição, escopo insuficiente, 429 ou indisponibilidade não autorizam bypass.
A interface não cria pipeline ou importa casos. A próxima entrega deve
usar o cliente de leitura e o motor de sincronização existentes, validar
abas/situações/contrato e liberar operação real somente com isolamento
e aprovações já definidos. A página é temporária de homologação, não
uma nova experiência final para os clientes.
