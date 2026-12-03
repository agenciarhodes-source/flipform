# Verificação local do cofre de consultas

Após o merge e deployment, o Desenvolvedor autorizado poderá usar **Validar cofre** na conta compartilhada da Helena e Camila. A ação não recebe dados de login, identifica a empresa pela sessão verificada e recupera exclusivamente a credencial vigente do escopo de consultas. O servidor valida AES-GCM/AAD, chave, envelope e formato do login, retornando somente resultado booleano e externalLogin:false. A auditoria registra sucesso ou falha de integridade, sem segredos.

Nenhuma chave é enviada ao worker, ao navegador ou ao modelo. Nenhuma chamada ao GoJus, execução de microVM ou abertura do gate. Não prova autenticação externa nem permissões de somente leitura. Testes negativos offline: outra empresa, conexão, chave, escopo e dados inválidos. Sem migration, flags adicionais ou execução de serviços externos no CI.

Próxima etapa após a comprovação local: definir e homologar transporte efêmero autenticado, proteção contra replay, isolamento de sessão, política de egress e parada de emergência para o executor real. Preferir conta externa dedicada com permissão somente leitura. Não habilitar consultas nem lançamentos antes dos controles serem validados.
