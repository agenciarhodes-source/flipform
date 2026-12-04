# Cessão — quarentena HTTP do deployment isolado

Base: PR #739 merge 57b788808632467c35751ffce9592a93628d8d0b. CI 47264971461 e Playwright 47264971541 aprovados; CI/Security de push em andamento na primeira consulta.

## Entrega
- Nova flag CESSAO_STAGING_HTTP_QUARANTINE=1, restrita à identidade Vercel do projeto flipform-staging já reconhecida. Ao ligar, o middleware nega todos os caminhos HTTP cobertos pelo matcher antes de autenticação, rewrites de hostname e dispatch. Não depende de cookie, chave M2M, tenant informado no corpo ou autorização de cron.
- Única exceção: GET exato /api/operation-access/staging/read, condicionado também a CESSAO_CONFIG_STAGING_ENABLED, CESSAO_CONFIG_STAGING_TENANT_ID válido, CESSAO_OPERATION_PERIMETER_ENABLED e CESSAO_OPERATION_READ_ENABLED. Se a configuração de tenant/flags estiver incompleta, a quarentena continua bloqueando tudo. O endpoint exige sessão e escopo persistido; wrappers também bloqueiam outros tenants e métodos. Sem a nova flag, o endpoint de staging não serve dados.
- Testes no CI existente para rotas públicas, webhooks, M2M, cron, SSR, métodos, sessão de outro tenant, flags incompletas, ausência de quarentena e projeto produtivo. Teste adicional chama o middleware diretamente com NextRequest; não é HTTP real hospedado. Nenhum workflow novo.

## Restrições de operação
- A quarentena é deliberadamente global no deployment de staging, não apenas na empresa selecionada. Não habilitar no staging compartilhado nem em ambiente com cron/webhooks ativos. O login e as telas comuns ficam bloqueados; sessão sintética deverá ser preparada antes do ensaio. Flags permanecem desativadas; nenhuma configuração remota foi efetuada.
- O matcher existente exclui assets estáticos, favicon e _next/image. A proteção não é isolamento de rede, de bancos ou de processos; cron externos, workers, jobs que não passam por HTTP, processos já iniciados, outros deployments e rotas fora do matcher requerem controles próprios. Validar Vercel, aliases e acesso direto ao deployment antes do uso; não usar como perímetro de produção. Desligar a quarentena restaura comportamento legado, portanto não armazenar dados reservados reais.
- Próximo gate: migration versionada candidata e ensaio em banco de staging realmente isolado, com autorização explícita; catálogo real ainda não comparado. Homologar transporte e escopos da API financeira em ambiente autorizado e fechar autorização de recursos e tarefas antes de operação real.
- CI do novo PR pendente. Sem merge automático, deploy manual, chamadas externas, alteração de schema, credenciais ou dados reais.
