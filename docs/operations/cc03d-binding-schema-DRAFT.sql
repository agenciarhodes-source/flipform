-- Rehearsal only. Compare with offline Prisma diff. Not a deployed migration.
BEGIN;
CREATE TABLE "cessao_binding_drafts" (
  "tenant_id" TEXT PRIMARY KEY,
  "connection_id" TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "whatsapp_connection_id" TEXT NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "updated_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  FOREIGN KEY ("tenant_id","connection_id") REFERENCES "universal_connections"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("tenant_id","membership_id") REFERENCES "tenant_users"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("tenant_id","whatsapp_connection_id") REFERENCES "tenant_whatsapp_connections"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE
);
COMMIT;
