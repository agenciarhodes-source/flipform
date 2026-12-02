# GoJus — teste manual com dois controles no lead

Objetivo: separar a qualidade do atendimento comercial da qualidade da preparação dos contratos e do lançamento jurídico. O piloto com casos reais depende de autorização do escritório e da homologação do portal; não cadastrar cliente fictício no GoJus real.

## Primeira entrega: contrato para conferência

Em Documentos do lead, o botão Gerar contrato abre seleção explícita de conversa/tese e situação de assinatura. Usa somente modelos DOCX mapeados à tese, sem fallback genérico. Modelos PDF sem mecanismo de preenchimento ou marcadores desconhecidos bloqueiam a geração. Campos de nome, e-mail, telefone, cidade e UF são pré-preenchidos do lead; CPF vem da fonte cifrada existente; tese/data são derivadas no servidor. Os demais campos exigem conferência e preenchimento humano nesta entrega. Não existe extração completa dos arquivos nesta versão, não há envio automático para assinatura.

Após confirmação, a geração efetiva usa fillDocx e salva cópias privadas Word no prefixo temporário flip-pdf-temp/, com metadados e hashes na auditoria. A UI lista os rascunhos e permite download autorizado, expiração de aplicação em 23h e lifecycle R2 de até 1 dia. Não guardar valores preenchidos, credenciais nem links assinados em logs. A auditoria é registro temporário de artefatos nesta entrega; a versão definitiva precisa de entidade própria de documentos/revisões e retenção jurídica aprovada. Não usar rascunhos como arquivos assinados. Não alterar modelos originais.

Ativação separada: GOJUS_MANUAL_CONTRACT_DRAFT_ENABLED=1 somente após validação do prefixo e do bucket (GOJUS_PDF_R2_LIFECYCLE_VERIFIED=1), concessão gojus_sheet para a empresa autorizada e revisão operacional. Sem mudança de flags ou concessões no PR.

## Entregas pendentes antes de lançamento real

- Leitura estruturada dos arquivos autorizados do caso, extraindo somente os campos exigidos pelo modelo, com origem por documento/página, conflitos e campos ausentes; não inventar dados ou gravar credencial gov.br. Revisão humana antes da geração.
- Renderizar PDF para assinatura quando exigido e integrar o envio manual aprovado à assinatura existente (inclusive assinatura manual), registrando versão, IDs dos modelos, comprovantes, revisões e retorno assinado, sem sobrescrever originais. Os modelos vigentes e seus campos reais precisam ser conferidos por tese.
- PDF completo: reutilizar o gerador GoJus existente, juntar somente documentos exigidos, contrato, procuração e demais declarações da revisão aprovada. Manter originais assinados; a cópia combinada pode perder validade criptográfica. Guardar o PDF final em armazenamento privado com retenção aprovada pelo escritório, hash, preview e download na aba Documentos.
- Lançar no GoJus: o botão permanece DESABILITADO nesta entrega. Exigir documentos e assinaturas completos, PDF aprovado, autorização por caso, consulta CPF, conexão real homologada, controle transacional de duplicidade e reconciliar resposta incerta. Só marcar como lançado após confirmação inequívoca do ID externo, sem mover lead ou acionar cliente automaticamente.
- Não confundir cadastro interno e protocolo judicial. Sem execução em tribunal.
- Reutilizar os mesmos serviços para automação futura da IA; depois da homologação, desativar os controles manuais de teste sem remover trilha de revisão, auditoria e intervenção humana.

Sem chamadas a portal externo, alteração de schema, envio WhatsApp, migração, secrets ou ativação operacional neste PR. Testes automatizados das regras são adicionados ao CI existente; homologação de geração com modelo real ainda pendente.
