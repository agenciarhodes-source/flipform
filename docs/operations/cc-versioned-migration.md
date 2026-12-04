# Cessão — migration versionada candidata

Base: PR #740 merge 937ebb83a780cdc72e8305e1845227efe65bf83a. CI 47326073686, E2E 47326073799, Security 47326859833 e CI push 47326859671 aprovados.

## Entrega
- prisma/migrations/20261204120000_cessao_credit_foundation/migration.sql consolida os quatro rascunhos em oito tabelas, sete índices explícitos (quatro em tabelas existentes) e quinze FKs com RESTRICT. As PKs geram índices adicionais. Nomes das constraints seguem convenção Prisma/PostgreSQL. Nenhum INSERT, UPDATE, DELETE, DROP, backfill ou ativação.
- O ensaio consolidado já existente continua gerando forward/reverse e validando o delta Prisma. Depois da reversão vazia em PostgreSQL local, aplica o arquivo versionado exato em transação e exige diff vazio para o schema atual, com marcador CESSAO_VERSIONED_MIGRATION_OK e SHA-256. Nenhum novo workflow ou banco externo.
- O SQL foi construído a partir dos rascunhos revisados, não copiado de uma execução em Neon. CI deste PR deverá demonstrar equivalência ao Prisma; ainda pendente.

## Gate de aplicação
1. Confirmar CI, Smoke Test (incluindo marcador) e E2E. Não aplicar se houver divergência ou falha.
2. Identificar e autorizar explicitamente projeto/branch/banco de staging realmente isolado. Confirmar ausência de conexão com produção, dados pessoais reais, workers ativos e webhooks, e disponibilidade de recuperação. Não assumir que o staging compartilhado é isolado.
3. Comparar catálogo real somente leitura com predecessor esperado: tabelas/colunas/tipos, índices únicos, FKs e estado da migration. Se houver estruturas parciais, divergência ou dependência ausente, parar e revisar SQL específico; não ignorar erros nem executar o histórico inteiro.
4. Após aprovação separada, aplicar somente o arquivo revisado numa transação com conexão direta, limites de lock/statement e parada no primeiro erro. Validar catálogo resultante, ausência de linhas novas e funcionamento dos fluxos existentes. Registro de migration, caso necessário, exige confirmação do estado real e processo aprovado. Não executar prisma migrate deploy em produção.
5. Manter as flags e conexão desativadas. Reversão ensaiada é apenas para banco descartável e tabelas vazias; nunca apagar dados reais para reverter.

## Limites
Nenhuma execução em Neon, alteração de credenciais, flags, deploy manual ou dados reais neste PR. Perímetro produtivo e isolamento de workers/processos ainda pendentes. A API financeira v1 é somente leitura; escrita de volta depende de contrato externo novo e autorizado, não faz parte desta entrega.
