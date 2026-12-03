# CC-02/03 — ensaio de DDL da Cessão de Crédito

Base: PR #720 merge c0d79650cb68ae4134ed576220a282875c46a5f3; CI 47161773423 e Playwright 47161773580 aprovados. Os dois workflows históricos PR01 foram ignorados; não são evidência de homologação desta DDL.

## Entrega
- Novo passo dentro do CI existente, sem novo workflow ou serviço pago. Valida DATABASE_URL e DIRECT_URL locais via guard existente, cria somente o banco descartável flipform_cessao_sql no runner e fixa psql em 127.0.0.1:5432/postgres. ON_ERROR_STOP e pipefail; exige marcador positivo.
- Usa predecessor mínimo sintético, aplica os dois arquivos DRAFT existentes exatamente como estão, e testa preservação dos registros anteriores, ausência de configuração/ativação automática, rascunho inerte, default OFF, FKs compostas entre tenants, reserva exclusiva de número, RESTRICT de referências e persistência da restrição após revogação.
- Transação de testes revertida e verificada; DDL permanece apenas no banco descartável do runner. Este teste NÃO é rollback de migração de produção, não usa cópia do banco real, não compara ainda o diff integral de Prisma com o predecessor real, nem confirma nomes de constraints/índices no catálogo de produção.
- Nenhum runtime, schema Prisma, SQL DRAFT, credencial, flag, acesso, dado real, rota ou produção alterado neste PR. Não executar os arquivos DRAFT em staging compartilhado ou produção por causa deste merge.

## Gates restantes
1. CI deste PR deve mostrar o passo Cessao operation and binding additive SQL rehearsal com sucesso e marcador CESSAO_DDL_REHEARSAL_OK.
2. Comparar o diff Prisma offline com predecessor autorizado e ensaiar lifecycle/rollback de DDL em clone isolado sem dados reais; revisar índices/locks e referências RESTRICT. Fazer revisão de migração separada.
3. Completar enforcement de permissões das rotas e SSR, leituras diretas, escritas, inbox, webhooks, jobs, métricas, notificações e gestão de grants; testar operação real somente após cobertura integral. Rascunho não autoriza criar pipeline nem importar.
4. Homologar /me e catálogo de abas mediante autorização do fornecedor, obter contrato oficial dos escopos e campos; ativação técnica somente sob aprovação explícita. Sem sincronização real.
