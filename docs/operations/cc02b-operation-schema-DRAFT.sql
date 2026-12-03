-- CC-02B DRAFT, not a Prisma migration. Review and compare with offline Prisma diff.
-- Never execute against production from this PR. Existing tables remain intact.
BEGIN;
CREATE UNIQUE INDEX "tenant_users_tenant_id_id_key" ON "tenant_users"("tenant_id","id");
CREATE UNIQUE INDEX "pipelines_tenant_id_id_key" ON "pipelines"("tenant_id","id");
CREATE UNIQUE INDEX "tenant_whatsapp_connections_tenant_id_id_key" ON "tenant_whatsapp_connections"("tenant_id","id");
CREATE TABLE "operation_access_configs" (
  "tenant_id" TEXT PRIMARY KEY,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE "reserved_operations" (
  "tenant_id" TEXT NOT NULL,
  "pipeline_id" TEXT NOT NULL,
  "whatsapp_connection_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("tenant_id","pipeline_id"),
  UNIQUE ("tenant_id","whatsapp_connection_id"),
  FOREIGN KEY ("tenant_id") REFERENCES "operation_access_configs"("tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("tenant_id","pipeline_id") REFERENCES "pipelines"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("tenant_id","whatsapp_connection_id") REFERENCES "tenant_whatsapp_connections"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE "operation_member_restrictions" (
  "tenant_id" TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("tenant_id","membership_id"),
  FOREIGN KEY ("tenant_id") REFERENCES "operation_access_configs"("tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("tenant_id","membership_id") REFERENCES "tenant_users"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE "operation_member_grants" (
  "tenant_id" TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "pipeline_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMP(3),
  PRIMARY KEY ("tenant_id","membership_id","pipeline_id"),
  FOREIGN KEY ("tenant_id","membership_id") REFERENCES "operation_member_restrictions"("tenant_id","membership_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("tenant_id","pipeline_id") REFERENCES "reserved_operations"("tenant_id","pipeline_id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "operation_member_grants_tenant_id_pipeline_id_idx" ON "operation_member_grants"("tenant_id","pipeline_id");
COMMIT;
