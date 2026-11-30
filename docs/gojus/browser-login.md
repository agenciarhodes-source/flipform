# GoJus — credencial de navegador e teste de login

Não é API do GoJus. Perfil Desenvolvedor da empresa selecionada, grant gojus_robot ativo, RBAC e autorização de ambiente. Reutiliza cofre Universal Connect AES-256-GCM com AAD tenant/connection/provider; provedor reservado gojus_browser com enabled=false, nunca habilita sincronização. Rotas genéricas de listagem/alteração/revogação do registry excluem o provedor. Credenciais não são devolvidas à UI. Revogação local remove ciphertext, não altera a conta externa. Status de login é evidência histórica vinculada à versão cifrada, nunca sessão ativa. Requer nova senha após substituição; não guardar cookies.

Ambiente servidor: GOJUS_LOGIN_CONFIG_ENABLED=1 somente após aprovação, GOJUS_LOGIN_URL (URL HTTPS exata e verificada), UNIVERSAL_CONNECT_VAULT_KEY e UNIVERSAL_CONNECT_VAULT_KEY_ID existentes. Teste adicional GOJUS_LOGIN_TEST_ENABLED=1, GOJUS_LOGIN_WORKER_URL (HTTPS exato /v1/login-test, host controlado), GOJUS_LOGIN_WORKER_TOKEN (segredo forte). Worker separado: node workers/gojus/login-worker.mjs, instalação Playwright/Chromium pelo lockfile, proxy TLS privado para loopback 8766, mesmas GOJUS_LOGIN_URL e token, GOJUS_LOGIN_SUCCESS_URL exata verificada após login, GOJUS_LOGIN_EGRESS_VERIFIED=1 somente após comprovar política de rede que bloqueie todos os destinos exceto host autorizado com IP público fixado e sem DNS rebinding; navegador sem privilégios, sem acesso a rede privada, timeouts e limites CPU/memória. Não habilitar em produção neste PR. Sem valores reais no código, logs, prompt ou chat.

Seletores observados: E-mail, Senha, Entrar; evidência de sucesso somente URL exata + Pré-cadastro de Clientes + botão Pré-cadastrar cliente visíveis e formulário de login ausente. Seletores ainda NÃO verificados no GoJus real; desafios ou divergências exigem operador, sem contorno de MFA/captcha e sem repetição automática. Sessão efêmera sempre encerrada. Não clica em Pré-cadastrar cliente nem altera dados. Testes offline de regras e fail-closed; não há teste de login real ou deploy realizado. Nenhuma migração ou grant neste PR. 

## Flip Browser — estratégia de implantação isolada
O primeiro teste será workers/browser/synthetic-smoke.mjs em uma microVM Vercel Sandbox, não em função serverless com Chromium sem sandbox. O teste CI reutiliza Chromium instalado no workflow existente, com página e credenciais fictícias e respostas de rede interceptadas. O modo --isolated-fixture exige sandbox nativo do Chromium; se falhar, não desabilitar para login real. Nenhuma URL, credencial ou comando arbitrário vem do usuário. O teste não valida o GoJus nem política de firewall externa.
Criar VM efêmera de 1 vCPU, limite de 5 minutos, sem portas expostas, sem credenciais, sem persistência/snapshot. Instalar dependências revisadas antes de fechar a rede; aplicar deny-all no nível da VM antes do teste. Usar somente artefatos de código aprovados. Encerrar explicitamente mesmo em falha; verificar status e custo. O futuro login exige política externa restrita ao domínio autorizado e bloqueio de IPs privados, confirmação do comportamento de rede, autorização da empresa e worker protegido. Não marcar GOJUS_LOGIN_EGRESS_VERIFIED=1 até homologação real. Não reutilizar sessão com credenciais entre empresas. Nenhum acesso ao GoJus, CPF ou documento nesta etapa. O modo de fixture não integra API ou ambiente de produção.

## Ponte FlipForm → Flip Browser (somente QA)
Projeto separado flip-browser-staging, raiz workers/browser, SDK @vercel/sandbox 5.0.0 com lockfile próprio. Snapshot limpo com Playwright 1.64.1, Chromium, fixture revisada em /tmp/flip-browser-qa; sem dados reais. Retenção curta. SSO em todos os domínios do worker e Trusted Sources exclusivamente flipform-staging Production → Production, além da origem padrão. Nunca abrir o acesso à produção principal.

### Autorização de runtime (substitui RUN_ID e EXPIRES_AT_MS de deployment)
- FLIP_BROWSER_QA_TOKEN: mesmo segredo forte e Sensitive nos dois projetos staging, separado do PDF.
- FLIP_BROWSER_QA_OPERATOR_KEY: 32 bytes aleatórios em 64 caracteres hex minúsculos, Sensitive, apenas flipform-staging, diferente do token do worker; o operador mantém a chave localmente. Nunca colocar em chat, query string, log, commit ou worker.
- FLIP_BROWSER_QA_ENABLED=1 apenas para deployments de QA nos dois projetos staging. GOJUS_LOGIN_CONFIG_ENABLED e GOJUS_LOGIN_TEST_ENABLED ausentes ou 0. FLIP_BROWSER_QA_SNAPSHOT_ID apenas no worker. Não reusar os antigos FLIP_BROWSER_QA_RUN_ID ou FLIP_BROWSER_QA_EXPIRES_AT_MS.
- Deploy dos dois projetos a partir do mesmo commit aprovado. Conferir READY, alias do worker, URL imutável do FlipForm, SSO e Trusted Sources. **Só depois** gerar a autorização de uso único. GET sem parâmetros exibe formulário estático; GET com run=1 não executa nada. POST same-origin, corpo form-urlencoded limitado, somente ticket. Sem acesso ao banco, R2 ou GoJus.
- Ticket formato v1.<runId>.<issuedAtMs>.<expiresAtMs>.<signatureHex>. Run ID aleatório 16 bytes hex; timestamps epoch ms (13 dígitos), duração máxima 600000ms desde emissão, rejeição de futuro/expirado. HMAC-SHA256 com chave de 32 bytes decodificada do hex; mensagem UTF-8 formada por 5 linhas, LF sem newline final: flip-browser-qa:v1, hostname imutável do FlipForm, runId, issuedAtMs, expiresAtMs. Não incluir esquema no hostname. Não registrar ticket. Gerar um ticket por execução, só quando aprovado. Relógio sincronizado.
- FlipForm verifica assinatura em tempo constante e encaminha somente a claim (runId, issuedAtMs, expiresAtMs) para URL fixa do worker, com bearer independente e Trusted Sources OIDC. Worker verifica janela e formato novamente. Sem GET que cria VM, sem fallback para execução se erro.
- VM 1 vCPU, timeout 60s, deny-all, sem portas, sem persistência, stop em finally. Nome fixo flip-browser-qa-<runId>. Criação atômica via Sandbox.create, nunca getOrCreate/resume. API v4 rejeitou nome de sandbox já parado em teste controlado; validar no SDK em execução real, inclusive concorrência/repetição e contagem de sessões. Não excluir o nome até todos os tickets correspondentes estarem expirados; sem essa garantia não aprovar QA. Uma assinatura autoriza só o seu run ID; quotas globais/por tenant e kill switch distribuídos continuam obrigatórios antes de login real.

### Emissão local após READY (PowerShell)
Gerar FLIP_BROWSER_QA_OPERATOR_KEY localmente com CSPRNG de 32 bytes (por exemplo, o comando já usado para token); copiar o valor exclusivamente para o campo Sensitive do FlipForm Staging e guardar a chave no gerenciador de segredos do operador. Não colocar no Browser. Na mesma sessão, manter os bytes em $keyBytes ou recuperá-los do gerenciador sem imprimir. Depois que os dois builds estiverem READY, ajustar $hostName para o hostname imutável do FlipForm e executar:
```powershell
# $keyBytes deve conter exatamente os 32 bytes da chave do operador, não o token worker.
if ($keyBytes.Length -ne 32) { throw "Invalid operator key" }
if ($hostName -notmatch '^flipform-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$') { throw "Invalid staging host" }
$nonce = New-Object byte[] 16
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($nonce)
$rng.Dispose()
$id = [BitConverter]::ToString($nonce).Replace("-","").ToLowerInvariant()
$issued = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$expires = $issued + 540000
$message = @("flip-browser-qa:v1",$hostName,$id,[string]$issued,[string]$expires) -join [char]10
$hmac = [System.Security.Cryptography.HMACSHA256]::new([byte[]]$keyBytes)
$sig = [BitConverter]::ToString($hmac.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($message))).Replace("-","").ToLowerInvariant()
$hmac.Dispose()
("v1.$id.$issued.$expires.$sig") | Set-Clipboard
```
Abrir https://<hostname-imutavel>/api/diagnostics/flip-browser em navegador com SSO Vercel já autenticado. Colar ticket no formulário e executar uma vez. Não enviar o ticket ao chat nem usar URL de compartilhamento. Limpar clipboard após envio. Em falha, não insistir nem gerar novo ticket automaticamente. Verificar resposta HTTP/JSON e VM parada via API. Testes negativos: flag OFF, host alias, GET, origem errada, ticket inválido/expirado, repetição e concorrência. Não abrir exceções de proteção.
Ao encerrar: flags 0, redeploy seguro, invalidar/rotacionar ambas as chaves de QA, verificar proteção dos deployments anteriores, não emitir novas autorizações, limpar nomes somente após expirarem tickets; expirar snapshot quando não necessário e confirmar custo. OIDC runtime e bloqueio distribuído via SDK não são considerados homologados apenas com os testes offline. Nenhuma migração, grant, login real ou envio ao GoJus.

## Hardening pré-piloto: gates e Chromium
Configuração e teste no FlipForm restritos ao projeto flipform-staging (VERCEL_ENV=production do projeto isolado, não produção principal) com QA explicitamente 0. Worker real também exige GOJUS_LOGIN_TEST_ENABLED=1, FLIP_BROWSER_QA_ENABLED=0 e GOJUS_LOGIN_EGRESS_VERIFIED=1; Chromium exige sandbox nativo, ambiente filho mínimo e bloqueio de WebSocket, sem fallback. Estes controles não comprovam isolamento de rede nem substituem a trava global/por tenant. O servidor legado de login não é ainda a ponte da microVM. Não ativar flags, grants ou credenciais antes de implementar e homologar a ponte efêmera real, egress efetivo, limites distribuídos e kill switch revogável. Não interpretar flags de deploy como kill switch distribuído. Revisar proteção e expiração de deployments QA anteriores separadamente.
