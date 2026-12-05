-- Run ONLY in an authorized isolated database after the candidate migration.
-- All fixture changes roll back. No real user or commercial rows are required.
BEGIN;
DO $test$
DECLARE
  a uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  r text; t text; priv text;
BEGIN
  IF (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname IN ('zion_admin_appointments','zion_admin_appointment_events') AND c.relrowsecurity AND pg_catalog.pg_get_userbyid(c.relowner)='postgres') <> 2 THEN
    RAISE EXCEPTION 'TEST_PRIVATE_TABLES';
  END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    FOREACH t IN ARRAY ARRAY['public.zion_admin_appointments','public.zion_admin_appointment_events'] LOOP
      FOREACH priv IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
        IF pg_catalog.has_table_privilege(r,t,priv) THEN RAISE EXCEPTION 'TEST_TABLE_ACL'; END IF;
      END LOOP;
    END LOOP;
    IF pg_catalog.has_function_privilege(r,'public.assert_zion_admin_agenda_actor_by_system(uuid)','EXECUTE') THEN RAISE EXCEPTION 'TEST_HELPER_ACL'; END IF;
  END LOOP;
  RAISE NOTICE 'PASS|PRIVATE_TABLES_AND_HELPER_ACL';
  INSERT INTO public.zion_admin_appointments(id,title,category,starts_at,ends_at,created_by_user_id,updated_by_user_id)
    VALUES(a,'fixture','internal_meeting','2026-12-06 12:00:00+00','2026-12-06 13:00:00+00',actor,actor);
  INSERT INTO public.zion_admin_appointment_events(appointment_id,revision,event_type,actor_user_id,after_state)
    VALUES(a,1,'created',actor,'{}');
  RAISE NOTICE 'PASS|BASE_FIXTURE';
  BEGIN
    UPDATE public.zion_admin_appointments SET ends_at=starts_at WHERE id=a;
    RAISE EXCEPTION 'TEST_INTERVAL_ACCEPTED';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS|INVALID_INTERVAL_DENIED'; END;
  BEGIN
    UPDATE public.zion_admin_appointments SET starts_at='-infinity' WHERE id=a;
    RAISE EXCEPTION 'TEST_INFINITY_ACCEPTED';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS|INFINITE_DATE_DENIED'; END;
  BEGIN
    UPDATE public.zion_admin_appointments SET all_day=true WHERE id=a;
    RAISE EXCEPTION 'TEST_ALL_DAY_ACCEPTED';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS|ALL_DAY_INVALID_BOUNDARY_DENIED'; END;
  UPDATE public.zion_admin_appointments SET all_day=true,starts_at='2026-12-06 03:00:00+00',ends_at='2026-12-07 03:00:00+00' WHERE id=a;
  RAISE NOTICE 'PASS|ALL_DAY_VALID_BOUNDARY';
  BEGIN
    UPDATE public.zion_admin_appointments SET title=' ' WHERE id=a;
    RAISE EXCEPTION 'TEST_EMPTY_TITLE_ACCEPTED';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS|EMPTY_TITLE_DENIED'; END;
  BEGIN
    UPDATE public.zion_admin_appointments SET category='unknown' WHERE id=a;
    RAISE EXCEPTION 'TEST_CATEGORY_ACCEPTED';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS|INVALID_CATEGORY_DENIED'; END;
  BEGIN
    UPDATE public.zion_admin_appointments SET status='unknown' WHERE id=a;
    RAISE EXCEPTION 'TEST_STATUS_ACCEPTED';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS|INVALID_STATUS_DENIED'; END;
  BEGIN
    UPDATE public.zion_admin_appointments SET revision=0 WHERE id=a;
    RAISE EXCEPTION 'TEST_REVISION_ACCEPTED';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS|INVALID_REVISION_DENIED'; END;
  BEGIN
    INSERT INTO public.zion_admin_appointment_events(appointment_id,revision,event_type,actor_user_id,after_state) VALUES(a,2,'edited',actor,'{}');
    RAISE EXCEPTION 'TEST_MISSING_BEFORE_ACCEPTED';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS|MISSING_HISTORY_BEFORE_DENIED'; END;
  BEGIN
    INSERT INTO public.zion_admin_appointment_events(appointment_id,revision,event_type,actor_user_id,after_state) VALUES(a,1,'created',actor,'{}');
    RAISE EXCEPTION 'TEST_DUPLICATE_REVISION_ACCEPTED';
  EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'PASS|DUPLICATE_EVENT_REVISION_DENIED'; END;
  BEGIN
    DELETE FROM public.zion_admin_appointments WHERE id=a;
    RAISE EXCEPTION 'TEST_HISTORY_DELETE_ACCEPTED';
  EXCEPTION WHEN foreign_key_violation THEN RAISE NOTICE 'PASS|HISTORY_REFERENCE_PRESERVED'; END;
  PERFORM set_config('request.jwt.claim.role','anon',true);
  PERFORM set_config('request.jwt.claims','{"role":"anon"}',true);
  BEGIN
    PERFORM public.assert_zion_admin_agenda_actor_by_system(actor);
    RAISE EXCEPTION 'TEST_ANON_ACTOR_ACCEPTED';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS|NON_SERVICE_CLAIM_DENIED'; END;
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  IF EXISTS (SELECT 1 FROM public.zion_internal_admins WHERE user_id=actor) THEN RAISE EXCEPTION 'TEST_RANDOM_ACTOR_COLLISION'; END IF;
  BEGIN
    PERFORM public.assert_zion_admin_agenda_actor_by_system(actor);
    RAISE EXCEPTION 'TEST_UNKNOWN_ACTOR_ACCEPTED';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS|UNKNOWN_ADMIN_DENIED'; END;
  RAISE NOTICE 'AGENDA_FOUNDATION_FIXTURE_PASS|15/15|ROLLBACK_REQUIRED';
END;
$test$;
ROLLBACK;
