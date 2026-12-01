-- ZION P9 B11 C4
-- DEFINITIVE MIGRATION SOURCE.
-- Apply in the authorized atomic C1-C4 installation transaction.
-- Permanent installation requires separate authorization and preflight.

DO $c4$
DECLARE
    v_registrar oid;
    v_recovery oid;
    v_canonical oid;
    v_promotion oid;
    v_legacy oid;

    v_before text;
    v_after text;
    v_anchor text;
    v_replacement text;

    v_metadata_before jsonb;
    v_metadata_after jsonb;

    v_match_count integer;
BEGIN

    IF pg_catalog.current_setting('session_replication_role')
        IS DISTINCT FROM 'origin' THEN
        RAISE EXCEPTION 'ZION_C4_INVALID_REPLICATION_ROLE';
    END IF;

    IF current_user IS DISTINCT FROM 'postgres' THEN
        RAISE EXCEPTION 'ZION_C4_POSTGRES_CONTEXT_REQUIRED';
    END IF;

    v_registrar := pg_catalog.to_regprocedure(
        'public.record_human_qualification_decision_evidence_internal(uuid,uuid,uuid,uuid,uuid,text,uuid,text,jsonb)'
    );

    v_recovery := pg_catalog.to_regprocedure(
        'public.p9_10_4_d_write_recovery_qualification_fact_by_system(uuid,uuid,uuid,text,text,jsonb,text,text,uuid,uuid,text,boolean,uuid,uuid,uuid,uuid,uuid,uuid)'
    );

    v_canonical := pg_catalog.to_regprocedure(
        'public.apply_commercial_opportunity_qualification_fact_internal(uuid,uuid,uuid,text,text,jsonb,text,text,uuid,uuid,text,boolean)'
    );

    v_promotion := pg_catalog.to_regprocedure(
        'public.promote_commercial_memory_fact_if_absent_by_system(uuid,uuid,uuid,text,text,jsonb,text,text,uuid,uuid,text,boolean,uuid,uuid,uuid,uuid,uuid,uuid)'
    );

    v_legacy := pg_catalog.to_regprocedure(
        'public.write_commercial_opportunity_qualification_fact_by_user(uuid,uuid,uuid,text,text,jsonb,uuid,uuid,boolean)'
    );

    IF v_registrar IS NULL
       OR v_recovery IS NULL
       OR v_canonical IS NULL
       OR v_promotion IS NULL
       OR v_legacy IS NULL THEN
        RAISE EXCEPTION 'ZION_C4_REQUIRED_AUTHORITY_MISSING';
    END IF;

    -- Require C1 to have been applied in this transaction.

    IF pg_catalog.has_function_privilege(
        'authenticated',
        v_legacy,
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'ZION_C4_C1_PRECONDITION_FAILED';
    END IF;

    -- All definitions must match the previously audited baseline.

    IF pg_catalog.md5(
        pg_catalog.pg_get_functiondef(v_registrar)
    ) IS DISTINCT FROM 'a7243f84bf2fb879b2c19659b1622068' THEN
        RAISE EXCEPTION 'ZION_C4_REGISTRAR_BASELINE_DRIFT';
    END IF;

    IF pg_catalog.md5(
        pg_catalog.pg_get_functiondef(v_recovery)
    ) IS DISTINCT FROM 'abc0e2bb1870efcfc4bc83ead1fc26fa' THEN
        RAISE EXCEPTION 'ZION_C4_RECOVERY_BASELINE_DRIFT';
    END IF;

    IF pg_catalog.md5(
        pg_catalog.pg_get_functiondef(v_canonical)
    ) IS DISTINCT FROM '71e711cd8221091fdcd373ccc731b98e' THEN
        RAISE EXCEPTION 'ZION_C4_CANONICAL_WRITER_BASELINE_DRIFT';
    END IF;

    IF pg_catalog.md5(
        pg_catalog.pg_get_functiondef(v_promotion)
    ) IS DISTINCT FROM '284bf4c1fe91fdda1f41cb1ab7a777f1' THEN
        RAISE EXCEPTION 'ZION_C4_PROMOTION_BASELINE_DRIFT';
    END IF;

    RAISE NOTICE 'ZION_C4|PASS|BASELINE_AUTHORITIES';

    -- =========================================
    -- C4-A: human evidence opportunity lock
    -- =========================================

    SELECT pg_catalog.to_jsonb(p) - 'prosrc'
      INTO v_metadata_before
      FROM pg_catalog.pg_proc p
     WHERE p.oid = v_registrar;

    v_before := pg_catalog.pg_get_functiondef(v_registrar);

    v_anchor := '  for update;';

    v_replacement := '  for no key update;';

    v_match_count :=
        (
            pg_catalog.length(v_before)
            -
            pg_catalog.length(
                pg_catalog.replace(
                    v_before,
                    v_anchor,
                    ''
                )
            )
        ) / pg_catalog.length(v_anchor);

    IF v_match_count <> 1 THEN
        RAISE EXCEPTION
            'ZION_C4_REGISTRAR_ANCHOR_MISMATCH';
    END IF;

    v_after := pg_catalog.replace(
        v_before,
        v_anchor,
        v_replacement
    );

    EXECUTE v_after;

    IF pg_catalog.pg_get_functiondef(v_registrar)
        IS DISTINCT FROM v_after THEN
        RAISE EXCEPTION
            'ZION_C4_REGISTRAR_DEFINITION_MISMATCH';
    END IF;

    SELECT pg_catalog.to_jsonb(p) - 'prosrc'
      INTO v_metadata_after
      FROM pg_catalog.pg_proc p
     WHERE p.oid = v_registrar;

    IF v_metadata_before
        IS DISTINCT FROM v_metadata_after THEN
        RAISE EXCEPTION
            'ZION_C4_REGISTRAR_METADATA_DRIFT';
    END IF;

    RAISE NOTICE
        'ZION_C4|PASS|REGISTRAR_NO_KEY_UPDATE';

    RAISE NOTICE
        'ZION_C4|PASS|REGISTRAR_METADATA_PRESERVED';

    -- =========================================
    -- C4-B: direct recovery fact try-lock
    -- =========================================

    SELECT pg_catalog.to_jsonb(p) - 'prosrc'
      INTO v_metadata_before
      FROM pg_catalog.pg_proc p
     WHERE p.oid = v_recovery;

    v_before := pg_catalog.pg_get_functiondef(v_recovery);

    v_anchor :=
        '  return query select * from public.write_commercial_opportunity_qualification_fact_by_system(';

    v_replacement := $recovery_patch$
  -- The recovery fence has already been validated.
  -- Never wait for the canonical fact advisory lock while
  -- holding the opportunity/conversation recovery locks.
  -- Preserve the canonical normalized fact identity.
  if p_organization_id is not null
     and p_store_id is not null
     and p_commercial_opportunity_id is not null
     and nullif(pg_catalog.btrim(coalesce(p_fact_key, '')), '') is not null then

    if not pg_catalog.pg_try_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'zion:p9:qfact:'
        || p_organization_id::text
        || ':' || p_store_id::text
        || ':' || p_commercial_opportunity_id::text
        || ':' || pg_catalog.btrim(p_fact_key),
        0
      )
    ) then
      raise exception using
        errcode = '55P03',
        message = 'P9_B11_RECOVERY_FACT_LOCK_BUSY';
    end if;

  end if;

  return query select * from public.write_commercial_opportunity_qualification_fact_by_system($recovery_patch$;

    v_match_count :=
        (
            pg_catalog.length(v_before)
            -
            pg_catalog.length(
                pg_catalog.replace(
                    v_before,
                    v_anchor,
                    ''
                )
            )
        ) / pg_catalog.length(v_anchor);

    IF v_match_count <> 1 THEN
        RAISE EXCEPTION
            'ZION_C4_RECOVERY_ANCHOR_MISMATCH';
    END IF;

    v_after := pg_catalog.replace(
        v_before,
        v_anchor,
        v_replacement
    );

    -- Confirm the recovery fence remains before the new
    -- nonblocking acquisition, and delegation remains after it.

    IF pg_catalog.strpos(
        v_after,
        'perform public.p9_10_4_d_assert_recovery_set_claim_authority('
    ) = 0

    OR pg_catalog.strpos(
        v_after,
        'perform public.p9_10_4_d_assert_recovery_set_claim_authority('
    ) >= pg_catalog.strpos(
        v_after,
        'pg_catalog.pg_try_advisory_xact_lock('
    )

    OR pg_catalog.strpos(
        v_after,
        'pg_catalog.pg_try_advisory_xact_lock('
    ) >= pg_catalog.strpos(
        v_after,
        'return query select * from public.write_commercial_opportunity_qualification_fact_by_system('
    ) THEN

        RAISE EXCEPTION
            'ZION_C4_RECOVERY_LOCK_ORDER_INVALID';

    END IF;

    EXECUTE v_after;

    IF pg_catalog.pg_get_functiondef(v_recovery)
        IS DISTINCT FROM v_after THEN
        RAISE EXCEPTION
            'ZION_C4_RECOVERY_DEFINITION_MISMATCH';
    END IF;

    SELECT pg_catalog.to_jsonb(p) - 'prosrc'
      INTO v_metadata_after
      FROM pg_catalog.pg_proc p
     WHERE p.oid = v_recovery;

    IF v_metadata_before
        IS DISTINCT FROM v_metadata_after THEN
        RAISE EXCEPTION
            'ZION_C4_RECOVERY_METADATA_DRIFT';
    END IF;

    RAISE NOTICE 'ZION_C4|PASS|RECOVERY_FACT_TRY_LOCK';

    RAISE NOTICE 'ZION_C4|PASS|RECOVERY_METADATA_PRESERVED';

    RAISE NOTICE 'ZION_C4|PASS|RECOVERY_FENCE_ORDER_PRESERVED';

    -- =========================================
    -- Protected authority postconditions
    -- =========================================

    IF pg_catalog.md5(
        pg_catalog.pg_get_functiondef(v_canonical)
    ) IS DISTINCT FROM '71e711cd8221091fdcd373ccc731b98e' THEN
        RAISE EXCEPTION
            'ZION_C4_CANONICAL_WRITER_CHANGED';
    END IF;

    IF pg_catalog.md5(
        pg_catalog.pg_get_functiondef(v_promotion)
    ) IS DISTINCT FROM '284bf4c1fe91fdda1f41cb1ab7a777f1' THEN
        RAISE EXCEPTION
            'ZION_C4_PROMOTION_CHANGED';
    END IF;

    RAISE NOTICE 'ZION_C4|PASS|CANONICAL_WRITER_PRESERVED';
    RAISE NOTICE 'ZION_C4|PASS|PROMOTION_PRESERVED';

    RAISE NOTICE
        'ZION_C4|REGISTRAR_NEW_MD5|%',
        pg_catalog.md5(
            pg_catalog.pg_get_functiondef(v_registrar)
        );

    RAISE NOTICE
        'ZION_C4|RECOVERY_NEW_MD5|%',
        pg_catalog.md5(
            pg_catalog.pg_get_functiondef(v_recovery)
        );

    RAISE NOTICE 'ZION_C4|PASS|CANDIDATE_STRUCTURAL_POSTCONDITIONS';

END;
$c4$;
