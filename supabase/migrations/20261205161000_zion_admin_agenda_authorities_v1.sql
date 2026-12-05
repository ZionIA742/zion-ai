BEGIN;
-- Internal agenda RPCs. The server must derive actor from the authorized session.
-- No direct table grants, commercial actions, or scheduled work.
CREATE FUNCTION public.zion_admin_agenda_apply_fields(p_base public.zion_admin_appointments, p_fields jsonb, p_mode text)
RETURNS public.zion_admin_appointments LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE v_key text; v_type text; v_allowed text[]; v_row public.zion_admin_appointments;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('create','edit','reschedule') OR jsonb_typeof(p_fields) IS DISTINCT FROM 'object' OR p_fields='{}'::jsonb OR octet_length(p_fields::text)>50000 THEN
    RAISE EXCEPTION 'ZION_ADMIN_AGENDA_INVALID_FIELDS' USING ERRCODE='22023';
  END IF;
  v_allowed := CASE p_mode WHEN 'edit' THEN ARRAY['title','category','responsible_user_id','participants','location_or_link','notes'] WHEN 'reschedule' THEN ARRAY['starts_at','ends_at','all_day'] ELSE ARRAY['title','category','starts_at','ends_at','all_day','responsible_user_id','participants','location_or_link','notes'] END;
  IF p_mode='create' AND NOT (p_fields ?& ARRAY['title','category','starts_at','ends_at','all_day']) THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_REQUIRED_FIELDS' USING ERRCODE='22023'; END IF;
  IF p_mode='reschedule' AND NOT (p_fields ?& ARRAY['starts_at','ends_at','all_day']) THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_REQUIRED_FIELDS' USING ERRCODE='22023'; END IF;
  FOR v_key IN SELECT jsonb_object_keys(p_fields) LOOP
    IF NOT (v_key=ANY(v_allowed)) THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_UNKNOWN_FIELD' USING ERRCODE='22023'; END IF;
    v_type:=jsonb_typeof(p_fields->v_key);
    IF v_key='all_day' THEN
      IF v_type<>'boolean' THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_INVALID_TYPE' USING ERRCODE='22023'; END IF;
    ELSIF v_type<>'string' AND NOT (v_type='null' AND v_key=ANY(ARRAY['responsible_user_id','participants','location_or_link','notes'])) THEN
      RAISE EXCEPTION 'ZION_ADMIN_AGENDA_INVALID_TYPE' USING ERRCODE='22023';
    END IF;
    IF v_key IN ('starts_at','ends_at') AND (p_fields->>v_key) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
      RAISE EXCEPTION 'ZION_ADMIN_AGENDA_EXPLICIT_TIMESTAMP_REQUIRED' USING ERRCODE='22023';
    END IF;
  END LOOP;
  v_row:=jsonb_populate_record(p_base,p_fields);
  v_row.title:=btrim(v_row.title);
  IF v_row.responsible_user_id IS NOT NULL AND (p_mode='create' OR p_fields ? 'responsible_user_id') THEN
    PERFORM public.assert_zion_admin_agenda_actor_by_system(v_row.responsible_user_id);
  END IF;
  RETURN v_row;
END;
$fn$;
ALTER FUNCTION public.zion_admin_agenda_apply_fields(public.zion_admin_appointments,jsonb,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.zion_admin_agenda_apply_fields(public.zion_admin_appointments,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.create_zion_admin_appointment_by_system(p_actor_user_id uuid,p_appointment_id uuid,p_fields jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE v public.zion_admin_appointments; v_now timestamptz;
BEGIN
  PERFORM public.assert_zion_admin_agenda_actor_by_system(p_actor_user_id);
  IF p_appointment_id IS NULL THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_ID_REQUIRED' USING ERRCODE='22023'; END IF;
  v:=public.zion_admin_agenda_apply_fields(NULL::public.zion_admin_appointments,p_fields,'create');
  v_now:=clock_timestamp();
  INSERT INTO public.zion_admin_appointments(id,title,category,starts_at,ends_at,all_day,responsible_user_id,participants,location_or_link,notes,status,revision,created_by_user_id,updated_by_user_id,created_at,updated_at)
  VALUES(p_appointment_id,v.title,v.category,v.starts_at,v.ends_at,v.all_day,v.responsible_user_id,v.participants,v.location_or_link,v.notes,'scheduled',1,p_actor_user_id,p_actor_user_id,v_now,v_now) RETURNING * INTO v;
  INSERT INTO public.zion_admin_appointment_events(appointment_id,revision,event_type,actor_user_id,occurred_at,before_state,after_state)
  VALUES(v.id,v.revision,'created',p_actor_user_id,v.updated_at,NULL,to_jsonb(v));
  RETURN to_jsonb(v);
END;
$fn$;
CREATE FUNCTION public.change_zion_admin_appointment_by_system(p_actor_user_id uuid,p_appointment_id uuid,p_expected_revision integer,p_action text,p_fields jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE v_old public.zion_admin_appointments; v public.zion_admin_appointments; v_event text;
BEGIN
  PERFORM public.assert_zion_admin_agenda_actor_by_system(p_actor_user_id);
  IF p_appointment_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision<1 OR p_action IS NULL OR p_action NOT IN ('edit','reschedule','complete','cancel') THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_INVALID_CHANGE' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_old FROM public.zion_admin_appointments WHERE id=p_appointment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF v_old.revision<>p_expected_revision THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_REVISION_CONFLICT' USING ERRCODE='40001'; END IF;
  IF v_old.status<>'scheduled' THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_TERMINAL' USING ERRCODE='55000'; END IF;
  v:=v_old;
  IF p_action IN ('edit','reschedule') THEN
    v:=public.zion_admin_agenda_apply_fields(v_old,p_fields,p_action);
    v_event:=CASE p_action WHEN 'edit' THEN 'edited' ELSE 'rescheduled' END;
    IF to_jsonb(v)=to_jsonb(v_old) THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_NO_CHANGE' USING ERRCODE='22023'; END IF;
  ELSE
    IF p_fields IS DISTINCT FROM '{}'::jsonb THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_UNEXPECTED_FIELDS' USING ERRCODE='22023'; END IF;
    v.status:=CASE p_action WHEN 'complete' THEN 'completed' ELSE 'canceled' END;
    v_event:=v.status;
  END IF;
  UPDATE public.zion_admin_appointments SET title=v.title,category=v.category,starts_at=v.starts_at,ends_at=v.ends_at,all_day=v.all_day,responsible_user_id=v.responsible_user_id,participants=v.participants,location_or_link=v.location_or_link,notes=v.notes,status=v.status,revision=v_old.revision+1,updated_by_user_id=p_actor_user_id,updated_at=greatest(clock_timestamp(),v_old.updated_at)
  WHERE id=v_old.id RETURNING * INTO v;
  INSERT INTO public.zion_admin_appointment_events(appointment_id,revision,event_type,actor_user_id,occurred_at,before_state,after_state)
  VALUES(v.id,v.revision,v_event,p_actor_user_id,v.updated_at,to_jsonb(v_old),to_jsonb(v));
  RETURN to_jsonb(v);
END;
$fn$;

CREATE FUNCTION public.read_zion_admin_appointments_by_system(p_actor_user_id uuid,p_from timestamptz,p_to timestamptz,p_limit integer,p_after_start timestamptz,p_after_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE v_result jsonb;
BEGIN
  PERFORM public.assert_zion_admin_agenda_actor_by_system(p_actor_user_id);
  IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_to<=p_from OR p_to-p_from>interval '62 days' OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 OR ((p_after_start IS NULL)<>(p_after_id IS NULL)) OR (p_after_start IS NOT NULL AND (NOT isfinite(p_after_start) OR p_after_start>=p_to)) THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_INVALID_RANGE' USING ERRCODE='22023'; END IF;
  WITH page AS MATERIALIZED (SELECT a.* FROM public.zion_admin_appointments a WHERE a.starts_at<p_to AND a.ends_at>p_from AND (p_after_start IS NULL OR (a.starts_at,a.id)>(p_after_start,p_after_id)) ORDER BY a.starts_at,a.id LIMIT p_limit+1),
  visible AS MATERIALIZED (SELECT * FROM page ORDER BY starts_at,id LIMIT p_limit)
  SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.starts_at,v.id) FROM visible v),'[]'::jsonb),'next_cursor',CASE WHEN (SELECT count(*) FROM page)>p_limit THEN (SELECT jsonb_build_object('starts_at',starts_at,'id',id) FROM visible ORDER BY starts_at DESC,id DESC LIMIT 1) ELSE NULL END) INTO v_result;
  RETURN v_result;
END;
$fn$;
CREATE FUNCTION public.read_zion_admin_appointment_history_by_system(p_actor_user_id uuid,p_appointment_id uuid,p_after_revision integer,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE v_result jsonb;
BEGIN
  PERFORM public.assert_zion_admin_agenda_actor_by_system(p_actor_user_id);
  IF p_appointment_id IS NULL OR p_after_revision IS NULL OR p_after_revision<0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_INVALID_HISTORY' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.zion_admin_appointments WHERE id=p_appointment_id) THEN RAISE EXCEPTION 'ZION_ADMIN_AGENDA_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  WITH page AS MATERIALIZED (SELECT e.* FROM public.zion_admin_appointment_events e WHERE e.appointment_id=p_appointment_id AND e.revision>p_after_revision ORDER BY e.revision LIMIT p_limit+1),
  visible AS MATERIALIZED (SELECT * FROM page ORDER BY revision LIMIT p_limit)
  SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.revision) FROM visible v),'[]'::jsonb),'next_revision',CASE WHEN (SELECT count(*) FROM page)>p_limit THEN (SELECT max(revision) FROM visible) ELSE NULL END) INTO v_result;
  RETURN v_result;
END;
$fn$;
ALTER FUNCTION public.create_zion_admin_appointment_by_system(uuid,uuid,jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_zion_admin_appointment_by_system(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.create_zion_admin_appointment_by_system(uuid,uuid,jsonb) TO service_role;
ALTER FUNCTION public.change_zion_admin_appointment_by_system(uuid,uuid,integer,text,jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.change_zion_admin_appointment_by_system(uuid,uuid,integer,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.change_zion_admin_appointment_by_system(uuid,uuid,integer,text,jsonb) TO service_role;
ALTER FUNCTION public.read_zion_admin_appointments_by_system(uuid,timestamptz,timestamptz,integer,timestamptz,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.read_zion_admin_appointments_by_system(uuid,timestamptz,timestamptz,integer,timestamptz,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_zion_admin_appointments_by_system(uuid,timestamptz,timestamptz,integer,timestamptz,uuid) TO service_role;
ALTER FUNCTION public.read_zion_admin_appointment_history_by_system(uuid,uuid,integer,integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.read_zion_admin_appointment_history_by_system(uuid,uuid,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_zion_admin_appointment_history_by_system(uuid,uuid,integer,integer) TO service_role;
DO $postflight$
DECLARE s text; r text;
BEGIN
  FOREACH s IN ARRAY ARRAY['public.create_zion_admin_appointment_by_system(uuid,uuid,jsonb)','public.change_zion_admin_appointment_by_system(uuid,uuid,integer,text,jsonb)','public.read_zion_admin_appointments_by_system(uuid,timestamptz,timestamptz,integer,timestamptz,uuid)','public.read_zion_admin_appointment_history_by_system(uuid,uuid,integer,integer)'] LOOP
    IF NOT pg_catalog.has_function_privilege('service_role',s,'EXECUTE') THEN RAISE EXCEPTION 'AGENDA_RPC_SERVICE_GRANT_MISSING'; END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF pg_catalog.has_function_privilege(r,s,'EXECUTE') THEN RAISE EXCEPTION 'AGENDA_RPC_UNEXPECTED_GRANT'; END IF;
    END LOOP;
  END LOOP;
  IF pg_catalog.has_function_privilege('service_role','public.zion_admin_agenda_apply_fields(public.zion_admin_appointments,jsonb,text)','EXECUTE') THEN RAISE EXCEPTION 'AGENDA_PRIVATE_HELPER_GRANT'; END IF;
END;
$postflight$;
COMMIT;
