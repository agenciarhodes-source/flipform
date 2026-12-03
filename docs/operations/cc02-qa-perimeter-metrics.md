# CC-02 — perímetro HTTP de ensaio e indicadores por operação

Base: PR #723 merge 6cfe65583481baa031d7259f5973e27bcbedf1f7; CI 47171259830 e Playwright 47171260046 aprovados.

## Entrega
- Middleware em modo QA local explicitamente solicitado restringe os caminhos HTTP cobertos pelo matcher aos dois endpoints sintéticos GET /api/operation-access/qa/read e /api/operation-access/qa/metrics. Não permite SSR, administração, login, APIs legadas, callbacks, webhooks ou M2M nesse modo. Sessões sintéticas devem ser provisionadas fora do HTTP. Exceções do matcher de assets estáticos permanecem; isso não é isolamento de processos ou jobs. Nenhum comportamento alterado com modo QA desligado ou em Vercel.
- Allowlist exata na fronteira HTTP evita confusão entre rotas dinâmicas por ID e rotas estáticas. Adapters de rotas legadas dos PRs anteriores permanecem disponíveis para testes de serviço/handler, não fazem parte do perímetro HTTP desse ensaio.
- Endpoint de indicadores usa RBAC DASHBOARD_VIEW, sessão verificada, escopo do vínculo ativo e transação repeatable-read. Contagens por pipeline, status open/won/lost e total, com filtro adicional de responsável; não retorna dados pessoais ou monetários. Limite de 100 pipelines sem truncamento silencioso. Status legado ainda não é evidência de contrato assinado ou repasse de cessão.
- Fixture PostgreSQL existente ampliada para verificar totais owner, comercial e atendente exclusiva, inclusive lead erroneamente atribuído em outra operação e revogação. Teste de política da allowlist exata, host/banco e modo normal. CI atual, sem workflow novo.

## Limites / NO-GO
- Teste de política e serviço não substitui teste HTTP autenticado do middleware em execução. QA local somente, não ativar flags em staging/produção. Não há cobertura de jobs internos, ações de servidor ou isolamento de produção. Rotas e telas operacionais ainda não usam esse perímetro. Nenhum dashboard visual novo; métricas financeiras ainda pendentes.
- Próxima entrega deve priorizar uma operação funcional isolada: regras de etapas e deduplicação, persistência de fichas externas e sincronização sintética, e completar os caminhos de leitura/escrita/SSR existentes antes da ativação. Revisão integral de autorização, migração e homologação real continuam obrigatórias.
- Nenhum dado real, pipeline, credencial, API externa, flag, grant ou banco alterado. CI deste PR pendente. Sem merge automático.
