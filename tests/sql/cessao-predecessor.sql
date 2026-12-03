-- Minimal synthetic predecessor, not a production schema or copy.
CREATE TABLE tenants (id TEXT PRIMARY KEY);
CREATE TABLE tenant_users (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id)
);
CREATE TABLE pipelines (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id)
);
CREATE TABLE tenant_whatsapp_connections (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id)
);
CREATE TABLE universal_connections (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id),
  enabled BOOLEAN NOT NULL DEFAULT false,
  UNIQUE (tenant_id,id)
);
INSERT INTO tenants VALUES ('fixture-a'),('fixture-b');
INSERT INTO tenant_users VALUES ('member-a','fixture-a'),('member-b','fixture-b');
INSERT INTO pipelines VALUES ('sales-a','fixture-a'),('credit-a','fixture-a'),('credit-b','fixture-b');
INSERT INTO tenant_whatsapp_connections VALUES ('sales-wa-a','fixture-a'),('credit-wa-a','fixture-a'),('credit-wa-b','fixture-b');
INSERT INTO universal_connections(id,tenant_id) VALUES ('connection-a','fixture-a'),('connection-b','fixture-b');
