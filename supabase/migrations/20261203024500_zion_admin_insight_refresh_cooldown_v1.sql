BEGIN;
-- Preserve the installed singleton and all existing history. Fail closed on authority drift.
DO $guard$
BEGIN
 IF (SELECT md5(string_agg(pg_get_functiondef(p.oid), E'\n' ORDER BY p.proname)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('claim_zion_admin_insight_refresh_by_system','complete_zion_admin_insight_refresh_by_system','fail_zion_admin_insight_refresh_by_system','read_zion_admin_insight_refresh_status_by_system')) IS DISTINCT FROM '7ac08dc598889d9c9b3f383db1fdb47b' THEN RAISE EXCEPTION 'ZION_REFRESH_CONTROL_FINGERPRINT_MISMATCH'; END IF;
END;
$guard$;
CREATE OR REPLACE FUNCTION public.claim_zion_admin_insight_refresh_by_system(p_origin text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  r public.zion_admin_insight_refresh_control%ROWTYPE;
  n timestamptz;
  d date;
  t uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'ZION_REFRESH_SERVICE_ROLE_REQUIRED' USING ERRCODE='42501'; END IF;
  IF p_origin IS NULL OR p_origin NOT IN ('daily','manual') THEN RAISE EXCEPTION 'ZION_REFRESH_INVALID_ORIGIN'; END IF;
  BEGIN
    SELECT * INTO STRICT r FROM public.zion_admin_insight_refresh_control WHERE singleton FOR UPDATE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RETURN jsonb_build_object('schemaVersion',1,'status','busy');
  END;
  n := date_trunc('milliseconds', clock_timestamp());
  d := (n AT TIME ZONE 'America/Sao_Paulo')::date;
  IF r.lease_token IS NOT NULL AND r.lease_expires_at > n THEN
    RETURN jsonb_build_object('schemaVersion',1,'status','busy');
  END IF;
  IF r.lease_token IS NOT NULL THEN
    UPDATE public.zion_admin_insight_refresh_control SET lease_token=NULL,lease_as_of=NULL,lease_expires_at=NULL,lease_origin=NULL,
      last_failure_at=n,last_failure_code='lease_expired' WHERE singleton;
  END IF;
  IF p_origin='daily' AND r.last_daily_attempt_day >= d THEN
    RETURN jsonb_build_object('schemaVersion',1,'status','daily_already_attempted');
  END IF;
  -- All accepted executions, including daily and failed attempts, count toward the manual cooldown.
  IF p_origin='manual' AND r.last_attempt_at IS NOT NULL AND n < r.last_attempt_at+interval '15 minutes' THEN
    RETURN jsonb_build_object('schemaVersion',1,'status','manual_cooldown','retryAfterSeconds',
      LEAST(900,GREATEST(1,ceil(extract(epoch FROM (r.last_attempt_at+interval '15 minutes'-n)))))::integer);
  END IF;
  -- A single global lease; the duration is deliberately bounded. No automatic retry.
  t := gen_random_uuid();
  UPDATE public.zion_admin_insight_refresh_control SET lease_token=t,lease_as_of=n,lease_expires_at=n+interval '5 minutes',lease_origin=p_origin,
    last_attempt_at=n,last_daily_attempt_day=CASE WHEN p_origin='daily' THEN d ELSE last_daily_attempt_day END WHERE singleton;
  RETURN jsonb_build_object('schemaVersion',1,'status','claimed','token',t,
    'asOf',to_char(n AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'expiresAt',to_char((n+interval '5 minutes') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
END;
$fn$;
ALTER FUNCTION public.claim_zion_admin_insight_refresh_by_system(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_zion_admin_insight_refresh_by_system(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_zion_admin_insight_refresh_by_system(text) TO service_role;
COMMIT;
