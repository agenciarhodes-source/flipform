# CC-02B1 — Persistência e leitura de operação (candidato)

Continuação do PR #712. Nenhuma rota pública ou página chama o novo serviço; não há configuração disponível em produção.

## Entrega
- Quatro modelos aditivos: configuração por tenant, reserva pipeline/WhatsApp, marcador persistente de restrição por membership e concessões revogáveis. FKs compostas impedem referências cruzadas entre tenants; exclusão RESTRICT. Três índices únicos compostos novos em tabelas existentes, necessários às FKs. Sem alteração de registros antigos.
- Leitura do vínculo direto ativo, sem confiar exclusivamente no papel cacheado. Restrição permanece mesmo sem concessões válidas. Configuração desligada que ainda possui reservas/restrições, operação desconectada/arquivada ou divergência de papel resulta em negação.
- readOperationWorkspace: candidato interno de leitura com sessão verificada, RBAC, escopo de responsável e filtros de operação por AND, com snapshot transacional para os dados da operação. Retorno mínimo e limitado a 100 itens por entidade; não substitui paginação final nem é endpoint.
- SQL em docs/operations/cc02b-operation-schema-DRAFT.sql, deliberadamente fora de prisma/migrations. Comparar ao diff Prisma offline, revisar constraints e ensaiar em PostgreSQL descartável antes de qualquer autorização de migração.
- Testes sintéticos de resolução de acesso na suíte existente. Não houve execução de CI completo pelo assistente.

## Decisões e limites
- Reutilizar perfil agent e membership existente; não criar nova função global.
- Configuração sem operações não permite acesso pelo candidato. Em configuração inconsistente, negar a operação inteira, inclusive ao dono no candidato, até reconciliação; não remover reservas para solucionar.
- Nenhum papel derivado de grupo ou Desenvolvedor ganha acesso operacional por esse candidato. A configuração técnica será autorizada separadamente. Revisar política comercial de acesso por grupos antes da ativação.
- SQL draft não é migração executada. Não fazer db push, migrate deploy ou SQL produtivo pelo merge. Revisar eventuais constraints e scripts de auditoria de schema existentes. A remoção de membership/WhatsApp/pipeline com reservas exigirá lifecycle específico.
- Snapshot de leitura não resolve revogação concorrente de mutações e inbox scope é carregado fora da transação; antes da exposição, validar plano/billing, número ativo e regras de ownership no servidor, revogação concorrente, paginação e escopo transacional de todas as dependências. Erro de banco não pode liberar fallback.
- Nenhum lead real, credencial, conexão API, número, usuário ou pipeline criado. Nenhuma flag ou deploy alterado.

## Próximo gate CC-02B2
Inventariar e integrar todos os caminhos de acesso (APIs, SSR, buscas, relatórios/export, métricas, notificações, tarefas, inbox/Direct, mídia, envio, formulários, M2M, jobs e IA); negar rotas não revisadas para membros restritos. Gestão owner de grants e configuração técnica separada. Implementar resultado explícito por etapa e deduplicação por operação; manter vendas existentes. Homologar migração, dois tenants e duas operações, revogação e desconexão, efeitos do lifecycle e regressão comercial. Antes da cobertura integral, NO-GO para ativar ou importar. CC-03 pode ser construído offline em paralelo.
