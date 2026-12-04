# Entrega funcional 02 — consultas inteligentes GoJus
Estado: DRAFT, não operacional. Não fazer merge enquanto o adapter real e os testes não estiverem completos.

## Implementado nesta branch
- Contrato de leitura com vínculo exato de CPF, cliente e caso, busca completa, resultado ambíguo/indisponível e status previamente mapeado. Nenhum CPF ou nota privada no resultado.
- Entrada interna para Camila (WhatsApp) e Helena (Instagram) após os gates existentes de atendimento. Identifica intenção explícita de andamento; nenhum CPF vindo do prompt é usado. Gate OFF por padrão, tenant e IDs dos agentes explícitos; somente fallback de revisão humana vinculado à conversa e ao responsável ativo, com auditoria e deduplicação. Não é consulta real e não libera divulgação.
- Sem migration, novo job, nova empresa, worker ou credencial.

## Fechamento neste mesmo PR
- Homologar o login da entrega 01 (OIDC/egress/SDK). Não ampliar os grants de desenvolvedor para agentes.
- Mapear no GoJus a tela e caminho de consulta CPF e andamento, paginação, zero/único/múltiplos, vínculo de cliente/caso, estados documentais vs processuais e permissões da conta dedicada. Observar com autorização, sem dados pessoais no chat. Os seletores do teste sintético não são os reais.
- Acrescentar o adapter real read-only com egress e operações exatas, payload autenticado e vinculado ao tenant, lead, caso, agente, identidade e pedido. Resolver CPF no backend e exigir identidade/representação confirmada (posse de CPF, nome ou telefone não basta). Revalidar versão, revogação e vínculo no consume; orçamento durável, sem retry e sem dados nos logs. Não reutilizar o piloto de login como se já aceitasse consulta.
- Ligar a execução ao pedido e validar resultado com caso remoto verificado; nunca usar primeiro resultado ou estado documental como estado processual. Sem escrita no GoJus, sem mover lead. Resposta ao cliente somente após autorização da divulgação e revalidação da conversa, usando mensagens determinísticas com dados mínimos; fallback seguro.
- Testes de isolamento, identidade, replay, erro de login, resultado ambíguo, mapeamento e revogação; CI existente e homologação controlada antes do merge.
