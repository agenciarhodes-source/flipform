# GoJus — execução operacional: primeira entrega sintética

Estado: implementação executável em fixture offline; não é integração operacional com o portal real.

## Fluxos exercitados

- Consultar CPF sintético e distinguir resultado completo vazio, único, ambíguo e indisponível.
- Pré-cadastro com os rótulos observados no manual, PDF sintético único, conferência de todos os campos e hash do arquivo. Senha INSS fica vazia; não há campo de credencial no contrato de entrada.
- Revisão vinculada ao conteúdo, expiração em dois minutos, confirmação explícita e nova consulta antes de salvar. A revisão é consumida uma vez.
- Verificar comprovante e consultar novamente para confirmar o identificador criado. Se o resultado for incerto, parar para reconciliação, sem nova submissão automática.
- Lançar caso interno e consultar seu status em telas fictícias separadas. Não é protocolo judicial.
- Testar duplicidade e vínculo cliente/caso. Nenhuma informação de cliente real é aceita. A fixture intercepta todas as requisições e bloqueia WebSocket.

O núcleo aceita apenas driver synthetic, dados fixos e identificadores QA. O controle de revisão e tentativas é local à instância de teste, não persistente nem autorização de produção. O script Chromium é executado nos jobs CI e Playwright existentes; não cria novo job pago. Nenhuma rota, flag, banco, credencial ou deploy de produção é alterado pelo código.

## Critérios para substituir a fixture pelo portal real

1. Concluir piloto isolado e parada de emergência; provar transporte OIDC/HMAC, restrição de egress, execução e encerramento. Não tratar sucesso da fixture como evidência de login real.
2. Validar o login com conta dedicada autorizada; não contornar MFA/CAPTCHA, não guardar sessão ou senha pessoal gov.br.
3. Completar o manual versionado: pesquisa por CPF (resultado vazio, único, duplicado e paginação), opções exatas de benefício/menor/UF/cidade, upload PDF e seus limites, confirmação/ID do pré-cadastro, tela distinta de lançamento de caso/processo, status e pendências. Mapear o estado documental separadamente do processual. Confirmar se senha INSS pode ficar vazia. Não presumir que pré-cadastro já cria processo.
4. Implementar adapter real com seletores específicos, origem fixa, escopo do tenant, CPF resolvido pelo backend, PDF autorizado e revisão do caso; não aceitar destinos, scripts ou comandos arbitrários. Nenhum dado pessoal em logs ou prompts. Preservar originais assinados.
5. Persistir job, aprovação vinculada ao tenant/lead/caso/operação/revisão/documento, idempotência transacional e registro de tentativa anterior ao envio. Resultado incerto exige reconciliação e busca no portal; nunca repetir cegamente. Garantir vínculo do identificador remoto com o caso correto.
6. Homologar primeiro consulta somente leitura; depois pré-cadastro e PDF com revisão humana, confirmação inequívoca e reconciliação; depois lançamento interno e consulta de andamento. Não alterar etapa do lead automaticamente nem publicar mensagem ao cliente sem fluxo autorizado.
7. Liberar separadamente cada operação para Junqueira Advogados após aceite, mantendo auditoria, revogação, limites e desligamento. Dimensionar inicialmente para cerca de 60 envios e 50 consultas por mês (estimativa operacional, não volume confirmado).

Os rótulos de busca e lançamento de processos, IDs QA e estados fixture_* são exclusivamente inventados para testes; não correspondem a elementos observados do GoJus. Nenhum lançamento, consulta real ou envio de documento real foi efetuado.
