# Cessão — ensaio HTTP autenticado

Base: PR #733 merge aaf3aa6c0178b10a10c8ab61b33d375b223965b7. CI 47258967971 e Playwright 47258967944 aprovados. O Smoke Test confirmou os ensaios SQL inicial e consolidado, incluindo reversão vazia; CI e Security na main também aprovados. Não houve aplicação de migração em Neon.

## Entrega
- O cenário sintético integrado de provisionamento, sincronização e ficha passa a incluir requisições HTTP reais ao Next.js já compilado, em processo separado no runner, bind 127.0.0.1:3017. Reutiliza o Smoke Test e o PostgreSQL descartável; não cria novo workflow nem executa API financeira ou WhatsApp.
- A flag CESSAO_HTTP_QA_TEST só habilita as verificações HTTP no teste. O helper exige CI, guard de URLs locais e modo QA. Sessões assinadas exclusivamente com a chave de teste e usuários sintéticos provisionados no banco. Não há login ou emissão de tokens via nova rota.
- Confere proprietário e agentes comercial/cessão, pipelines, IDs diretos de leads e conversas, totais, ficha de negociação, sessão ausente, papel divergente, parâmetro indevido, bloqueio de rotas comuns/SSR/webhooks e POST, e revogação com a mesma sessão. O serviço de leitura existente passa a aceitar também o prefixo sintético cc03-qa-* para exercitar o cenário integrado. O modo HTTP não altera os endpoints disponíveis em produção.
- O passo exige marcadores CESSAO_AUTHENTICATED_HTTP_OK e CESSAO_HTTP_REVOCATION_OK e nenhum teste ignorado. Encerra o processo de ensaio antes do smoke normal. Resultados ainda pendentes no CI deste PR.

## Limites e próxima entrega
- O teste comprovará, se passar, somente o perímetro QA dedicado. Não é prova de isolamento dos endpoints legados, SSR, ações, webhooks ou jobs em produção. O segredo JWT de teste e o servidor local não são mecanismos de autenticação produtiva.
- A próxima entrega deve definir e aplicar um perímetro de operação real, sem depender do modo CI; negar caminhos não revisados a perfis/recursos restritos, sem liberar a operação até cobrir as superfícies comerciais e assíncronas. Publicar migration definitiva separadamente após inspeção do schema de staging autorizado e revisão do delta. Homologar API real, escopos e campos antes de importação.
- Nenhuma mudança de schema, credencial, flag de ambiente remoto, dado real, pipeline produtivo ou deployment manual. Sem merge automático.
