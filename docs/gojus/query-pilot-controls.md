# GoJus — controle interno do primeiro piloto

O gate por tenant pode ser armado por até 15 minutos e não é estendido enquanto estiver aberto. Exige operador Desenvolvedor ativo, MFA recente, prova de sessão, grants vigentes pela janela e flags compatíveis. Stop independe das flags de execução, mas exige operador válido; altera a época e impede novos consumos. A operação de gate e auditoria são transacionais; falha de banco/auditoria impede confirmar a alteração. Não é parada de VM, e não substitui mecanismo de emergência independente.

Limites conservadores do piloto: uma emissão de envelope a cada 120s e cinco por janela de 24h por tenant. Contadores persistentes na mesma transação do envelope; rollback em caso de falha de emissão. Não representam cobrança real nem quota definitiva. O fluxo futuro deve limitar custos antes de criar a VM, aplicar billing e RBAC em todas as fases e validar a proveniência de sessão, OIDC e autorização explícita. Os módulos continuam internos, sem rotas, provisionamento ou execução externa.

Testes no PostgreSQL descartável existente: cooldown, quota, rearmamento negado, stop com flags desligadas, invalidação após nova época. Não habilitar produção ou acessar credenciais reais neste PR.
