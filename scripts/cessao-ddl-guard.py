"""Strict allowlist for Prisma-generated Cessao SQL, before disposable execution."""
import re
import sys
from pathlib import Path

TABLES = {
    "operation_access_configs", "reserved_operations", "operation_member_restrictions",
    "operation_member_grants", "cessao_binding_drafts", "cessao_sheet_sync",
    "cessao_case_snapshots", "cessao_case_leads",
}
LEGACY = {"tenants", "tenant_users", "pipelines", "tenant_whatsapp_connections", "universal_connections", "leads"}
OLD_INDEXES = {
    "tenant_users_tenant_id_id_key", "pipelines_tenant_id_id_key",
    "tenant_whatsapp_connections_tenant_id_id_key", "leads_tenant_id_id_key",
}
IDENT = r'"([a-z][a-z0-9_]*)"'

def verify(sql: str, mode: str):
    sql = re.sub(r"(?m)^\s*--[^\n]*$", "", sql)
    statements = [s.strip() for s in sql.split(";") if s.strip()]
    tables, indexes = [], []
    for stmt in statements:
        if mode == "forward":
            m = re.fullmatch(r"CREATE TABLE " + IDENT + r"\s*\([\s\S]+\)", stmt)
            if m and m[1] in TABLES:
                tables.append(m[1])
                continue
            m = re.fullmatch(r"CREATE (?:UNIQUE )?INDEX " + IDENT + r" ON " + IDENT + r"\s*\([\s\S]+\)", stmt)
            if m and (m[2] in TABLES or (m[1] in OLD_INDEXES and m[2] in LEGACY)):
                indexes.append(m[1])
                continue
            m = re.fullmatch(r"ALTER TABLE " + IDENT + r" ADD CONSTRAINT " + IDENT +
                             r" FOREIGN KEY\s*\([\s\S]+?\) REFERENCES " + IDENT +
                             r"\s*\([\s\S]+?\) ON DELETE RESTRICT ON UPDATE CASCADE", stmt)
            if m and m[1] in TABLES and m[3] in TABLES | LEGACY:
                continue
        elif mode == "reverse":
            m = re.fullmatch(r"DROP TABLE " + IDENT, stmt)
            if m and m[1] in TABLES:
                tables.append(m[1])
                continue
            m = re.fullmatch(r"DROP INDEX " + IDENT, stmt)
            if m and (m[1] in OLD_INDEXES or any(m[1].startswith(t+"_") for t in TABLES)):
                indexes.append(m[1])
                continue
            m = re.fullmatch(r"ALTER TABLE " + IDENT + r" DROP CONSTRAINT " + IDENT, stmt)
            if m and m[1] in TABLES:
                continue
        raise ValueError("Unexpected DDL in Cessao " + mode + " diff")
    if set(tables) != TABLES or len(tables) != len(TABLES) or not OLD_INDEXES.issubset(indexes):
        raise ValueError("Incomplete or duplicated Cessao DDL")
    print(f"Cessao {mode}: {len(tables)} tables; {len(indexes)} indexes; allowlist passed")

if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in {"forward", "reverse"}:
        raise SystemExit("Usage: cessao-ddl-guard.py forward|reverse SQL_PATH")
    verify(Path(sys.argv[2]).read_text(encoding="utf-8"), sys.argv[1])
