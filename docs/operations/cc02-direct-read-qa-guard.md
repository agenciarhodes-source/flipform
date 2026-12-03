# CC-02 — proteção de consultas diretas e rotas em QA local

Base: PR #722 merge 3e425b8dac8b818be7eb1337cf53c35dd4e5e3b5. CI 47166570056 e Playwright 47166570356 aprovados; passo Cessao operation and binding additive SQL rehearsal aprovado no Smoke Test. Evidência limitada ao predecessor sintético e ao banco descartável.

## Entrega
- GET /api/leads/[id] e GET /api/pipelines/[id] reutilizam readOperationResource, em snapshot repeatable-read, exclusivamente com guard QA local já existente. Resposta mínima identificada por qaProjection; não inclui conteúdo de conversas, anexos, histórico, tarefas ou outros dados relacionados. ID inexistente ou fora do escopo retorna 404. Falha de consulta retorna 503 sem fallback ao handler legado.
- withPermission e withAuth, no modo explicitamente solicitado CI/local, permitem somente GET nas três listagens, nos dois detalhes e no endpoint sintético já existentes; demais métodos e caminhos são negados. Host ou banco inválido no modo solicitado resulta em bloqueio. Não é um controle de produção. Com modo desligado, comportamento legado permanece.
- Testes de política no teste PostgreSQL já incorporado ao CI; não adiciona workflow. Teste de serviço anterior cobre acessos cruzados e revogação. Testes HTTP autenticados do novo guard, consistência de respostas das listagens e cobertura de rotas fora dos wrappers ainda pendentes.

## Limites e próximos gates
- NÃO ativar operações reais: o modo QA não protege SSR, rotas fora dos dois wrappers, APIs M2M, callbacks, webhooks, tarefas e jobs. As três listagens existentes precisam de revisão de relações e consistência transacional antes de uso real. O detalhe mínimo não substitui a interface operacional completa. O guard não é uma autorização para executar escritas.
- Próximo: inventariar e fechar acessos fora dos wrappers e integrar escopo em todas as consultas/ações reais, incluindo inbox e dashboard. Comparar DDL offline com predecessor autorizado e ensaiar ciclo de vida. Não executar DDL, não configurar flags de staging/produção e não importar dados por este PR.
- Nenhuma credencial, acesso, pipeline, WhatsApp, dado real, migração ou produção alterados. CI deste PR ainda não confirmado. Sem merge automático.
