-- ZION-ADM | BLOCO 4 | 4.5-B.1
-- Security intelligence: recorded evidence only.
-- No security writers, enforcement or credential material.
-- Global non-store evidence is not replicated across stores.

CREATE FUNCTION public.read_zion_admin_security_snapshot_by_system(
    p_store_id uuid,
    p_start_date date,
    p_end_date_exclusive date,
    p_as_of timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $function$
DECLARE
    v_base jsonb;
    v_result jsonb;

    v_current_at timestamptz := statement_timestamp();

    v_period_lower timestamptz;
    v_period_upper timestamptz;

    v_global_period_window boolean;

    v_expected_store_count bigint;
BEGIN

    -- Existing authority validates scope, time zone,
    -- period boundaries and complete store inventory.

    v_base :=
        public.read_zion_admin_intelligence_snapshot_by_system(
            p_store_id,
            p_start_date,
            p_end_date_exclusive,
            ARRAY['diagnostic_occurrences']::text[],
            p_as_of
        );

    v_expected_store_count :=
        (v_base ->> 'eligibleStoreCount')::bigint;

    IF v_expected_store_count IS NULL
       OR v_expected_store_count < 0
       OR p_as_of IS NULL
       OR NOT isfinite(p_as_of)
       OR p_as_of > v_current_at
    THEN
        RAISE EXCEPTION
            'ZION_SECURITY_INVALID_BASE_AUTHORITY';
    END IF;

    IF p_start_date IS NOT NULL THEN
        v_period_lower :=
            p_start_date::timestamp
            AT TIME ZONE 'America/Sao_Paulo';
    END IF;

    v_period_upper := least(
        p_as_of,
        p_end_date_exclusive::timestamp
            AT TIME ZONE 'America/Sao_Paulo'
    );

    v_global_period_window :=
        v_period_lower IS NULL
        OR v_period_lower < v_period_upper;

    WITH

    -- Use exactly the store population and temporal
    -- boundaries returned by the central authority.

    windows AS MATERIALIZED (
        SELECT
            (cell.value ->> 'storeId')::uuid
                AS store_id,

            (cell.value ->> 'organizationId')::uuid
                AS organization_id,

            (cell.value ->> 'observedFrom')::timestamptz
                AS observed_from,

            (cell.value ->> 'observedUntil')::timestamptz
                AS observed_until,

            (
                (cell.value ->> 'observedFrom')::timestamptz
                <
                (cell.value ->> 'observedUntil')::timestamptz
            ) AS has_window,

            'store:' || (cell.value ->> 'storeId')
                AS bucket

        FROM jsonb_array_elements(
            v_base -> 'batches'
        ) AS batch(value)

        CROSS JOIN LATERAL jsonb_array_elements(
            batch.value -> 'cells'
        ) AS cell(value)
    ),

    -- Only event IDs, scope, event type, OTP reference
    -- and time are used. No OTP secret table is read.

    login_rows AS MATERIALIZED (
        SELECT
            e.id,
            e.store_id,
            e.otp_id,
            e.event_type,
            w.bucket

        FROM windows w

        JOIN public.store_login_events e
          ON e.store_id = w.store_id
         AND e.organization_id = w.organization_id

        WHERE w.has_window
          AND isfinite(e.created_at)
          AND e.created_at >= w.observed_from
          AND e.created_at < w.observed_until
    ),

    login_buckets AS (
        SELECT bucket FROM windows
        UNION ALL
        SELECT 'store_total'::text
    ),

    login_expanded AS (
        SELECT
            id, store_id, otp_id, event_type, bucket
        FROM login_rows

        UNION ALL

        SELECT
            id, store_id, otp_id, event_type,
            'store_total'::text
        FROM login_rows
    ),

    login_failed_references AS (
        SELECT
            bucket,
            store_id,
            otp_id

        FROM login_expanded

        WHERE otp_id IS NOT NULL
          AND event_type = 'otp_validate_failed'

        GROUP BY bucket, store_id, otp_id

        HAVING count(*) >= 2
    ),

    login_summary AS (
        SELECT
            b.bucket,

            jsonb_build_object(

                'eventRecords',
                    count(e.id),

                'requestOtpRecords',
                    count(*) FILTER (
                        WHERE e.event_type = 'request_otp'
                    ),

                'otpSentRecords',
                    count(*) FILTER (
                        WHERE e.event_type = 'otp_sent'
                    ),

                'otpValidateFailedRecords',
                    count(*) FILTER (
                        WHERE e.event_type = 'otp_validate_failed'
                    ),

                'otpValidateSucceededRecords',
                    count(*) FILTER (
                        WHERE e.event_type = 'otp_validate_succeeded'
                    ),

                'otpExpiredRecords',
                    count(*) FILTER (
                        WHERE e.event_type = 'otp_expired'
                    ),

                'otpBlockedRecords',
                    count(*) FILTER (
                        WHERE e.event_type = 'otp_blocked'
                    ),

                'resendBlockedRecords',
                    count(*) FILTER (
                        WHERE e.event_type = 'resend_blocked'
                    ),

                'otpResentRecords',
                    count(*) FILTER (
                        WHERE e.event_type = 'otp_resent'
                    ),

                'sessionStartedRecords',
                    count(*) FILTER (
                        WHERE e.event_type = 'login_session_started'
                    ),

                'sessionEndedRecords',
                    count(*) FILTER (
                        WHERE e.event_type = 'login_session_ended'
                    ),

                'otherEventRecords',
                    count(e.id) FILTER (
                        WHERE e.event_type IS NULL
                           OR e.event_type NOT IN (
                              'request_otp',
                              'otp_sent',
                              'otp_validate_failed',
                              'otp_validate_succeeded',
                              'otp_expired',
                              'otp_blocked',
                              'resend_blocked',
                              'otp_resent',
                              'login_session_started',
                              'login_session_ended'
                           )
                    ),

                'recordsWithOtpReference',
                    count(e.id) FILTER (
                        WHERE e.otp_id IS NOT NULL
                    ),

                'distinctScopedOtpReferences',
                    count(DISTINCT (e.store_id, e.otp_id))
                    FILTER (
                        WHERE e.otp_id IS NOT NULL
                    ),

                'repeatedFailedOtpReferenceGroups',
                    (
                        SELECT count(*)
                        FROM login_failed_references r
                        WHERE r.bucket = b.bucket
                    )

            ) AS counts

        FROM login_buckets b

        LEFT JOIN login_expanded e
          ON e.bucket = b.bucket

        GROUP BY b.bucket
    ),

    -- Store-attributed administrative evidence.
    -- Organization and store must match exactly.

    admin_store_rows AS MATERIALIZED (
        SELECT
            a.id,
            a.operation_id,
            a.action,
            a.outcome,
            w.bucket

        FROM windows w

        JOIN public.zion_admin_audit_events a
          ON a.store_id = w.store_id
         AND a.organization_id = w.organization_id

        WHERE w.has_window
          AND isfinite(a.created_at)
          AND a.created_at >= w.observed_from
          AND a.created_at < w.observed_until
    ),

    -- Non-store events are available only for a global
    -- request. They use the requested calendar window,
    -- not a fabricated store creation boundary.

    admin_nonstore_rows AS MATERIALIZED (
        SELECT
            a.id,
            a.operation_id,
            a.action,
            a.outcome,

            CASE
                WHEN a.store_id IS NOT NULL
                    THEN 'invalid_scope'

                WHEN a.organization_id IS NULL
                    THEN 'unattributed'

                WHEN o.id IS NOT NULL
                    THEN 'organization_only'

                ELSE 'invalid_scope'
            END AS bucket

        FROM public.zion_admin_audit_events a

        LEFT JOIN public.stores s
          ON s.id = a.store_id

        LEFT JOIN public.organizations o
          ON o.id = a.organization_id

        WHERE p_store_id IS NULL
          AND v_global_period_window

          AND isfinite(a.created_at)

          AND (
              v_period_lower IS NULL
              OR a.created_at >= v_period_lower
          )

          AND a.created_at < v_period_upper

          AND (
              a.store_id IS NULL
              OR s.id IS NULL
              OR s.organization_id
                    IS DISTINCT FROM a.organization_id
          )
    ),

    admin_buckets AS (
        SELECT bucket FROM windows

        UNION ALL
        SELECT 'store_total'::text

        UNION ALL
        SELECT 'organization_only'::text
        WHERE p_store_id IS NULL

        UNION ALL
        SELECT 'unattributed'::text
        WHERE p_store_id IS NULL

        UNION ALL
        SELECT 'invalid_scope'::text
        WHERE p_store_id IS NULL

        UNION ALL
        SELECT 'all_included'::text
        WHERE p_store_id IS NULL
    ),

    admin_expanded AS (
        SELECT * FROM admin_store_rows

        UNION ALL

        SELECT * FROM admin_nonstore_rows

        UNION ALL

        SELECT
            id,
            operation_id,
            action,
            outcome,
            'store_total'::text
        FROM admin_store_rows

        UNION ALL

        SELECT
            id,
            operation_id,
            action,
            outcome,
            'all_included'::text
        FROM admin_store_rows
        WHERE p_store_id IS NULL

        UNION ALL

        SELECT
            id,
            operation_id,
            action,
            outcome,
            'all_included'::text
        FROM admin_nonstore_rows
    ),

    admin_summary AS (
        SELECT
            b.bucket,

            jsonb_build_object(

                'eventRecords',
                    count(a.id),

                'distinctOperationIds',
                    count(DISTINCT a.operation_id),

                'startedRecords',
                    count(*) FILTER (
                        WHERE a.outcome = 'started'
                    ),

                'successRecords',
                    count(*) FILTER (
                        WHERE a.outcome = 'success'
                    ),

                'failedRecords',
                    count(*) FILTER (
                        WHERE a.outcome = 'failed'
                    ),

                'deniedRecords',
                    count(*) FILTER (
                        WHERE a.outcome = 'denied'
                    ),

                'otherOutcomeRecords',
                    count(a.id) FILTER (
                        WHERE a.outcome IS NULL
                           OR a.outcome NOT IN (
                               'started',
                               'success',
                               'failed',
                               'denied'
                           )
                    ),

                'accountCreatedSuccessRecords',
                    count(*) FILTER (
                        WHERE a.outcome = 'success'
                          AND a.action = 'account.create'
                    ),

                'firstAccessResendSuccessRecords',
                    count(*) FILTER (
                        WHERE a.outcome = 'success'
                          AND a.action =
                              'account.first_access_resend'
                    ),

                'accountAccessBlockSuccessRecords',
                    count(*) FILTER (
                        WHERE a.outcome = 'success'
                          AND a.action =
                              'account.access_block'
                    ),

                'accountAccessReactivateSuccessRecords',
                    count(*) FILTER (
                        WHERE a.outcome = 'success'
                          AND a.action =
                              'account.access_reactivate'
                    ),

                'storeSuspendSuccessRecords',
                    count(*) FILTER (
                        WHERE a.outcome = 'success'
                          AND a.action = 'store.suspend'
                    ),

                'storeReactivateSuccessRecords',
                    count(*) FILTER (
                        WHERE a.outcome = 'success'
                          AND a.action = 'store.reactivate'
                    ),

                'whatsappPinListSuccessRecords',
                    count(*) FILTER (
                        WHERE a.outcome = 'success'
                          AND a.action = 'whatsapp_pin.list'
                    ),

                'whatsappPinRevealSuccessRecords',
                    count(*) FILTER (
                        WHERE a.outcome = 'success'
                          AND a.action = 'whatsapp_pin.reveal'
                    ),

                'otherActionSuccessRecords',
                    count(a.id) FILTER (
                        WHERE a.outcome = 'success'
                          AND (
                              a.action IS NULL
                              OR a.action NOT IN (
                                  'account.create',
                                  'account.first_access_resend',
                                  'account.access_block',
                                  'account.access_reactivate',
                                  'store.suspend',
                                  'store.reactivate',
                                  'whatsapp_pin.list',
                                  'whatsapp_pin.reveal'
                              )
                          )
                    )

            ) AS counts

        FROM admin_buckets b

        LEFT JOIN admin_expanded a
          ON a.bucket = b.bucket

        GROUP BY b.bucket
    ),

    -- Memberships are organization-level records.
    -- Count each organization once regardless of the
    -- number of selected stores belonging to it.

    selected_organizations AS (
        SELECT
            organization_id,
            count(*) AS eligible_store_count

        FROM windows

        GROUP BY organization_id
    ),

    membership_counts AS (
        SELECT
            o.organization_id,
            o.eligible_store_count,

            count(m.id) FILTER (
                WHERE isfinite(m.created_at)
                  AND m.created_at <= v_current_at
            ) AS membership_records,

            count(m.id) FILTER (
                WHERE isfinite(m.created_at)
                  AND m.created_at <= v_current_at
                  AND m.is_active IS TRUE
            ) AS active_records,

            count(m.id) FILTER (
                WHERE isfinite(m.created_at)
                  AND m.created_at <= v_current_at
                  AND m.is_active IS FALSE
            ) AS inactive_records,

            count(m.id) FILTER (
                WHERE isfinite(m.created_at)
                  AND m.created_at <= v_current_at
                  AND m.is_active IS NULL
            ) AS unknown_state_records,

            count(m.id) FILTER (
                WHERE m.created_at IS NULL
                   OR NOT isfinite(m.created_at)
                   OR m.created_at > v_current_at
            ) AS excluded_timestamp_records

        FROM selected_organizations o

        LEFT JOIN public.memberships m
          ON m.organization_id = o.organization_id

        GROUP BY
            o.organization_id,
            o.eligible_store_count
    ),

    membership_result AS (
        SELECT jsonb_build_object(

            'eligibleOrganizationCount',
                count(*),

            'organizationsWithMembershipRecords',
                count(*) FILTER (
                    WHERE membership_records > 0
                ),

            'totals',
                jsonb_build_object(
                    'membershipRecords',
                        coalesce(sum(membership_records), 0),

                    'activeRecords',
                        coalesce(sum(active_records), 0),

                    'inactiveRecords',
                        coalesce(sum(inactive_records), 0),

                    'unknownStateRecords',
                        coalesce(sum(unknown_state_records), 0),

                    'excludedTimestampRecords',
                        coalesce(sum(excluded_timestamp_records), 0)
                ),

            'perOrganization',

                coalesce(
                    jsonb_agg(
                        jsonb_build_object(

                            'organizationId',
                                organization_id,

                            'eligibleStoreCount',
                                eligible_store_count,

                            'counts',
                                jsonb_build_object(

                                    'membershipRecords',
                                        membership_records,

                                    'activeRecords',
                                        active_records,

                                    'inactiveRecords',
                                        inactive_records,

                                    'unknownStateRecords',
                                        unknown_state_records,

                                    'excludedTimestampRecords',
                                        excluded_timestamp_records
                                )
                        )
                        ORDER BY organization_id
                    ),
                    '[]'::jsonb
                )

        ) AS data

        FROM membership_counts
    )

    SELECT jsonb_build_object(

        'schemaVersion', 1,

        'nucleusId', 'security',

        'base', v_base,

        'currentObservedAt', v_current_at,

        -- This global section contains store-scoped
        -- evidence only, not global administrative
        -- or organization-only audit records.

        'global',

            jsonb_build_object(

                'hasObservationWindow',

                    EXISTS (
                        SELECT 1
                        FROM windows
                        WHERE has_window
                    ),

                'login',

                    (
                        SELECT counts
                        FROM login_summary
                        WHERE bucket = 'store_total'
                    ),

                'administrativeAudit',

                    (
                        SELECT counts
                        FROM admin_summary
                        WHERE bucket = 'store_total'
                    )
            ),

        'perStore',

            (
                SELECT coalesce(
                    jsonb_agg(
                        jsonb_build_object(

                            'storeId',
                                w.store_id,

                            'organizationId',
                                w.organization_id,

                            'observedFrom',
                                w.observed_from,

                            'observedUntil',
                                w.observed_until,

                            'hasObservationWindow',
                                w.has_window,

                            'login',
                                l.counts,

                            'administrativeAudit',
                                a.counts
                        )
                        ORDER BY w.store_id
                    ),
                    '[]'::jsonb
                )

                FROM windows w

                JOIN login_summary l
                  ON l.bucket = w.bucket

                JOIN admin_summary a
                  ON a.bucket = w.bucket
            ),

        -- Never return organization-only or
        -- unattributed global audit evidence in
        -- an individual store request.

        'globalOnlyAudit',

            CASE
                WHEN p_store_id IS NULL THEN

                    jsonb_build_object(

                        'hasRequestedPeriodWindow',
                            v_global_period_window,

                        'organizationOnly',

                            (
                                SELECT counts
                                FROM admin_summary
                                WHERE bucket =
                                    'organization_only'
                            ),

                        'unattributed',

                            (
                                SELECT counts
                                FROM admin_summary
                                WHERE bucket =
                                    'unattributed'
                            ),

                        'invalidScope',

                            (
                                SELECT counts
                                FROM admin_summary
                                WHERE bucket =
                                    'invalid_scope'
                            ),

                        -- Distinct operation IDs are
                        -- counted directly over the union,
                        -- never summed across scope groups.

                        'allIncludedAdministrativeAudit',

                            (
                                SELECT counts
                                FROM admin_summary
                                WHERE bucket =
                                    'all_included'
                            )
                    )

                ELSE NULL::jsonb
            END,

        'organizationMemberships',

            (
                SELECT data
                FROM membership_result
            ),

        'deferredMetrics',

            (
                SELECT jsonb_object_agg(
                    item.metric_id,

                    jsonb_build_object(
                        'value', NULL,
                        'availability', 'unavailable',
                        'reason', item.reason
                    )
                )

                FROM (
                    VALUES

                    (
                        'securityIncidents',
                        'NO_CANONICAL_SECURITY_CLASSIFICATION'
                    ),

                    (
                        'securityIncidentSeverityDistribution',
                        'NO_CANONICAL_SECURITY_CLASSIFICATION'
                    ),

                    (
                        'confirmedCrossStoreViolations',
                        'P19A_SECURITY_AUTHORITY_PENDING'
                    ),

                    (
                        'unauthorizedAccessAttempts',
                        'NO_COMPLETE_ACCESS_DENIAL_TELEMETRY'
                    ),

                    (
                        'currentAuthenticationCoveragePercent',
                        'NO_VERIFIED_AUTHENTICATION_COVERAGE'
                    ),

                    (
                        'effectiveAccessViolations',
                        'P19A_SECURITY_AUTHORITY_PENDING'
                    ),

                    (
                        'rowLevelSecurityViolations',
                        'P19A_SECURITY_AUTHORITY_PENDING'
                    ),

                    (
                        'credentialExposureIncidents',
                        'NO_CANONICAL_CREDENTIAL_EXPOSURE_EVIDENCE'
                    )

                ) AS item(metric_id, reason)
            )

    )
    INTO v_result;

    IF v_result IS NULL
       OR jsonb_array_length(
           v_result -> 'perStore'
       ) <> v_expected_store_count

       OR (
           SELECT count(DISTINCT item.value ->> 'storeId')
           FROM jsonb_array_elements(
               v_result -> 'perStore'
           ) AS item(value)
       ) <> v_expected_store_count

    THEN
        RAISE EXCEPTION
            'ZION_SECURITY_STORE_POPULATION_MISMATCH';
    END IF;

    IF p_store_id IS NOT NULL
       AND v_result -> 'globalOnlyAudit' <> 'null'::jsonb
    THEN
        RAISE EXCEPTION
            'ZION_SECURITY_GLOBAL_EVIDENCE_SCOPE_VIOLATION';
    END IF;

    RETURN v_result;

END;
$function$;

ALTER FUNCTION public.read_zion_admin_security_snapshot_by_system(
    uuid,
    date,
    date,
    timestamptz
)
OWNER TO postgres;

REVOKE ALL ON FUNCTION public.read_zion_admin_security_snapshot_by_system(
    uuid,
    date,
    date,
    timestamptz
)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.read_zion_admin_security_snapshot_by_system(
    uuid,
    date,
    date,
    timestamptz
)
TO service_role;
