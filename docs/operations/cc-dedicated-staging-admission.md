# Cessão — primeiro deployment dedicado

## Ambiente existente
- Neon project holy-fog-36254823 / branch br-ancient-cake-bcr3dune / banco flipform_staging. Endpoint ep-green-glitter-bct9khsa. 129 tabelas, 8 Cessão, 15 FKs RESTRICT, 7 índices confirmados antes do cadastro de empresa sintética.
- Tenant sintético 77d013d1-d7f2-4ee8-b311-d6efed740002, premium-pro cortesia, sem cobrança. Usuários ainda não criados.
- Vercel prj_vKfwWD1YCZlyLxSgGbATWzgjYTeR / flipform-cessao-staging. Proteção Vercel para todos os deployments. Zero deployments confirmado. Não conectado automaticamente ao GitHub; não mexer no projeto flipform-staging do Gojus ou no projeto produtivo flipform.

## Entrega
- Substitui a autorização anterior da Cessão pelo deployment dedicado, tenant sintético exato e URLs de banco vinculadas ao compute aprovado. Exige DATABASE_URL pooled, DIRECT_URL direta, banco flipform_staging, TLS obrigatório e parâmetros esperados. Não contém credenciais reais, nem as lê ou imprime em logs.
- Flag CESSAO_DEDICATED_STAGING=1 é adicional e exclusiva do novo projeto. Middleware nega requisições cobertas se opt-in/projeto/banco não coincidirem. Quarentena HTTP segue flag separada; não ativá-la na fase de login/configuração. Sem a flag de configuração, o cofre e probe da Cessão continuam indisponíveis.
- Projetos comuns sem a nova flag continuam com comportamento usual; a antiga autorização específica da Cessão no staging compartilhado deixa de existir. Gojus não alterado.
- Testes de política e middleware existentes atualizados para identidade nova e URLs fictícias com senha dummy, nunca conectar esses fixtures ao Neon. Novo CI ainda pendente.

## Gate primeiro deployment
1. PR aprovado e merge manual. Verificar exatamente o commit, proteção Vercel e as cinco variáveis já cadastradas (sem revelar valores). Conferir no Neon que URLs de ambas as conexões correspondem ao compute acima. Adicionar CESSAO_DEDICATED_STAGING=1 exclusivamente ao novo projeto. Não copiar segredos de produção nem habilitar API externa, WhatsApp, IA, workers ou cron.
2. Criar contas fictícias com credenciais independentes e MFA; configurar entitlement com prazo e aprovação. Até lá não haverá login válido no banco. Não importar dados reais. Config e probe têm flags independentes.
3. Primeiro deployment do commit aprovado somente no projeto novo, após revisão dos segredos e autorização. Conferir build, proteção e conectividade. A env Production do projeto de homologação não é a produção de clientes.
4. A validação da URL não prova conectividade, catálogo completo, segregação do banco ou proteção de jobs/build/rotas fora do matcher. Edge runtime e hostname real ainda precisam ser verificados no deployment; se indisponível, parar e corrigir. Não mudar flags de outros projetos. Não usar para clientes reais.

Nenhum deployment, credencial, variável remota ou banco alterado por este PR. Sem merge automático.
