BEGIN;
-- Internal shared execution control. No schedule, operational writes or external calls.
CREATE TABLE public.zion_admin_insight_refresh_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  lease_token uuid,
  lease_as_of timestamptz,
  lease_expires_at timestamptz,
  lease_origin text CHECK (lease_origin IN ('daily','manual')),
  last_daily_attempt_day date,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_success_as_of timestamptz,
  last_success_origin text CHECK (last_success_origin IN ('daily','manual')),
  last_failure_at timestamptz,
  last_failure_code text CHECK (last_failure_code IN ('lease_expired','processing_failed','write_unconfirmed')),
  CHECK ((lease_token IS NULL AND lease_as_of IS NULL AND lease_expires_at IS NULL AND lease_origin IS NULL)
    OR (lease_token IS NOT NULL AND lease_as_of IS NOT NULL AND lease_expires_at IS NOT NULL AND lease_expires_at > lease_as_of AND lease_origin IS NOT NULL)),
  CHECK ((last_success_at IS NULL AND last_success_as_of IS NULL AND last_success_origin IS NULL)
    OR (last_success_at IS NOT NULL AND last_success_as_of IS NOT NULL AND last_success_origin IS NOT NULL)),
  CHECK ((last_failure_at IS NULL) = (last_failure_code IS NULL))
);
ALTER TABLE public.zion_admin_insight_refresh_control OWNER TO postgres;
ALTER TABLE public.zion_admin_insight_refresh_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.zion_admin_insight_refresh_control FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO public.zion_admin_insight_refresh_control(singleton) VALUES (true);

CREATE FUNCTION public.claim_zion_admin_insight_refresh_by_system(p_origin text)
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
  -- A single global lease; the duration is deliberately bounded. No automatic retry.
  t := gen_random_uuid();
  UPDATE public.zion_admin_insight_refresh_control SET lease_token=t,lease_as_of=n,lease_expires_at=n+interval '5 minutes',lease_origin=p_origin,
    last_attempt_at=n,last_daily_attempt_day=CASE WHEN p_origin='daily' THEN d ELSE last_daily_attempt_day END WHERE singleton;
  RETURN jsonb_build_object('schemaVersion',1,'status','claimed','token',t,
    'asOf',to_char(n AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'expiresAt',to_char((n+interval '5 minutes') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
END;
$fn$;

CREATE FUNCTION public.complete_zion_admin_insight_refresh_by_system(p_token uuid,p_plan jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  r public.zion_admin_insight_refresh_control%ROWTYPE;
  receipt jsonb := NULL;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'ZION_REFRESH_SERVICE_ROLE_REQUIRED' USING ERRCODE='42501'; END IF;
  SELECT * INTO STRICT r FROM public.zion_admin_insight_refresh_control WHERE singleton FOR UPDATE;
  IF p_token IS NULL OR r.lease_token IS DISTINCT FROM p_token OR r.lease_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'ZION_REFRESH_LEASE_LOST';
  END IF;
  IF p_plan IS NOT NULL THEN
    IF p_plan->'scope' IS DISTINCT FROM '{"kind":"global"}'::jsonb
       OR p_plan->>'observedAt' IS DISTINCT FROM to_char(r.lease_as_of AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') THEN
      RAISE EXCEPTION 'ZION_REFRESH_PLAN_MISMATCH';
    END IF;
    -- Existing canonical history writer, under the same transaction and fenced lease.
    receipt := public.apply_zion_admin_insight_history_by_system(p_plan);
  END IF;
  UPDATE public.zion_admin_insight_refresh_control SET last_success_at=clock_timestamp(),last_success_as_of=r.lease_as_of,last_success_origin=r.lease_origin,
    lease_token=NULL,lease_as_of=NULL,lease_expires_at=NULL,lease_origin=NULL WHERE singleton;
  RETURN jsonb_build_object('schemaVersion',1,'status','completed','receipt',receipt);
END;
$fn$;

CREATE FUNCTION public.fail_zion_admin_insight_refresh_by_system(p_token uuid,p_code text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  r public.zion_admin_insight_refresh_control%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'ZION_REFRESH_SERVICE_ROLE_REQUIRED' USING ERRCODE='42501'; END IF;
  IF p_code IS NULL OR p_code NOT IN ('processing_failed','write_unconfirmed') THEN RAISE EXCEPTION 'ZION_REFRESH_INVALID_FAILURE'; END IF;
  SELECT * INTO STRICT r FROM public.zion_admin_insight_refresh_control WHERE singleton FOR UPDATE;
  IF p_token IS NULL OR r.lease_token IS DISTINCT FROM p_token OR r.lease_expires_at <= clock_timestamp() THEN
    RETURN jsonb_build_object('schemaVersion',1,'status','lease_lost');
  END IF;
  UPDATE public.zion_admin_insight_refresh_control SET lease_token=NULL,lease_as_of=NULL,lease_expires_at=NULL,lease_origin=NULL,
    last_failure_at=clock_timestamp(),last_failure_code=p_code WHERE singleton;
  RETURN jsonb_build_object('schemaVersion',1,'status','failed');
END;
$fn$;

CREATE FUNCTION public.read_zion_admin_insight_refresh_status_by_system()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE r public.zion_admin_insight_refresh_control%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'ZION_REFRESH_SERVICE_ROLE_REQUIRED' USING ERRCODE='42501'; END IF;
  SELECT * INTO STRICT r FROM public.zion_admin_insight_refresh_control WHERE singleton;
  RETURN jsonb_build_object('schemaVersion',1,
    'state',CASE WHEN r.lease_token IS NOT NULL AND r.lease_expires_at > statement_timestamp() THEN 'running'
      WHEN r.lease_token IS NOT NULL THEN 'expired'
      WHEN r.last_failure_at IS NOT NULL AND (r.last_success_at IS NULL OR r.last_failure_at > r.last_success_at) THEN 'failed'
      WHEN r.last_success_at IS NOT NULL THEN 'ready' ELSE 'never_run' END,
    'lastAttemptAt',r.last_attempt_at,'lastSuccessAt',r.last_success_at,'lastSuccessAsOf',r.last_success_as_of,
    'lastSuccessOrigin',r.last_success_origin,'lastFailureAt',r.last_failure_at,'lastFailureCode',r.last_failure_code,
    'lastDailyAttemptDay',r.last_daily_attempt_day);
END;
$fn$;

ALTER FUNCTION public.claim_zion_admin_insight_refresh_by_system(text) OWNER TO postgres;
ALTER FUNCTION public.complete_zion_admin_insight_refresh_by_system(uuid,jsonb) OWNER TO postgres;
ALTER FUNCTION public.fail_zion_admin_insight_refresh_by_system(uuid,text) OWNER TO postgres;
ALTER FUNCTION public.read_zion_admin_insight_refresh_status_by_system() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_zion_admin_insight_refresh_by_system(text),public.complete_zion_admin_insight_refresh_by_system(uuid,jsonb),public.fail_zion_admin_insight_refresh_by_system(uuid,text),public.read_zion_admin_insight_refresh_status_by_system() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_zion_admin_insight_refresh_by_system(text),public.complete_zion_admin_insight_refresh_by_system(uuid,jsonb),public.fail_zion_admin_insight_refresh_by_system(uuid,text),public.read_zion_admin_insight_refresh_status_by_system() TO service_role;
COMMIT;
