# CC-04B — provisionamento operacional sintético

Base: PR #729 merge 739052e4679c6db8128440ab7a8263bf7d3965fe; CI 47248788649 aprovado, E2E 47248788356 em execução na primeira consulta.

## Entrega
- provisionSyntheticOperation: serviço interno exclusivamente CI/PostgreSQL descartável, tenant cc03-qa-*, conexão externa inativa. Exige proprietário direto ativo sem restrição, revisão exata do rascunho e ausência de configuração ou pipeline homônimo. Não é endpoint ou aprovação produtiva.
- Em transação serializável com lock por tenant, revalida atendente ativa sem restrição, número conectado não legado, ausência de leads/conversas atribuídos, conversas no número, marcações de números e acesso a não atribuídos. Cria pipeline não padrão com oito etapas, configuração sintética ativa, reserva, marcador de restrição, grant, marcação de WhatsApp e auditoria. Não envia mensagem, não altera funil comercial e não habilita conexão externa. Repetição é rejeitada explicitamente, não gera duplicatas.
- Teste PostgreSQL existente agora usa o provisionador em lugar de criar manualmente as reservas e grants. Cobre proprietário inválido, revisão obsoleta, atendente ocupada, ausência de criação parcial, configuração válida, duplicidade, importação e ficha de negociação, preservação local e revogação. Sem novo workflow, migration ou schema.
- Guardas locais não substituem autorização de produção. A seleção do número legado segue a heurística anterior; confirmar regra de negócio e identidade do número principal antes do uso real. O código não resolve status de etapa, concorrência com rotinas que não adotam o mesmo lock, lifecycle/revogação, autorização integral de SSR/APIs/jobs ou recebimento e envio de mensagens.

## Gate seguinte
Consolidar diff/migrações de todos os modelos de cessão e plano de reversão em banco isolado; completar o isolamento real e testes HTTP; homologar contrato /me, abas e dados de casos em staging autorizado. Só então expor provisionamento com autorização explícita e iniciar importação real. Não confundir operação sintética com operação disponível no FlipForm. Nenhuma alteração de credenciais, dados reais, flags, banco ou deploy produtivo. CI do novo PR pendente; sem merge automático.
