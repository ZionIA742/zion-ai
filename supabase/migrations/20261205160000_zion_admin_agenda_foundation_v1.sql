BEGIN;
-- Shared internal agenda, independent of commercial stores, AI and schedulers.
-- No data backfill, cron, external calls, or modification of existing authorities.
DO $preflight$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='zion_internal_admins' AND c.relkind='r'
      AND pg_catalog.pg_get_userbyid(c.relowner)='postgres' AND c.relrowsecurity
  ) OR (SELECT count(*) FROM information_schema.columns
    WHERE table_schema='public' AND table_name='zion_internal_admins' AND is_nullable='NO'
      AND ((column_name='user_id' AND udt_name='uuid') OR (column_name='role' AND udt_name='text')
        OR (column_name='is_active' AND udt_name='bool'))) <> 3 THEN
    RAISE EXCEPTION 'ZION_ADMIN_AGENDA_ADMIN_CONTRACT_MISMATCH';
  END IF;
END;
$preflight$;

CREATE TABLE public.zion_admin_appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  category text NOT NULL CHECK (category IN ('partners_meeting','internal_meeting','commercial_meeting','demo','onboarding','post_sale','support','development','finance_legal','partnerships','time_block','other')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  all_day boolean NOT NULL DEFAULT false,
  responsible_user_id uuid,
  participants text CHECK (participants IS NULL OR length(participants) <= 2000),
  location_or_link text CHECK (location_or_link IS NULL OR length(location_or_link) <= 2048),
  notes text CHECK (notes IS NULL OR length(notes) <= 5000),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','canceled')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by_user_id uuid NOT NULL,
  updated_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT zion_admin_appointments_valid_interval CHECK (isfinite(starts_at) AND isfinite(ends_at) AND ends_at > starts_at),
  CONSTRAINT zion_admin_appointments_all_day_boundary CHECK (NOT all_day OR (
    (starts_at AT TIME ZONE 'America/Sao_Paulo')::time = time '00:00:00' AND
    (ends_at AT TIME ZONE 'America/Sao_Paulo')::time = time '00:00:00')),
  CONSTRAINT zion_admin_appointments_audit_clock CHECK (isfinite(created_at) AND isfinite(updated_at) AND updated_at >= created_at)
);
-- User UUIDs remain historical identifiers even if an administrator is removed.
-- Future canonical writers must validate actor and optional responsible user.
CREATE INDEX zion_admin_appointments_start_idx ON public.zion_admin_appointments(starts_at,id);
CREATE INDEX zion_admin_appointments_end_idx ON public.zion_admin_appointments(ends_at);

CREATE TABLE public.zion_admin_appointment_events (
  appointment_id uuid NOT NULL REFERENCES public.zion_admin_appointments(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  revision integer NOT NULL CHECK (revision > 0),
  event_type text NOT NULL CHECK (event_type IN ('created','edited','rescheduled','completed','canceled')),
  actor_user_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(occurred_at)),
  before_state jsonb,
  after_state jsonb NOT NULL CHECK (jsonb_typeof(after_state)='object'),
  PRIMARY KEY (appointment_id,revision),
  CONSTRAINT zion_admin_appointment_events_creation_shape CHECK (
    (revision=1 AND event_type='created' AND before_state IS NULL) OR
    (revision>1 AND event_type<>'created' AND before_state IS NOT NULL AND jsonb_typeof(before_state)='object'))
);
ALTER TABLE public.zion_admin_appointments OWNER TO postgres;
ALTER TABLE public.zion_admin_appointment_events OWNER TO postgres;
ALTER TABLE public.zion_admin_appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zion_admin_appointment_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.zion_admin_appointments FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.zion_admin_appointment_events FROM PUBLIC, anon, authenticated, service_role;

-- Private building block for future SECURITY DEFINER agenda RPCs.
-- Caller must already have resolved canonical request access and derived actor UUID from session.
-- Locking the active row protects future mutation transactions against concurrent role changes.
-- This is not a replacement for resolveZionAdminApiAccess/manage_accounts at HTTP ingress.
CREATE FUNCTION public.assert_zion_admin_agenda_actor_by_system(p_actor_user_id uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE v_role text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_actor_user_id IS NULL THEN
    RAISE EXCEPTION 'ZION_ADMIN_AGENDA_ACCESS_DENIED' USING ERRCODE='42501';
  END IF;
  BEGIN
    SELECT a.role INTO STRICT v_role
    FROM public.zion_internal_admins a
    WHERE a.user_id=p_actor_user_id AND a.is_active IS TRUE
    FOR SHARE;
  EXCEPTION WHEN no_data_found OR too_many_rows THEN
    RAISE EXCEPTION 'ZION_ADMIN_AGENDA_ACCESS_DENIED' USING ERRCODE='42501';
  END;
  IF lower(btrim(v_role)) NOT IN ('owner','admin','super_admin') OR v_role IS NULL THEN
    RAISE EXCEPTION 'ZION_ADMIN_AGENDA_ACCESS_DENIED' USING ERRCODE='42501';
  END IF;
END;
$fn$;
ALTER FUNCTION public.assert_zion_admin_agenda_actor_by_system(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.assert_zion_admin_agenda_actor_by_system(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Fail the migration atomically if grants inherited from role memberships expose private data.
DO $postflight$
DECLARE r text; t text; priv text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    FOREACH t IN ARRAY ARRAY['public.zion_admin_appointments','public.zion_admin_appointment_events'] LOOP
      FOREACH priv IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
        IF pg_catalog.has_table_privilege(r,t,priv) THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_UNEXPECTED_TABLE_GRANT'; END IF;
      END LOOP;
    END LOOP;
    IF pg_catalog.has_function_privilege(r,'public.assert_zion_admin_agenda_actor_by_system(uuid)','EXECUTE') THEN
      RAISE EXCEPTION 'ZION_ADMIN_AGENDA_UNEXPECTED_HELPER_GRANT';
    END IF;
  END LOOP;
END;
$postflight$;
COMMIT;
