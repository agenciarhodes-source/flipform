# GoJus — transporte sintético de uso único

## Escopo
O cofre real da Junqueira foi validado localmente no PR #721. Este incremento não lê esse cofre. A única carga gerada é um login fictício, com domínio example.invalid, vinculado a um runId aleatório. Não aceita login, URL, comando, tenant ou segredo do navegador. Nenhuma sessão Chromium, VM, envio de documentos ou consulta externa.

## Protocolo
- Desenvolvedor autenticado, empresa gojus-qa, grant vigente, POST vazio e mesma origem, host imutável de flipform-staging. Requer GOJUS_TRANSPORT_FIXTURE_ENABLED=1; QA antigo, piloto e login real explicitamente 0.
- Gera um ticket de 20s. HKDF-SHA256 deriva uma chave por execução a partir da chave HMAC de staging existente, AES-256-GCM com IV aleatório e AAD vinculada ao host, runId e janela. Assinaturas HMAC de domínios distintos para pacote, consumo e recibo. Não envia a chave do cofre.
- Reserva persistente no Neon (rate_limit_buckets, namespace próprio); intervalo global mínimo de 60s. Não usa fallback de memória nem abre o gate de login.
- Worker staging verifica assinatura, prazo, bearer, formato; callback para host imutável assinado do emissor, via OIDC/Trusted Sources e HMAC, consome atomicamente 0 -> 1 no banco. Só após HTTP 204 de consumo descriptografa a carga fictícia, valida conteúdo esperado, limpa buffer e devolve recibo autenticado. O emissor devolve apenas flags booleanas e registra auditoria sem payload.
- OIDC é validado pela proteção da Vercel, não pela mera forma do JWT. A autorização de rede deve ser limitada aos dois projetos staging. Não desativar SSO, não criar bypass público.

## Homologação operacional (ainda não executada)
1. Após merge, confirmar deploys de flipform-staging e flip-browser-staging. Confirmar que a chave e token do piloto já existem nos dois projetos, sem consultar valores. Renovar exclusivamente grant QA se necessário.
2. Em Trusted Sources de flipform-staging, permitir exclusivamente flip-browser-staging no ambiente correspondente (sentido inverso da autorização anterior). Manter a autorização flipform-staging -> flip-browser-staging. Confirmar identidade OIDC efetiva em ambos os sentidos.
3. Ativar GOJUS_TRANSPORT_FIXTURE_ENABLED=1 somente nos dois projetos isolados de staging, com GOJUS_PILOT_FIXTURE_ENABLED=0, FLIP_BROWSER_QA_ENABLED=0, GOJUS_LOGIN_CONFIG_ENABLED=0 e GOJUS_LOGIN_TEST_ENABLED=0. Redeploy somente dos projetos staging. Produção não deve receber nenhuma nova variável.
4. Operador entra como Desenvolvedor em gojus-qa, abre o console no host imutável e executa POST vazio para /api/integrations/gojus/transport-fixture. Esperado {ok:true,synthetic:true,externalLogin:false,vmStarted:false}. Conferir auditoria gojus.transport_fixture.verified e ticket consumido no Neon sem expor corpo ou chaves. Desligar flag após teste. Testes automatizados comprovam consumo concorrente e rejeições; execução real do replay ainda precisa ser verificada no ambiente.
5. Não interpretar êxito como transporte de senha real. Este protocolo sintético usa chave compartilhada de staging, não é aprovação de arquitetura de produção. Futuro transporte de credenciais reais deve ser segregado, com autorização por operação, revalidação da revogação, segredos efêmeros e endpoint exclusivo; também exige egress, isolamento Chromium e parada de emergência homologada. Não ligar o robô ainda.

## Custos
Reusa CI offline e PostgreSQL descartável já existentes. Teste operacional usa apenas funções serverless e Neon, sem microVM, Chromium, IA ou API externa GoJus. Sem migration e sem novos serviços.
