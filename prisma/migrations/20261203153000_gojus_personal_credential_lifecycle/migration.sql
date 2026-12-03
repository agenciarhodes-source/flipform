-- Additive, provider-scoped lifecycle guard. No lead or membership changes.
-- Review and rehearse on an isolated database before any production application.
CREATE FUNCTION public.revoke_gojus_personal_credential_on_membership_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  account_scope text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.id, OLD.tenant_id, OLD.user_id, OLD.role, OLD.status)
       IS NOT DISTINCT FROM
       (NEW.id, NEW.tenant_id, NEW.user_id, NEW.role, NEW.status) THEN
      RETURN NEW;
    END IF;
  END IF;
  -- Mirrors personalAccountScope: only identifiers accepted by that function.
  IF OLD.id ~ '^[A-Za-z0-9_-]{1,128}$'
     AND OLD.tenant_id ~ '^[A-Za-z0-9_-]{1,128}$'
     AND OLD.user_id ~ '^[A-Za-z0-9_-]{1,128}$' THEN
    account_scope := 'browser_login:member:' || encode(sha256(convert_to(
      '["gojus-account:v1","' || OLD.tenant_id || '","' || OLD.id || '","' || OLD.user_id || '"]',
      'UTF8')), 'hex');
    WITH revoked AS (
      UPDATE public.universal_connections
      SET enabled=false, revoked_at=clock_timestamp(), updated_at=clock_timestamp()
      WHERE tenant_id=OLD.tenant_id AND provider_id='gojus_browser'
        AND auth_method=account_scope AND revoked_at IS NULL
      RETURNING tenant_id, id
    ), removed AS (
      DELETE FROM public.universal_connection_credentials k
      USING revoked r WHERE k.tenant_id=r.tenant_id AND k.connection_id=r.id
      RETURNING k.connection_id
    )
    INSERT INTO public.universal_connection_audits
      (id, tenant_id, connection_id, actor_user_id, action, created_at)
    SELECT gen_random_uuid()::text, tenant_id, id,
      'system:gojus-membership-lifecycle', 'gojus.personal_credential.membership_revoked', clock_timestamp()
    FROM revoked;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER gojus_personal_credential_membership_guard
AFTER UPDATE OF id, tenant_id, user_id, role, status OR DELETE ON public.tenant_users
FOR EACH ROW EXECUTE FUNCTION public.revoke_gojus_personal_credential_on_membership_change();
