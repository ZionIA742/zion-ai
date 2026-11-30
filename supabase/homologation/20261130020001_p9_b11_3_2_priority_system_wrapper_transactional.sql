-- ZION P9 B11 3.2-H.2
-- Exact migration body. Transactional homologation only.

BEGIN;
SET TRANSACTION ISOLATION LEVEL REPEATABLE READ;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $preflight$
BEGIN
    IF current_user <> 'postgres' THEN
        RAISE EXCEPTION 'ADMIN_CONTEXT_REQUIRED';
    END IF;

    IF to_regprocedure(
        'public.p9_10_5_resolve_commercial_opportunity_priority_by_system(uuid,uuid,uuid,timestamptz)'
    ) IS NOT NULL THEN
        RAISE EXCEPTION 'WRAPPER_ALREADY_INSTALLED';
    END IF;

    IF md5(pg_get_functiondef(
        'public.p9_resolve_commercial_opportunity_priority_internal(uuid,uuid,uuid,timestamptz)'::regprocedure
    )) IS DISTINCT FROM '2e5d697b560ea4dedfb3e63e8f0d2190' THEN
        RAISE EXCEPTION 'INTERNAL_BASELINE_CHANGED';
    END IF;

    IF md5(pg_get_functiondef(
        'public.panel_list_commercial_opportunity_priority_scoped(uuid,uuid,integer,integer,timestamptz)'::regprocedure
    )) IS DISTINCT FROM '208298f1dd429073f53cee917510900b' THEN
        RAISE EXCEPTION 'CRM_BASELINE_CHANGED';
    END IF;
END;
$preflight$;

CREATE TEMP TABLE _p9_b11_3_2_context
ON COMMIT DROP AS
SELECT
    organization_id,
    store_id,
    id AS opportunity_id,
    clock_timestamp() AS as_of
FROM public.commercial_opportunities
WHERE organization_id IS NOT NULL
  AND store_id IS NOT NULL
  AND lower(btrim(stage)) NOT IN (
      'perdido',
      'concluido_sem_mais_acoes'
  )
ORDER BY updated_at DESC NULLS LAST, id
LIMIT 1;

DO $context_check$
BEGIN
    IF (
        SELECT count(*)
        FROM pg_temp._p9_b11_3_2_context
    ) <> 1 THEN
        RAISE EXCEPTION 'NO_VALID_OPPORTUNITY';
    END IF;
END;
$context_check$;

CREATE TEMP VIEW _p9_b11_3_2_fingerprint AS
SELECT jsonb_build_object(
    'opportunity', (
        SELECT md5(to_jsonb(o)::text)
        FROM public.commercial_opportunities o
        WHERE o.id = c.opportunity_id
          AND o.organization_id = c.organization_id
          AND o.store_id = c.store_id
    ),
    'messages', (
        SELECT md5(coalesce(string_agg(
            md5(to_jsonb(m)::text), ',' ORDER BY m.id
        ), ''))
        FROM public.messages m
        JOIN public.commercial_session_context_links l
          ON l.id = m.commercial_session_context_link_id
         AND l.organization_id = m.organization_id
         AND l.store_id = m.store_id
        WHERE m.organization_id = c.organization_id
          AND m.store_id = c.store_id
          AND l.commercial_opportunity_id = c.opportunity_id
    ),
    'context_links', (
        SELECT md5(coalesce(string_agg(
            md5(to_jsonb(l)::text), ',' ORDER BY l.id
        ), ''))
        FROM public.commercial_session_context_links l
        WHERE l.organization_id = c.organization_id
          AND l.store_id = c.store_id
          AND l.commercial_opportunity_id = c.opportunity_id
    ),
    'tasks', (
        SELECT md5(coalesce(string_agg(
            md5(to_jsonb(t)::text), ',' ORDER BY t.id
        ), ''))
        FROM public.store_assistant_operational_tasks t
        WHERE t.organization_id = c.organization_id
          AND t.store_id = c.store_id
          AND t.commercial_opportunity_id = c.opportunity_id
    ),
    'appointments', (
        SELECT md5(coalesce(string_agg(
            md5(to_jsonb(a)::text), ',' ORDER BY a.id
        ), ''))
        FROM public.store_appointments a
        WHERE a.organization_id = c.organization_id
          AND a.store_id = c.store_id
          AND a.commercial_opportunity_id = c.opportunity_id
    ),
    'followups', (
        SELECT md5(coalesce(string_agg(
            md5(to_jsonb(f)::text), ',' ORDER BY f.id
        ), ''))
        FROM public.commercial_opportunity_followups f
        WHERE f.organization_id = c.organization_id
          AND f.store_id = c.store_id
          AND f.commercial_opportunity_id = c.opportunity_id
    ),
    'quotes', (
        SELECT md5(coalesce(string_agg(
            md5(to_jsonb(q)::text), ',' ORDER BY q.id
        ), ''))
        FROM public.sales_quotes q
        WHERE q.organization_id = c.organization_id
          AND q.store_id = c.store_id
          AND q.commercial_opportunity_id = c.opportunity_id
    ),
    'quote_versions', (
        SELECT md5(coalesce(string_agg(
            md5(to_jsonb(v)::text), ',' ORDER BY v.id
        ), ''))
        FROM public.sales_quote_versions v
        JOIN public.sales_quotes q
          ON q.id = v.quote_id
         AND q.organization_id = v.organization_id
         AND q.store_id = v.store_id
        WHERE q.organization_id = c.organization_id
          AND q.store_id = c.store_id
          AND q.commercial_opportunity_id = c.opportunity_id
    )
) AS fingerprint
FROM pg_temp._p9_b11_3_2_context c;

CREATE TEMP TABLE _p9_b11_3_2_before
ON COMMIT DROP AS
SELECT fingerprint
FROM pg_temp._p9_b11_3_2_fingerprint;

CREATE TEMP VIEW _p9_b11_3_2_authorities AS
SELECT jsonb_agg(
    jsonb_build_object(
        'oid', p.oid,
        'definition', pg_get_functiondef(p.oid),
        'owner', p.proowner,
        'acl', p.proacl,
        'config', p.proconfig
    ) ORDER BY p.oid
) AS fingerprint
FROM pg_proc p
WHERE p.oid IN (
    'public.p9_resolve_commercial_opportunity_priority_internal(uuid,uuid,uuid,timestamptz)'::regprocedure,
    'public.panel_list_commercial_opportunity_priority_scoped(uuid,uuid,integer,integer,timestamptz)'::regprocedure
);

CREATE TEMP TABLE _p9_b11_3_2_authorities_before
ON COMMIT DROP AS
SELECT fingerprint
FROM pg_temp._p9_b11_3_2_authorities;

create or replace function public.p9_10_5_resolve_commercial_opportunity_priority_by_system(
  p_organization_id uuid,
  p_store_id uuid,
  p_commercial_opportunity_id uuid,
  p_as_of timestamptz
)
returns table (
  organization_id uuid,
  store_id uuid,
  commercial_opportunity_id uuid,
  lifecycle_cycle integer,
  opportunity_stage text,
  priority_band text,
  reason_codes text[],
  authority_basis jsonb,
  evaluated_as_of timestamptz
)
language plpgsql
security definer
stable
set search_path = pg_catalog, pg_temp, public
set row_security = off
as $function$
declare
  v_row record;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using
      errcode = '42501',
      message = 'P9_B11_3_2_SERVICE_ROLE_REQUIRED';
  end if;

  if p_organization_id is null
     or p_store_id is null
     or p_commercial_opportunity_id is null
     or p_as_of is null then
    raise exception using
      errcode = '22004',
      message = 'P9_B11_3_2_SCOPE_AND_AS_OF_REQUIRED';
  end if;

  -- Explicit projection is mandatory: the internal engine intentionally has
  -- a wider evidence return type than this stable system-reader contract.
  select
    engine_row.organization_id,
    engine_row.store_id,
    engine_row.commercial_opportunity_id,
    engine_row.lifecycle_cycle,
    engine_row.opportunity_stage,
    engine_row.priority_band,
    engine_row.reason_codes,
    engine_row.authority_basis,
    engine_row.evaluated_as_of
    into v_row
    from public.p9_resolve_commercial_opportunity_priority_internal(
      p_organization_id,
      p_store_id,
      p_commercial_opportunity_id,
      p_as_of
    ) engine_row;

  if not found then
    raise exception using
      errcode = '23503',
      message = 'P9_B11_3_2_PRIORITY_SCOPE_NOT_FOUND';
  end if;

  organization_id := v_row.organization_id;
  store_id := v_row.store_id;
  commercial_opportunity_id := v_row.commercial_opportunity_id;
  lifecycle_cycle := v_row.lifecycle_cycle;
  opportunity_stage := v_row.opportunity_stage;
  priority_band := v_row.priority_band;
  reason_codes := v_row.reason_codes;
  authority_basis := v_row.authority_basis;
  evaluated_as_of := v_row.evaluated_as_of;
  return next;
end;
$function$;

alter function public.p9_10_5_resolve_commercial_opportunity_priority_by_system(
  uuid, uuid, uuid, timestamptz
) owner to postgres;

revoke all on function public.p9_10_5_resolve_commercial_opportunity_priority_by_system(
  uuid, uuid, uuid, timestamptz
) from public, anon, authenticated;

grant execute on function public.p9_10_5_resolve_commercial_opportunity_priority_by_system(
  uuid, uuid, uuid, timestamptz
) to service_role;

do $postcondition$
declare
  v_definition text := pg_catalog.pg_get_functiondef(
    'public.p9_10_5_resolve_commercial_opportunity_priority_by_system(uuid,uuid,uuid,timestamptz)'::regprocedure
  );
begin
  if pg_catalog.strpos(v_definition, 'engine_row.organization_id') = 0
     or pg_catalog.strpos(v_definition, 'engine_row.evaluated_as_of') = 0
     or pg_catalog.strpos(v_definition, 'P9_B11_3_2_SERVICE_ROLE_REQUIRED') = 0
     or pg_catalog.strpos(v_definition, 'p9_resolve_commercial_opportunity_priority_internal') = 0
     or pg_catalog.strpos(v_definition, 'SELECT *') > 0 then
    raise exception using
      errcode = 'P0001',
      message = 'P9_B11_3_2_PRIORITY_WRAPPER_POSTCONDITION_FAILED';
  end if;
end;
$postcondition$;

CREATE TEMP TABLE _p9_b11_3_2_engine_result
ON COMMIT DROP AS
SELECT
    e.organization_id,
    e.store_id,
    e.commercial_opportunity_id,
    e.lifecycle_cycle,
    e.opportunity_stage,
    e.priority_band,
    e.reason_codes,
    e.authority_basis,
    e.evaluated_as_of
FROM pg_temp._p9_b11_3_2_context c
CROSS JOIN LATERAL
    public.p9_resolve_commercial_opportunity_priority_internal(
        c.organization_id,
        c.store_id,
        c.opportunity_id,
        c.as_of
    ) e;

DO $acl$
DECLARE
    w oid := 'public.p9_10_5_resolve_commercial_opportunity_priority_by_system(uuid,uuid,uuid,timestamptz)'::regprocedure;
    i oid := 'public.p9_resolve_commercial_opportunity_priority_internal(uuid,uuid,uuid,timestamptz)'::regprocedure;
    p oid := 'public.panel_list_commercial_opportunity_priority_scoped(uuid,uuid,integer,integer,timestamptz)'::regprocedure;
BEGIN
    IF (
        SELECT count(*)
        FROM pg_temp._p9_b11_3_2_engine_result
    ) <> 1 THEN
        RAISE EXCEPTION 'ENGINE_RETURN_COUNT_INVALID';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_proc f
        WHERE f.oid = w
          AND f.proowner = 'postgres'::regrole
          AND f.prosecdef
          AND f.provolatile = 's'
    ) THEN
        RAISE EXCEPTION 'WRAPPER_METADATA_INVALID';
    END IF;

    IF NOT has_function_privilege(
        'service_role', w, 'EXECUTE'
    ) OR has_function_privilege(
        'authenticated', w, 'EXECUTE'
    ) OR has_function_privilege(
        'anon', w, 'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'WRAPPER_ACL_INVALID';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_proc f
        CROSS JOIN LATERAL aclexplode(
            coalesce(f.proacl, acldefault('f', f.proowner))
        ) a
        WHERE f.oid = w
          AND a.privilege_type = 'EXECUTE'
          AND (
              a.grantee NOT IN (
                  f.proowner,
                  'service_role'::regrole::oid
              )
              OR (
                  a.grantee = 'service_role'::regrole::oid
                  AND a.is_grantable
              )
          )
    ) THEN
        RAISE EXCEPTION 'UNEXPECTED_EXECUTE_GRANT';
    END IF;

    IF has_function_privilege(
        'service_role', i, 'EXECUTE'
    ) OR has_function_privilege(
        'authenticated', i, 'EXECUTE'
    ) OR has_function_privilege(
        'service_role', p, 'EXECUTE'
    ) OR NOT has_function_privilege(
        'authenticated', p, 'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'PROTECTED_ACL_CHANGED';
    END IF;

    RAISE NOTICE 'PASS: ACL_AND_OWNER';
END;
$acl$;

GRANT SELECT ON
    pg_temp._p9_b11_3_2_context,
    pg_temp._p9_b11_3_2_engine_result
TO service_role;

SET LOCAL ROLE service_role;

SELECT set_config(
    'request.jwt.claim.role', 'service_role', true
);

SELECT set_config(
    'request.jwt.claims', '{"role":"service_role"}', true
);

DO $runtime$
DECLARE
    c record;
    w record;
    e record;
    t record;
    caught boolean;
BEGIN
    IF current_user <> 'service_role'
       OR auth.role() IS DISTINCT FROM 'service_role'
    THEN
        RAISE EXCEPTION 'SERVICE_CONTEXT_INVALID';
    END IF;

    SELECT * INTO STRICT c
    FROM pg_temp._p9_b11_3_2_context;

    SELECT * INTO STRICT e
    FROM pg_temp._p9_b11_3_2_engine_result;

    SELECT * INTO STRICT w
    FROM public.p9_10_5_resolve_commercial_opportunity_priority_by_system(
        c.organization_id,
        c.store_id,
        c.opportunity_id,
        c.as_of
    );

    IF to_jsonb(w) IS DISTINCT FROM to_jsonb(e) THEN
        RAISE EXCEPTION 'NINE_COLUMN_MISMATCH';
    END IF;

    IF w.organization_id IS DISTINCT FROM c.organization_id
       OR w.store_id IS DISTINCT FROM c.store_id
       OR w.commercial_opportunity_id IS DISTINCT FROM c.opportunity_id
       OR w.evaluated_as_of IS DISTINCT FROM c.as_of
    THEN
        RAISE EXCEPTION 'SCOPE_OR_AS_OF_MISMATCH';
    END IF;

    RAISE NOTICE 'PASS: EXACT_NINE_COLUMN_EQUIVALENCE';

    FOR t IN
        SELECT * FROM (VALUES
            ('organization', gen_random_uuid(),
                c.store_id, c.opportunity_id, c.as_of,
                '23503',
                'commercial opportunity priority scope not found'),

            ('store', c.organization_id,
                gen_random_uuid(), c.opportunity_id, c.as_of,
                '23503',
                'commercial opportunity priority scope not found'),

            ('opportunity', c.organization_id,
                c.store_id, gen_random_uuid(), c.as_of,
                '23503',
                'commercial opportunity priority scope not found'),

            ('null_organization', NULL::uuid,
                c.store_id, c.opportunity_id, c.as_of,
                '22004',
                'P9_B11_3_2_SCOPE_AND_AS_OF_REQUIRED'),

            ('null_store', c.organization_id,
                NULL::uuid, c.opportunity_id, c.as_of,
                '22004',
                'P9_B11_3_2_SCOPE_AND_AS_OF_REQUIRED'),

            ('null_opportunity', c.organization_id,
                c.store_id, NULL::uuid, c.as_of,
                '22004',
                'P9_B11_3_2_SCOPE_AND_AS_OF_REQUIRED'),

            ('null_as_of', c.organization_id,
                c.store_id, c.opportunity_id, NULL::timestamptz,
                '22004',
                'P9_B11_3_2_SCOPE_AND_AS_OF_REQUIRED')
        ) x(label, org, store, opp, as_of, state, msg)
    LOOP
        caught := false;

        BEGIN
            PERFORM public.p9_10_5_resolve_commercial_opportunity_priority_by_system(
                t.org, t.store, t.opp, t.as_of
            );
        EXCEPTION WHEN OTHERS THEN
            IF SQLSTATE IS DISTINCT FROM t.state
               OR SQLERRM IS DISTINCT FROM t.msg THEN
                RAISE;
            END IF;

            caught := true;
        END;

        IF NOT caught THEN
            RAISE EXCEPTION 'INVALID_SCOPE_ACCEPTED: %', t.label;
        END IF;

        RAISE NOTICE 'PASS: INVALID_SCOPE_%', t.label;
    END LOOP;

    PERFORM set_config(
        'request.jwt.claim.role', 'anon', true
    );

    PERFORM set_config(
        'request.jwt.claims', '{"role":"anon"}', true
    );

    caught := false;

    BEGIN
        PERFORM public.p9_10_5_resolve_commercial_opportunity_priority_by_system(
            c.organization_id,
            c.store_id,
            c.opportunity_id,
            c.as_of
        );
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE <> '42501'
           OR SQLERRM <> 'P9_B11_3_2_SERVICE_ROLE_REQUIRED'
        THEN
            RAISE;
        END IF;

        caught := true;
    END;

    IF NOT caught THEN
        RAISE EXCEPTION 'UNAUTHORIZED_CLAIM_ACCEPTED';
    END IF;

    RAISE NOTICE 'PASS: JWT_ROLE_GUARD';

    PERFORM set_config(
        'request.jwt.claim.role', 'service_role', true
    );

    PERFORM set_config(
        'request.jwt.claims', '{"role":"service_role"}', true
    );
END;
$runtime$;

RESET ROLE;

DO $immutability$
BEGIN
    IF (
        SELECT fingerprint
        FROM pg_temp._p9_b11_3_2_before
    ) IS DISTINCT FROM (
        SELECT fingerprint
        FROM pg_temp._p9_b11_3_2_fingerprint
    ) THEN
        RAISE EXCEPTION 'COMMERCIAL_DATA_CHANGED';
    END IF;

    IF (
        SELECT fingerprint
        FROM pg_temp._p9_b11_3_2_authorities_before
    ) IS DISTINCT FROM (
        SELECT fingerprint
        FROM pg_temp._p9_b11_3_2_authorities
    ) THEN
        RAISE EXCEPTION 'PROTECTED_AUTHORITIES_CHANGED';
    END IF;

    RAISE NOTICE 'PASS: COMMERCIAL_DATA_UNCHANGED';
    RAISE NOTICE 'PASS: PROTECTED_AUTHORITIES_UNCHANGED';
    RAISE NOTICE 'P9_B11_3_2 PASS: ALL_TRANSACTIONAL_CHECKS';
END;
$immutability$;

SELECT
    'PASS_BEFORE_ROLLBACK' AS final_verdict,
    '9/9' AS projected_columns,
    '7/7' AS invalid_scope_cases,
    'PASS' AS authorization,
    'PASS' AS commercial_immutability;

ROLLBACK;
