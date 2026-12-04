-- Cessao de Credito: additive versioned migration candidate.
-- Review against the exact isolated staging catalog before execution.
-- Apply only in a separately authorized explicit transaction; never run migrate deploy in production.
-- No data backfill, operation activation, or external service call.

CREATE TABLE "operation_access_configs" (
  "tenant_id" TEXT NOT NULL,
  CONSTRAINT "operation_access_configs_pkey" PRIMARY KEY ("tenant_id"),
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "reserved_operations" (
  "tenant_id" TEXT NOT NULL,
  "pipeline_id" TEXT NOT NULL,
  "whatsapp_connection_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "reserved_operations_pkey" PRIMARY KEY ("tenant_id","pipeline_id")
);

CREATE TABLE "operation_member_restrictions" (
  "tenant_id" TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "operation_member_restrictions_pkey" PRIMARY KEY ("tenant_id","membership_id")
);

CREATE TABLE "operation_member_grants" (
  "tenant_id" TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "pipeline_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMP(3),
  CONSTRAINT "operation_member_grants_pkey" PRIMARY KEY ("tenant_id","membership_id","pipeline_id")
);

CREATE TABLE "cessao_binding_drafts" (
  "tenant_id" TEXT NOT NULL,
  CONSTRAINT "cessao_binding_drafts_pkey" PRIMARY KEY ("tenant_id"),
  "connection_id" TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "whatsapp_connection_id" TEXT NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "updated_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "cessao_sheet_sync" (
  "tenant_id" TEXT NOT NULL,
  "connection_id" TEXT NOT NULL,
  "external_sheet_id" TEXT NOT NULL,
  "checkpoint" TEXT,
  "generation" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "cessao_sheet_sync_pkey" PRIMARY KEY ("tenant_id","connection_id","external_sheet_id")
);

CREATE TABLE "cessao_case_snapshots" (
  "tenant_id" TEXT NOT NULL,
  "connection_id" TEXT NOT NULL,
  "external_sheet_id" TEXT NOT NULL,
  "external_case_id" TEXT NOT NULL,
  "revision" BIGINT NOT NULL,
  "source_updated_at" TEXT NOT NULL,
  "snapshot" JSONB NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "cessao_case_snapshots_pkey" PRIMARY KEY ("tenant_id","connection_id","external_sheet_id","external_case_id")
);

CREATE TABLE "cessao_case_leads" (
  "tenant_id" TEXT NOT NULL,
  "connection_id" TEXT NOT NULL,
  "external_sheet_id" TEXT NOT NULL,
  "external_case_id" TEXT NOT NULL,
  "lead_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cessao_case_leads_pkey" PRIMARY KEY ("tenant_id","connection_id","external_sheet_id","external_case_id")
);

CREATE UNIQUE INDEX "tenant_users_tenant_id_id_key" ON "tenant_users"("tenant_id","id");

CREATE UNIQUE INDEX "pipelines_tenant_id_id_key" ON "pipelines"("tenant_id","id");

CREATE UNIQUE INDEX "tenant_whatsapp_connections_tenant_id_id_key" ON "tenant_whatsapp_connections"("tenant_id","id");

CREATE UNIQUE INDEX "reserved_operations_tenant_id_whatsapp_connection_id_key" ON "reserved_operations"("tenant_id","whatsapp_connection_id");

CREATE INDEX "operation_member_grants_tenant_id_pipeline_id_idx" ON "operation_member_grants"("tenant_id","pipeline_id");

CREATE UNIQUE INDEX "leads_tenant_id_id_key" ON "leads"("tenant_id","id");

CREATE UNIQUE INDEX "cessao_case_leads_tenant_id_lead_id_key" ON "cessao_case_leads"("tenant_id","lead_id");

ALTER TABLE "operation_access_configs" ADD CONSTRAINT "operation_access_configs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reserved_operations" ADD CONSTRAINT "reserved_operations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "operation_access_configs"("tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reserved_operations" ADD CONSTRAINT "reserved_operations_tenant_id_pipeline_id_fkey" FOREIGN KEY ("tenant_id","pipeline_id") REFERENCES "pipelines"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reserved_operations" ADD CONSTRAINT "reserved_operations_tenant_id_whatsapp_connection_id_fkey" FOREIGN KEY ("tenant_id","whatsapp_connection_id") REFERENCES "tenant_whatsapp_connections"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "operation_member_restrictions" ADD CONSTRAINT "operation_member_restrictions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "operation_access_configs"("tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "operation_member_restrictions" ADD CONSTRAINT "operation_member_restrictions_tenant_id_membership_id_fkey" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "tenant_users"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "operation_member_grants" ADD CONSTRAINT "operation_member_grants_tenant_id_membership_id_fkey" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "operation_member_restrictions"("tenant_id","membership_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "operation_member_grants" ADD CONSTRAINT "operation_member_grants_tenant_id_pipeline_id_fkey" FOREIGN KEY ("tenant_id","pipeline_id") REFERENCES "reserved_operations"("tenant_id","pipeline_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cessao_binding_drafts" ADD CONSTRAINT "cessao_binding_drafts_tenant_id_connection_id_fkey" FOREIGN KEY ("tenant_id","connection_id") REFERENCES "universal_connections"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cessao_binding_drafts" ADD CONSTRAINT "cessao_binding_drafts_tenant_id_membership_id_fkey" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "tenant_users"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cessao_binding_drafts" ADD CONSTRAINT "cessao_binding_drafts_tenant_id_whatsapp_connection_id_fkey" FOREIGN KEY ("tenant_id","whatsapp_connection_id") REFERENCES "tenant_whatsapp_connections"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cessao_sheet_sync" ADD CONSTRAINT "cessao_sheet_sync_tenant_id_connection_id_fkey" FOREIGN KEY ("tenant_id","connection_id") REFERENCES "universal_connections"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cessao_case_snapshots" ADD CONSTRAINT "cessao_case_snapshots_tenant_id_connection_id_external_she_fkey" FOREIGN KEY ("tenant_id","connection_id","external_sheet_id") REFERENCES "cessao_sheet_sync"("tenant_id","connection_id","external_sheet_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cessao_case_leads" ADD CONSTRAINT "cessao_case_leads_tenant_id_connection_id_external_sheet_i_fkey" FOREIGN KEY ("tenant_id","connection_id","external_sheet_id","external_case_id") REFERENCES "cessao_case_snapshots"("tenant_id","connection_id","external_sheet_id","external_case_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cessao_case_leads" ADD CONSTRAINT "cessao_case_leads_tenant_id_lead_id_fkey" FOREIGN KEY ("tenant_id","lead_id") REFERENCES "leads"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;
