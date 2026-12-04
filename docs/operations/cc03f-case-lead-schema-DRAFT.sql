-- DRAFT only; no execution authorized.
BEGIN;
CREATE UNIQUE INDEX "leads_tenant_id_id_key" ON "leads"("tenant_id","id");
CREATE TABLE "cessao_case_leads" (
  "tenant_id" TEXT NOT NULL,
  "connection_id" TEXT NOT NULL,
  "external_sheet_id" TEXT NOT NULL,
  "external_case_id" TEXT NOT NULL,
  "lead_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("tenant_id","connection_id","external_sheet_id","external_case_id"),
  UNIQUE ("tenant_id","lead_id"),
  FOREIGN KEY ("tenant_id","connection_id","external_sheet_id","external_case_id") REFERENCES "cessao_case_snapshots"("tenant_id","connection_id","external_sheet_id","external_case_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("tenant_id","lead_id") REFERENCES "leads"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE
);
COMMIT;
