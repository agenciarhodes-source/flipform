-- DRAFT only. Compare offline with approved Prisma predecessor before rehearsal.
BEGIN;
CREATE TABLE "cessao_sheet_sync" (
  "tenant_id" TEXT NOT NULL,
  "connection_id" TEXT NOT NULL,
  "external_sheet_id" TEXT NOT NULL,
  "checkpoint" TEXT,
  "generation" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("tenant_id","connection_id","external_sheet_id"),
  FOREIGN KEY ("tenant_id","connection_id") REFERENCES "universal_connections"("tenant_id","id") ON DELETE RESTRICT ON UPDATE CASCADE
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
  PRIMARY KEY ("tenant_id","connection_id","external_sheet_id","external_case_id"),
  FOREIGN KEY ("tenant_id","connection_id","external_sheet_id") REFERENCES "cessao_sheet_sync"("tenant_id","connection_id","external_sheet_id") ON DELETE RESTRICT ON UPDATE CASCADE
);
COMMIT;
