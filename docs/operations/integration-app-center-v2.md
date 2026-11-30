# Integrações e API — Central de aplicativos v2
- /integrations é o catálogo, e /integrations?app=<id> é a página exclusiva. Cartões em preparação abrem a visão individual sem ativar conectores.
- Visibilidade segue catálogo global, plano e RBAC existentes. Inbox continua limitado a números e modelos. GoJus mantém perfil Desenvolvedor e grant gojus_robot, bem como flags de ambiente; Asaas permanece piloto sandbox; API segue gates existentes.
- Ícones locais por padrão e PNG global personalizado com prioridade; GoJus usa logo local. Sem solicitações externas de ícones. A gestão global existente permanece no Admin.
- Meta e Google usam PATCH por escopo, com allowlist e preservação de segredos omitidos. PUT legado permanece intacto. Eventos e logs filtrados por provedor na interface.
- OAuth Meta/Instagram volta à visão correspondente. Links de âncora antigos do catálogo são redirecionados.
- Nenhuma migração, grant, mudança de flag, login GoJus ou alteração de dados. Validar CI, navegação, retorno OAuth, autorização por plano/perfil, isolamento visual e preservação dos dados em staging antes do merge manual.
