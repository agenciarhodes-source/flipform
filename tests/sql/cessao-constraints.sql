-- The exact draft DDL must have been applied before this test.
-- All rows are synthetic; DO blocks catch only the expected constraint violation.
DO $$
BEGIN
  IF (SELECT count(*) FROM tenants) <> 2 OR (SELECT count(*) FROM pipelines) <> 3
    OR (SELECT count(*) FROM tenant_users) <> 2
    OR (SELECT count(*) FROM tenant_whatsapp_connections) <> 3
    OR (SELECT count(*) FROM universal_connections) <> 2 THEN
    RAISE EXCEPTION 'Predecessor rows changed';
  END IF;
  IF EXISTS (SELECT 1 FROM operation_access_configs) OR EXISTS (SELECT 1 FROM reserved_operations)
    OR EXISTS (SELECT 1 FROM operation_member_restrictions) OR EXISTS (SELECT 1 FROM operation_member_grants)
    OR EXISTS (SELECT 1 FROM cessao_binding_drafts) THEN
    RAISE EXCEPTION 'DDL must not create operational bindings';
  END IF;
END $$;

BEGIN;
INSERT INTO cessao_binding_drafts(tenant_id,connection_id,membership_id,whatsapp_connection_id,updated_by,updated_at)
VALUES ('fixture-a','connection-a','member-a','credit-wa-a','fixture-actor',now());
DO $$
BEGIN
  IF (SELECT revision FROM cessao_binding_drafts WHERE tenant_id='fixture-a') <> 1
    OR EXISTS (SELECT 1 FROM operation_access_configs) OR EXISTS (SELECT 1 FROM reserved_operations)
    OR EXISTS (SELECT 1 FROM operation_member_restrictions) OR EXISTS (SELECT 1 FROM operation_member_grants)
    OR EXISTS (SELECT 1 FROM universal_connections WHERE enabled) THEN
    RAISE EXCEPTION 'Draft is not inert';
  END IF;
  BEGIN
    UPDATE cessao_binding_drafts SET connection_id='connection-b' WHERE tenant_id='fixture-a';
    RAISE EXCEPTION 'Cross-tenant connection accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    UPDATE cessao_binding_drafts SET membership_id='member-b' WHERE tenant_id='fixture-a';
    RAISE EXCEPTION 'Cross-tenant membership accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    UPDATE cessao_binding_drafts SET whatsapp_connection_id='credit-wa-b' WHERE tenant_id='fixture-a';
    RAISE EXCEPTION 'Cross-tenant WhatsApp accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    DELETE FROM tenant_users WHERE id='member-a';
    RAISE EXCEPTION 'Referenced membership deletion accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    DELETE FROM tenant_whatsapp_connections WHERE id='credit-wa-a';
    RAISE EXCEPTION 'Referenced number deletion accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    DELETE FROM universal_connections WHERE id='connection-a';
    RAISE EXCEPTION 'Referenced connection deletion accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;

INSERT INTO operation_access_configs(tenant_id,updated_at) VALUES ('fixture-a',now()),('fixture-b',now());
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM operation_access_configs WHERE enabled) THEN
    RAISE EXCEPTION 'Operation enabled by default';
  END IF;
  BEGIN
    INSERT INTO reserved_operations(tenant_id,pipeline_id,whatsapp_connection_id)
    VALUES ('fixture-a','credit-b','credit-wa-a');
    RAISE EXCEPTION 'Cross-tenant pipeline accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO reserved_operations(tenant_id,pipeline_id,whatsapp_connection_id)
    VALUES ('fixture-a','credit-a','credit-wa-b');
    RAISE EXCEPTION 'Cross-tenant reserved number accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO operation_member_restrictions(tenant_id,membership_id) VALUES ('fixture-a','member-b');
    RAISE EXCEPTION 'Cross-tenant restriction accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;

INSERT INTO reserved_operations(tenant_id,pipeline_id,whatsapp_connection_id)
VALUES ('fixture-a','credit-a','credit-wa-a'),('fixture-b','credit-b','credit-wa-b');
INSERT INTO operation_member_restrictions(tenant_id,membership_id) VALUES ('fixture-a','member-a');
INSERT INTO operation_member_grants(tenant_id,membership_id,pipeline_id) VALUES ('fixture-a','member-a','credit-a');
DO $$
BEGIN
  BEGIN
    INSERT INTO reserved_operations(tenant_id,pipeline_id,whatsapp_connection_id)
    VALUES ('fixture-a','sales-a','credit-wa-a');
    RAISE EXCEPTION 'Number reserved twice';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO operation_member_grants(tenant_id,membership_id,pipeline_id)
    VALUES ('fixture-a','member-a','credit-b');
    RAISE EXCEPTION 'Cross-tenant grant accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    DELETE FROM reserved_operations WHERE tenant_id='fixture-a' AND pipeline_id='credit-a';
    RAISE EXCEPTION 'Reservation removed while grant exists';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
UPDATE operation_member_grants SET revoked_at=now() WHERE tenant_id='fixture-a' AND membership_id='member-a';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM operation_member_grants WHERE tenant_id='fixture-a' AND revoked_at IS NULL)
    OR NOT EXISTS (SELECT 1 FROM operation_member_restrictions WHERE tenant_id='fixture-a' AND membership_id='member-a') THEN
    RAISE EXCEPTION 'Revocation did not preserve restriction marker';
  END IF;
END $$;
ROLLBACK;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM operation_access_configs) OR EXISTS (SELECT 1 FROM cessao_binding_drafts)
    OR EXISTS (SELECT 1 FROM operation_member_restrictions) OR EXISTS (SELECT 1 FROM operation_member_grants)
    OR EXISTS (SELECT 1 FROM reserved_operations) THEN
    RAISE EXCEPTION 'Synthetic transaction did not roll back';
  END IF;
END $$;
SELECT 'CESSAO_DDL_REHEARSAL_OK' AS result;
