# CC-03E — motor persistente de sincronização sintética

Base: PR #725 merge 6a160c3721e5dd2a1ae1ac3005c9b86112138b13. E2E aprovado; CI ainda em execução na última consulta. Revisar antes do merge deste PR.

## Entrega
- CessaoSheetSync e CessaoCaseSnapshot: identidade composta tenant/conexão/aba/caso, FK por tenant, revision BigInt, projeção JSON mínima de valores em centavos e flags, checkpoint por aba e geração para detectar execução concorrente.
- syncSyntheticSheet usa cliente já existente com transporte injetado, prévia paginada completa, overlap de 60s e commit atômico. Lock por tenant e revalidação de conexão desativada e tenant sintético; conflito de geração interrompe execução. Revisão antiga não sobrescreve e não avança checkpoint; revisão igual com conteúdo divergente ou timestamp diferente bloqueia todo lote. Ausência de caso não significa exclusão. Nenhum lead, conversa, estágio, evento financeiro ou mensagem criado.
- Execução limitada a CI local descartável, tenant cc03-qa-* e conexão Cessão inativa. Não há rota, scheduler, credencial real ou transporte de produção ligado ao serviço. Os testes usam exclusivamente respostas sintéticas; o contrato ainda precisa homologar formatos e paginação/estabilidade de IDs e timestamps.
- Teste PostgreSQL existente ampliado com novo teste de persistência: repetição, atualização, revisão antiga, lote incompleto, conflito com rollback, identidade independente por aba/empresa, projeção sem campos pessoais, nenhuma criação de leads/conversas. Não cria workflow adicional. Auditoria histórica reconhece os dois novos modelos exatos sem alterar a base histórica.

## Limites e próximos passos
- Identidade por aba é uma decisão conservadora até confirmação do fornecedor: se um caso mudar de aba, não unificar automaticamente; revisar potencial duplicidade. A API não garante snapshot estável, portanto a consistência de paginação observada não comprova completude em ambiente real; reconciliar antes de autorizar cursor produtivo. Datas com precisão superior a milissegundos e diferenças equivalentes de representação devem ser homologadas.
- Metadados não contêm nome, telefone, CPF ou dados para contato; ainda não é importação de leads. Implementar projeção pessoal mínima autorizada, regras de estágio explícitas, mapeamento de situação e vínculo de caso/lead com política de retenção e isolamento. Não inferir valor do contrato ou lucro a partir de aceite/repasse.
- DDL somente em docs, não é migration aplicada. Comparar com predecessor real autorizado e ensaiar constraints/lifecycle antes de aprovação. Ainda falta teste concorrente explícito, quota distribuída de sincronização, transporte real, descoberta/validação de abas autorizadas e scheduler. CI deste PR pendente.
- A operação permanece NO-GO para produção até isolamento de rotas/SSR/mutações, migração e homologação de fornecedor. Nenhuma credencial, acesso real, flag, deploy manual ou banco real alterado. Sem merge automático.
