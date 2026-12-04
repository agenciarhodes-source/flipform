-- This guard is executed inside the same local transaction as reverse.sql.
DO $$
DECLARE t text;
DECLARE n bigint;
BEGIN
  IF current_database() <> 'flipform_cessao_full' OR inet_server_addr() <> '127.0.0.1'::inet THEN
    RAISE EXCEPTION 'Disposable rollback target required';
  END IF;
  FOREACH t IN ARRAY ARRAY['operation_access_configs','reserved_operations',
    'operation_member_restrictions','operation_member_grants','cessao_binding_drafts',
    'cessao_sheet_sync','cessao_case_snapshots','cessao_case_leads'] LOOP
    EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE', t);
    EXECUTE format('SELECT count(*) FROM public.%I',t) INTO n;
    IF n <> 0 THEN RAISE EXCEPTION 'Nonempty Cessao table; reversal forbidden: %',t; END IF;
  END LOOP;
END $$;
