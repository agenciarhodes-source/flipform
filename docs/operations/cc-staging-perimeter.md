# Cessão — perímetro transitório de staging

Base: #737 merge 53ada3a6d3a0147f88d3f4c18548eca342193cb3; CI 47262671590, E2E 47262671594, CI/Security da main aprovados. O Smoke Test confirmou o novo ensaio HTTP autenticado e o delta Prisma consolidado.

## Entrega
- Perímetro explicitamente restrito ao projeto flipform-staging e ao tenant UUID configurado, reutilizando stagingConfigAllowed. CESSAO_OPERATION_PERIMETER_ENABLED=1 é uma quarentena de homologação, não ativação da operação. Sem flag, não altera comportamento dos clientes atuais nem consulta novas tabelas.
- Em withAuth, withPermission e withPlatformAdmin, bloqueia todos os caminhos do tenant selecionado salvo GET exato /api/operation-access/staging/read quando CESSAO_OPERATION_READ_ENABLED=1 também estiver presente. Nenhuma exceção para proprietário/desenvolvedor. Sessões server-side obtidas por getSession/getVerifiedSession são recusadas nesse tenant durante a quarentena. Interfaces usuais ficam indisponíveis, inclusive configuração via UI; preparar configuração antes da quarentena.
- O endpoint de leitura reutiliza RBAC, billing e plano de mensagens, membership direto ativo, escopo persistido e ownership; consulta em repeatable-read com projeção mínima de IDs/nome de pipeline, no-store, sem PII/valores, sem mutações. Fora do staging explicitamente autorizado, não serve dados. Falta de configuração ou erro não abre fallback.
- Testes de política no CI existente verificam flags, tenant, projeto, método, caminho e ausência de alteração para outros tenants. Testes HTTP aprovados do #737 cobrem o modo QA anterior, não o novo staging. CI deste PR pendente.

## NO-GO e homologação
- Não ligar flags no staging compartilhado com dados reais. Validar primeiro em banco isolado com fixtures sintéticas, autorizar migração e configurar tenant de ensaio. O comportamento deliberado é bloquear a interface usual e APIs envelopadas, não habilitar uma UI operacional.
- Não é perímetro integral: rotas que usam diretamente getSessionFromRequest/getVerifiedSessionFromRequest, handlers públicos, APIs M2M, webhooks, grupos multiempresa, ações SSR que não usam os accessors, jobs, filas, IA e outros serviços permanecem fora da proteção. É necessário fechar esses caminhos antes de qualquer ativação real; não usar o flag como garantia de isolamento completo. Desabilitar flags também devolve comportamento legado, portanto nunca criar dados reais reservados antes de concluir o perímetro.
- A migração definitiva, a homologação de staging real e da API financeira continuam pendentes. Nenhuma flag remota, credencial, deploy manual, dado real ou banco alterado; sem merge automático.
