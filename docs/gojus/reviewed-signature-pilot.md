# GoJus — revisão dos contratos e assinatura manual assistida

Primeira entrega para titular adulto com um signatário por documento. Não depende de tese fixa. Não atende ainda representante legal, testemunhas ou assinatura a rogo. Não é lançamento no GoJus.

## Fluxo
1. Gerar novo conjunto de rascunhos Word com os campos conferidos, nome completo e CPF protegido do titular. O lote vincula os modelos, revisão da tese, documentos fonte e identidade por HMAC; rascunhos antigos sem esse vínculo não são elegíveis.
2. Conferir cada Word e preparar PDF para assinatura. Cria um documento ZapSign via upload base64_docx usando o token cifrado existente da empresa. Cada criação tem ID único persistido antes da chamada; não repetir criação incerta, reconciliar na plataforma. A criação pode consumir créditos. As opções de notificação automática ficam desligadas e não são enviados contatos do cliente nessa etapa.
3. Consultar situação e baixar o PDF original convertido pela ZapSign. O arquivo é armazenado privado na biblioteca do lead, com hash e verificação após upload. A atendente confere todas as páginas, conteúdo e signatário de todos os documentos e aprova o conjunto completo. A aprovação vincula os hashes exatos.
4. A ação Enviar para assinatura envia explicitamente o link de cada documento pela conversa WhatsApp do lead, com permissão do usuário e idempotência do outbox. Antes do envio, reconfirma estado remoto, identidade e hash do PDF. Entrega incerta não significa envio confirmado. Não dispara mensagens ao preparar ou aprovar.
5. Consultar situação novamente; consulta autenticada de documento na ZapSign, exige ID externo e token correspondentes, status do documento e do único signatário. Preserva separadamente o original e o assinado (não os modifica). Arquivo assinado só é marcado recebido depois da persistência verificada. Assinatura recebida não é aprovação jurídica.
6. Revisão humana do retorno assinado e vínculo ao futuro PDF completo ainda pendentes. Não reutiliza automaticamente o manifesto de fechamento antigo para indicar conclusão. Não altera etapas de vendas ou lança casos.

Documentação oficial: https://docs.zapsign.com.br/documentos/criar-documento e https://docs.zapsign.com.br/documentos/detalhar-documento. Restringe URLs aos hosts documentados; se o fornecedor usar outro host ou contrato de resposta, falha fechado, sem encaminhar credencial.

## Ativação controlada
OFF por padrão. GOJUS_MANUAL_SIGNING_ENABLED=1 e GOJUS_MANUAL_SIGNING_TENANT_ID com ID exato da empresa, GOJUS_SIGNING_RETENTION_VERIFIED=1, flags de rascunhos e lifecycle existentes, grants gojus_sheet, lead_cpf, closing_signed_check e ZapSign autorizada/configurada. Antes de habilitar: validar política jurídica de assinatura, tratamento de dados, custo e retenção privada (5 anos já usados pelo fluxo legado, confirmar no bucket e escritório), conta de teste separada, webhook e formato real do PDF. Nenhuma credencial, flag ou grant foi alterado. Nenhuma chamada real ao provedor ou WhatsApp foi executada durante a criação do PR.

O piloto usa estados gojus_* distintos dos estados de contratos antigos, consultados manualmente; webhook e lembretes antigos não processam esses estados. Com flag ligada, as duas rotas de envio automático antigas ficam suspensas para a empresa selecionada, e uma conversa com registro manual permanece protegida de novas criações automáticas mesmo após desligar a flag. Isso exige aprovação explícita, coordenação das operações e garantia de inexistência de envios antigos em andamento antes de ativar. Não habilitar em produção neste PR. Contratos anteriores na conversa bloqueiam a criação manual; versões novas, cancelamentos, reconciliação e recuperação de uploads pendentes precisam de operação humana antes de novo lote. Não excluir arquivos ou tentativas para contornar.

## Testes
Testes puros no CI existente: identidade do tenant, lote completo, versões, hashes, ausência de notificação automática, URLs e vínculo da resposta. Homologação real com ZapSign, conversão e assinaturas ainda pendente. Não afirmar integração 100% com base nestes testes. O botão Lançar no GoJus continua desabilitado.
