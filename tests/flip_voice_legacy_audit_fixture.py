"""Historical fixture for PR00/PR01-only security audit regressions.

PR00 auditor intentionally recognizes 92 baseline + 10 PR01 models. These
regression tests MUST use the historical candidate, not the evolving application
schema. Real Flip Voice schema and migration are independently verified by
tests/test_flip_voice_schema_static.py and require separate release approval.

This projection is deliberately strict: any unexpected schema expansion,
missing approved model, altered map or inverse relation fails, rather than
silently hiding a newly added table from the legacy auditors.
"""
import re

VOICE_MODELS = {
    "FlipVoiceSettings": "flip_voice_settings",
    "FlipVoiceProfile": "flip_voice_profiles",
    "FlipVoiceConsent": "flip_voice_consents",
    "FlipVoiceBudget": "flip_voice_budgets",
    "FlipVoiceCall": "flip_voice_calls",
    "FlipVoiceEvent": "flip_voice_events",
    "FlipVoiceLine": "flip_voice_lines",
    "FlipVoiceContactPermission": "flip_voice_contact_permissions",
}
TENANT_INVERSE = {
    "flipVoiceSettings FlipVoiceSettings?",
    "flipVoiceProfiles FlipVoiceProfile[]",
    "flipVoiceConsents FlipVoiceConsent[]",
    "flipVoiceBudgets FlipVoiceBudget[]",
    "flipVoiceCalls FlipVoiceCall[]",
    "flipVoiceEvents FlipVoiceEvent[]",
    "flipVoiceLines FlipVoiceLine[]",
    "flipVoiceContactPermissions FlipVoiceContactPermission[]",
}
AGENT_INVERSE = {"flipVoiceProfiles FlipVoiceProfile[]"}
DEVELOPER_MODELS = {"DeveloperTenantGrant": "developer_tenant_grants"}
DEVELOPER_INVERSE = {
    "Tenant": {"developerGrants DeveloperTenantGrant[]"},
    "User": {
        'developerGrants DeveloperTenantGrant[] @relation("DeveloperGrantUser")',
        'developerGrantsIssued DeveloperTenantGrant[] @relation("DeveloperGrantIssuer")',
    },
}
POST_VOICE_MODELS = {"LeadPersonalDocument": "lead_personal_documents"}
UNIVERSAL_MODELS = {"UniversalConnection": "universal_connections", "UniversalConnectionCredential": "universal_connection_credentials", "UniversalConnectionAudit": "universal_connection_audits"}
SYNC_MODELS = {"UniversalSyncRun": "universal_sync_runs", "UniversalDataRecord": "universal_data_records"}
ADS_MODELS = {"FlipAdsCampaignDraft": "flip_ads_campaign_drafts", "FlipAdsDraftAudit": "flip_ads_draft_audits"}
CATALOG_MODELS = {"PlatformCatalogApp": "platform_catalog_apps", "PlatformCatalogAudit": "platform_catalog_audits"}
# Exact approved operations schema from the additive reserved-operation release.
# Compare full normalized blocks, not just counts or table names.
OPERATION_MODELS = {
    "OperationAccessConfig": """model OperationAccessConfig {
  tenantId String @id @map("tenant_id")
  enabled Boolean @default(false)
  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")
  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Restrict)
  operations ReservedOperation[]
  restrictions OperationMemberRestriction[]

  @@map("operation_access_configs")
}""",
    "ReservedOperation": """model ReservedOperation {
  tenantId String @map("tenant_id")
  pipelineId String @map("pipeline_id")
  whatsappConnectionId String @map("whatsapp_connection_id")
  createdAt DateTime @default(now()) @map("created_at")
  config OperationAccessConfig @relation(fields: [tenantId], references: [tenantId], onDelete: Restrict)
  pipeline Pipeline @relation(fields: [tenantId, pipelineId], references: [tenantId, id], onDelete: Restrict)
  whatsapp TenantWhatsAppConnection @relation(fields: [tenantId, whatsappConnectionId], references: [tenantId, id], onDelete: Restrict)
  grants OperationMemberGrant[]

  @@id([tenantId, pipelineId])
  @@unique([tenantId, whatsappConnectionId])
  @@map("reserved_operations")
}""",
    "OperationMemberRestriction": """model OperationMemberRestriction {
  tenantId String @map("tenant_id")
  membershipId String @map("membership_id")
  createdAt DateTime @default(now()) @map("created_at")
  config OperationAccessConfig @relation(fields: [tenantId], references: [tenantId], onDelete: Restrict)
  membership TenantUser @relation(fields: [tenantId, membershipId], references: [tenantId, id], onDelete: Restrict)
  grants OperationMemberGrant[]

  @@id([tenantId, membershipId])
  @@map("operation_member_restrictions")
}""",
    "OperationMemberGrant": """model OperationMemberGrant {
  tenantId String @map("tenant_id")
  membershipId String @map("membership_id")
  pipelineId String @map("pipeline_id")
  createdAt DateTime @default(now()) @map("created_at")
  revokedAt DateTime? @map("revoked_at")
  restriction OperationMemberRestriction @relation(fields: [tenantId, membershipId], references: [tenantId, membershipId], onDelete: Restrict)
  operation ReservedOperation @relation(fields: [tenantId, pipelineId], references: [tenantId, pipelineId], onDelete: Restrict)

  @@id([tenantId, membershipId, pipelineId])
  @@index([tenantId, pipelineId])
  @@map("operation_member_grants")
}""",
}
# CC-03D: explicitly reviewed draft shape for historical test projection only.
# This does not authorize the DDL or change the 102-model audit baseline.
OPERATION_MODELS["CessaoBindingDraft"] = """model CessaoBindingDraft {
  tenantId String @id @map("tenant_id")
  connectionId String @map("connection_id")
  membershipId String @map("membership_id")
  whatsappConnectionId String @map("whatsapp_connection_id")
  revision Int @default(1)
  updatedBy String @map("updated_by")
  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")
  connection UniversalConnection @relation(fields: [tenantId, connectionId], references: [tenantId, id], onDelete: Restrict)
  membership TenantUser @relation(fields: [tenantId, membershipId], references: [tenantId, id], onDelete: Restrict)
  whatsapp TenantWhatsAppConnection @relation(fields: [tenantId, whatsappConnectionId], references: [tenantId, id], onDelete: Restrict)

  @@map("cessao_binding_drafts")
}"""
OPERATION_MODELS["CessaoSheetSync"] = """model CessaoSheetSync {
  tenantId String @map("tenant_id")
  connectionId String @map("connection_id")
  externalSheetId String @map("external_sheet_id")
  checkpoint String?
  generation Int @default(0)
  updatedAt DateTime @updatedAt @map("updated_at")
  connection UniversalConnection @relation(fields: [tenantId, connectionId], references: [tenantId, id], onDelete: Restrict)
  cases CessaoCaseSnapshot[]

  @@id([tenantId, connectionId, externalSheetId])
  @@map("cessao_sheet_sync")
}"""
OPERATION_MODELS["CessaoCaseSnapshot"] = """model CessaoCaseSnapshot {
  tenantId String @map("tenant_id")
  connectionId String @map("connection_id")
  externalSheetId String @map("external_sheet_id")
  externalCaseId String @map("external_case_id")
  revision BigInt
  sourceUpdatedAt String @map("source_updated_at")
  snapshot Json
  updatedAt DateTime @updatedAt @map("updated_at")
  sheet CessaoSheetSync @relation(fields: [tenantId, connectionId, externalSheetId], references: [tenantId, connectionId, externalSheetId], onDelete: Restrict)

  leadLink CessaoCaseLead?

  @@id([tenantId, connectionId, externalSheetId, externalCaseId])
  @@map("cessao_case_snapshots")
}"""
OPERATION_MODELS["CessaoCaseLead"] = """model CessaoCaseLead {
  tenantId String @map("tenant_id")
  connectionId String @map("connection_id")
  externalSheetId String @map("external_sheet_id")
  externalCaseId String @map("external_case_id")
  leadId String @map("lead_id")
  createdAt DateTime @default(now()) @map("created_at")
  caseSnapshot CessaoCaseSnapshot @relation(fields: [tenantId, connectionId, externalSheetId, externalCaseId], references: [tenantId, connectionId, externalSheetId, externalCaseId], onDelete: Restrict)
  lead Lead @relation(fields: [tenantId, leadId], references: [tenantId, id], onDelete: Restrict)

  @@id([tenantId, connectionId, externalSheetId, externalCaseId])
  @@unique([tenantId, leadId])
  @@map("cessao_case_leads")
}"""
OPERATION_ADDITIONS = {
    "Lead": {"cessaoCaseLead CessaoCaseLead?", "@@unique([tenantId, id])"},
    "Tenant": {"operationAccessConfig OperationAccessConfig?"},
    "TenantUser": {"operationRestriction OperationMemberRestriction?", "@@unique([tenantId, id])", "cessaoBindingDrafts CessaoBindingDraft[]"},
    "Pipeline": {"reservedOperation ReservedOperation?", "@@unique([tenantId, id])"},
    "TenantWhatsAppConnection": {"reservedOperation ReservedOperation?", "@@unique([tenantId, id])", "cessaoBindingDrafts CessaoBindingDraft[]"},
    "UniversalConnection": {"cessaoBindingDrafts CessaoBindingDraft[]", "cessaoSheetSync CessaoSheetSync[]"},
}
CURRENT_MODEL_COUNT = len(OPERATION_MODELS) + 111 + len(UNIVERSAL_MODELS) + len(POST_VOICE_MODELS) + len(SYNC_MODELS) + len(ADS_MODELS) + len(CATALOG_MODELS)
PROFILE_INVERSE = {"lines FlipVoiceLine[]"}
CALL_INVERSE = {"line FlipVoiceLine?", "contactPermission FlipVoiceContactPermission?"}


def historical_pr01_candidate(current_schema: str) -> str:
    """Return only the approved historical 102-model candidate for PR01 tests."""
    model_names = re.findall(r"(?m)^model\s+(\w+)\s*\{", current_schema)
    if len(model_names) != CURRENT_MODEL_COUNT or len(set(model_names)) != CURRENT_MODEL_COUNT:
        raise ValueError(f"Expected {CURRENT_MODEL_COUNT} explicitly approved models")
    projected = current_schema
    # Isolate only explicitly listed operation/draft models and exact inverse/unique lines.
    for model, approved in OPERATION_MODELS.items():
        pattern = rf"(?ms)^model\s+{model}\s*\{{(.*?)^\}}\n?"
        match = re.search(pattern, projected)
        if not match or " ".join(match.group(0).split()) != " ".join(approved.split()):
            raise ValueError(f"Missing or altered operation model: {model}")
        projected, count = re.subn(pattern, "", projected, count=1)
        if count != 1:
            raise ValueError(f"Could not isolate operation model: {model}")
    for model, fields in OPERATION_ADDITIONS.items():
        pattern = rf"(?ms)(^model\s+{model}\s*\{{)(.*?)(^\}})"
        match = re.search(pattern, projected)
        if not match:
            raise ValueError(f"Missing operation relation owner: {model}")
        body = match.group(2)
        for field in sorted(fields):
            exact = rf"(?m)^[ \t]+{re.escape(field)}[ \t]*\n"
            if len(re.findall(exact, body)) != 1:
                raise ValueError(f"Missing or duplicate operation addition: {model}.{field}")
            body = re.sub(exact, "", body, count=1)
        projected = projected[:match.start(2)] + body + projected[match.end(2):]
    # Only the explicitly approved PR-C relation chain may be projected out.
    sync_relations = {
        "UniversalConnection": {"syncRuns UniversalSyncRun[]"},
        "UniversalSyncRun": {
            'connection UniversalConnection @relation(fields: [tenantId, connectionId], references: [tenantId, id], onDelete: Restrict, map: "uc_sync_connection_fk")',
            "records UniversalDataRecord[]",
        },
        "UniversalDataRecord": {
            'run UniversalSyncRun @relation(fields: [tenantId, connectionId, runId], references: [tenantId, connectionId, id], onDelete: Restrict, map: "uc_data_run_fk")',
        },
    }
    for model, required in sync_relations.items():
        block = re.search(rf"(?ms)^model\s+{model}\s*\{{(.*?)^\}}", projected)
        if not block:
            raise ValueError(f"Missing PR-C model: {model}")
        lines = [" ".join(line.split()) for line in block.group(1).splitlines()]
        if any(lines.count(field) != 1 for field in required):
            raise ValueError(f"Missing or altered PR-C relation: {model}")
    # PR-E: verify the exact additive relation chain before projecting it out.
    ads_relations = {
        "Tenant": {"flipAdsDrafts FlipAdsCampaignDraft[]"},
        "FlipAdsCampaignDraft": {
            'tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Restrict, map: "fad_tenant_fk")',
            "audits FlipAdsDraftAudit[]",
        },
        "FlipAdsDraftAudit": {
            'draft FlipAdsCampaignDraft @relation(fields: [tenantId, draftId], references: [tenantId, id], onDelete: Restrict, map: "fad_audit_draft_fk")',
        },
    }
    for model, required in ads_relations.items():
        block = re.search(rf"(?ms)^model\s+{model}\s*\{{(.*?)^\}}", projected)
        if not block:
            raise ValueError(f"Missing PR-E model: {model}")
        lines = [" ".join(line.split()) for line in block.group(1).splitlines()]
        if any(lines.count(field) != 1 for field in required):
            raise ValueError(f"Missing or altered PR-E relation: {model}")
    # Global catalog has no relation to a tenant, credential or operational connection.
    catalog_relations = {
        "PlatformCatalogApp": "audits PlatformCatalogAudit[]",
        "PlatformCatalogAudit": 'app PlatformCatalogApp @relation(fields: [appId], references: [id], onDelete: Restrict, map: "pc_audit_app_fk")',
    }
    for model, required in catalog_relations.items():
        block = re.search(rf"(?ms)^model\s+{model}\s*\{{(.*?)^\}}", projected)
        if not block:
            raise ValueError(f"Missing global catalog model: {model}")
        relations = [" ".join(line.split()) for line in block.group(1).splitlines()
                     if "@relation" in line or "PlatformCatalogAudit[]" in line]
        if relations != [required]:
            raise ValueError(f"Unexpected catalog relation: {model}")
    for model, table in {**POST_VOICE_MODELS, **UNIVERSAL_MODELS, **SYNC_MODELS, **ADS_MODELS, **CATALOG_MODELS}.items():
        pattern = rf"(?ms)^model\s+{re.escape(model)}\s*\{{(.*?)^\}}\n?"
        match = re.search(pattern, projected)
        if not match or match.group(1).count(f'@@map("{table}")') != 1:
            raise ValueError(f"Missing or unapproved later model mapping: {model}")
        if model in POST_VOICE_MODELS and "@relation" in match.group(1):
            raise ValueError(f"Unexpected relation: {model}")
        projected, count = re.subn(pattern, "", projected, count=1)
        if count != 1:
            raise ValueError(f"Could not isolate exactly one {model}")
    projected, count = re.subn(r"(?m)^\s+flipAdsDrafts\s+FlipAdsCampaignDraft\[\]\s*\n", "", projected)
    if count != 1:
        raise ValueError("Missing or duplicate FlipAdsCampaignDraft inverse")
    projected, count = re.subn(r"(?m)^\s+universalConnections UniversalConnection\[\]\s*\n", "", projected)
    if count != 1:
        raise ValueError("Missing or duplicate UniversalConnection inverse")
    for model, table in VOICE_MODELS.items():
        pattern = rf"(?ms)^model\s+{re.escape(model)}\s*\{{(.*?)^\}}\n?"
        match = re.search(pattern, projected)
        if not match or match.group(1).count(f'@@map("{table}")') != 1:
            raise ValueError(f"Missing or unapproved Flip Voice model mapping: {model}")
        projected, count = re.subn(pattern, "", projected, count=1)
        if count != 1:
            raise ValueError(f"Could not isolate exactly one {model}")

    # New developer grant is independently reviewed with its own additive migration.
    for model, table in DEVELOPER_MODELS.items():
        pattern = rf"(?ms)^model\s+{re.escape(model)}\s*\{{(.*?)^\}}\n?"
        match = re.search(pattern, projected)
        if not match or match.group(1).count(f'@@map("{table}")') != 1:
            raise ValueError(f"Missing or unapproved developer model mapping: {model}")
        projected, count = re.subn(pattern, "", projected, count=1)
        if count != 1:
            raise ValueError(f"Could not isolate exactly one {model}")
    for model, fields in DEVELOPER_INVERSE.items():
        pattern = rf"(?ms)(^model\s+{model}\s*\{{)(.*?)(^\}})"
        match = re.search(pattern, projected)
        if not match:
            raise ValueError(f"Missing model for developer inverse: {model}")
        body = match.group(2)
        for field in fields:
            field_pattern = re.escape(field).replace(r"\ ", r"\s+")
            exact = rf"(?m)^\s+{field_pattern}\s*\n"
            if len(re.findall(exact, body)) != 1:
                raise ValueError(f"Missing/duplicate developer inverse: {model}.{field}")
            body = re.sub(exact, "", body, count=1)
        projected = projected[:match.start(2)] + body + projected[match.end(2):]

    # These fields create no columns: only the relations referencing the six
    # new models may be stripped from a historical 102-model test fixture.
    for model, lines in (("Tenant", TENANT_INVERSE), ("FlipAiAgent", AGENT_INVERSE)):
        pat = rf"(?ms)(^model\s+{model}\s*\{{)(.*?)(^\}})"
        match = re.search(pat, projected)
        if not match:
            raise ValueError(f"Missing existing Prisma model: {model}")
        body = match.group(2)
        for field in sorted(lines):
            exact = rf"(?m)^\s+{re.escape(field)}\s*\n"
            if len(re.findall(exact, body)) != 1:
                raise ValueError(f"Missing/duplicated Flip Voice inverse relation: {model}.{field}")
            body = re.sub(exact, "", body, count=1)
        projected = projected[:match.start(2)] + body + projected[match.end(2):]

    names = re.findall(r"(?m)^model\s+(\w+)\s*\{", projected)
    if len(names) != 102 or any(name in names for name in VOICE_MODELS):
        raise ValueError("Historical PR01 projection must contain exactly 102 models")
    return projected
