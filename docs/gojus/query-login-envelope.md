# GoJus — base criptográfica do login de consulta (não operacional)

## Resultado anterior
PR #724: staging retornou HTTP 200, recibo sintético verificado e auditoria no Neon; após revogação do grant gojus-qa, mesmo endpoint retornou HTTP 404. Replay do mesmo ticket testado em CI, não repetido manualmente. As flags dos projetos estão em 0; deploys históricos preservam seus ambientes, mas o grant foi revogado.

## Entrega deste incremento
Módulo puro query-login-envelope.mjs, sem endpoint, sem acesso ao cofre, sem I/O externo. X25519 efêmero por execução, HKDF-SHA256, AES-256-GCM e assinatura Ed25519 independente. O contexto autenticado vincula runId, tenant, operador, slot, versão da credencial e operação exclusiva ai_query_login. A janela é de 20s. O destinatário deve validar assinatura e contexto antes de chamar um adaptador de consumo durável, que deve revalidar revogação, versão, titularidade e autorização individual. O destinatário local não pode abrir duas vezes e não abre se o adaptador negar, falhar ou exceder o prazo. A limpeza de buffers é best effort; JS não garante eliminação de todas as cópias internas de strings/chaves. O módulo não aceita URL no payload, não executa Chromium, não envia senha real e não configura flags. Testes usam somente valores fictícios. Nenhuma chave de staging é apropriada para produção.

## Gates obrigatórios antes de ligar o runner
1. Provisionar worker dedicado de produção com OIDC/Trusted Sources restritos aos projetos de produção aprovados, sem bypass público; verificar identidade de ambas as partes, registrar chave pública efêmera associada a operação individual, fixar a chave pública Ed25519 do emissor; manter chave privada de assinatura no emissor e fora do worker.
2. Implementar armazenamento durável de autorização de uso único e vínculo ao fingerprint do pacote/destinatário. Transação de consumo deve revalidar grant vigente, tenant ativo, sessão/ator autorizado, versão atual da credencial, slot de consulta e parada de emergência; negar concorrência/replay sem fallback. Nenhum segredo em logs, respostas, IA ou storage.
3. Integrar cofre por callback server-side restrito, sem retornar senha ao navegador ou agente. Não usar a conta global para lançamento; escrita exige conta do responsável e autorização própria.
4. Homologar sandbox isolado e descartável, sem acesso à rede por padrão; permitir apenas origem HTTPS GoJus aprovada depois de confirmar dependências reais e bloquear redirects/origens não aprovadas, DNS/IP privados, recursos de terceiros e endpoints de escrita. Não presumir que controle do navegador sozinho é egress de rede.
5. Implementar parada de emergência durável, com registro de VM, revogação e encerramento imediato + prazo absoluto; testar stop com flag desligada, falha do worker e corrida de execução. Proibir screenshots, traces, stdout com dados de cliente; destruir sessão no finally.
6. Homologar com valores fictícios em staging antes de qualquer credencial verdadeira. Primeiro login real só com autorização explícita, conta de consulta preferencialmente somente leitura no GoJus e proteção de logs. Se MFA/CAPTCHA, exigir intervenção humana, não contornar.
7. Consulta por CPF e lançamento são etapas distintas, fora deste incremento.

## Critério de aprovação
CI existente deve passar. Não há migration, novo serviço, novo endpoint, acesso externo ou VM. A interface de consumo do módulo é um contrato, não um controle durável já implementado. Não habilitar login em produção.
