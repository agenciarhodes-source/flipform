# Cessão — delta consolidado de Prisma e ensaio de reversão

Base: PR #731 merge d4836f62f8305250370cc6abd31c77b25c17db4b. Os runs do head 40563f30d7dadd807eb586b79e74f585b3197107 foram cancelados/ignorados; nenhum CI/E2E aprovado nesse head. O CI de #729 passou, E2E cancelado. Não considerar a implementação integrada homologada até o CI e E2E deste PR passarem.

## Entrega
- Projeta exatamente os oito modelos de Cessão e as relações/índices inversos já revisados no fixture de auditoria histórica, mantendo os demais modelos. O predecessor projetado é uma hipótese explícita de schema, não uma inspeção do Neon.
- Prisma 5.22 gera SQL forward/reverse offline a partir dos schemas completos. Guard allowlist exige as oito tabelas e quatro índices legados previstos, restringe criação de índices e alteração de FKs às operações aprovadas, e impede DDL de outra finalidade. SHA-256 dos dois scripts no log do CI.
- Dentro do Smoke Test já existente, cria banco local descartável flipform_cessao_full, com conexão explicitamente local e guard dos dois URLs. Materializa predecessor via db push apenas nesse banco, aplica delta em transação, exige diff vazio para schema atual, reverte em transação e exige diff vazio para predecessor, reaplica e exige diff vazio novamente.
- Reversão somente no banco descartável exato, com lock exclusivo e todas as oito tabelas vazias. Não é estratégia de rollback após importação real: nesses casos, preservar registros, desligar operação e preparar correção forward sob revisão específica.
- Ensaio anterior dos dois SQL DRAFT permanece inalterado. A nova geração abrange também snapshots, checkpoint e associação caso/lead; os quatro rascunhos não são automaticamente publicados como migrations. Sem novo workflow, serviço pago externo ou deploy manual.

## Aceite e limites
- Confirmar CI completo, Smoke Test com CESSAO_CONSOLIDATED_DELTA_OK e Playwright E2E no head atual, inclusive teste de provisionamento/importação do #731. Se falhar, corrigir a causa no mesmo PR; não ignorar checks.
- O SQL gerado é candidato de homologação, não migration versionada ou autorizada. Revisar delta gerado, constraints, índices, locks, dependências e diferenças do catálogo real em staging isolado autorizado antes de publicar uma migration definitiva. Guard é restritivo mas não é parser SQL geral.
- Sem nenhuma chamada real, configuração, grant, ativação, credencial, dado de cliente ou alteração no banco de produção. Isolamento integral, testes HTTP e contrato real da API seguem como bloqueios. Sem merge automático.
