-- ZION-ADM | Block 4 | Nucleus 4.4
-- Independent commercial performance evidence.
-- This authority does not recognize completed sales.
-- Pending P9 commercial authorities remain unavailable.

CREATE FUNCTION public.read_zion_admin_commercial_performance_snapshot_by_system(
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
    v_current_at timestamptz := statement_timestamp();

    v_early_stages constant text[] := ARRAY[
        'novo_lead',
        'qualificacao',
        'orcamento',
        'visita_tecnica',
        'negociacao'
    ]::text[];

    v_zero_historical constant jsonb := '{
        "earlyStageTransitionEvents": 0,
        "opportunitiesWithEarlyTransitions": 0,
        "transitionsIntoNewLead": 0,
        "transitionsIntoQualification": 0,
        "transitionsIntoQuote": 0,
        "transitionsIntoTechnicalVisit": 0,
        "transitionsIntoNegotiation": 0,
        "humanLeadQuoteAcceptedOperations": 0,
        "humanLeadQuotesWithAcceptance": 0,
        "humanLeadQuoteVersionsWithAcceptance": 0,
        "contractRecordsCreated": 0
    }'::jsonb;

    v_zero_current constant jsonb := '{
        "opportunityRecords": 0,
        "newLeadStageRecords": 0,
        "qualificationStageRecords": 0,
        "quoteStageRecords": 0,
        "technicalVisitStageRecords": 0,
        "negotiationStageRecords": 0,
        "paymentClosingStageRecords": 0,
        "installationDeliveryStageRecords": 0,
        "postSaleStageRecords": 0,
        "lostStageRecords": 0,
        "concludedStageRecords": 0,
        "otherStageRecords": 0,
        "goalConfigurationRecords": 0,
        "goalEnabledRecords": 0,
        "goalDisabledRecords": 0,
        "goalEnabledValidAmountRecords": 0,
        "goalEnabledInvalidAmountRecords": 0,
        "goalEnabledValidAmountCents": 0
    }'::jsonb;

    v_per_store jsonb;
    v_global_historical jsonb;
    v_global_current jsonb;
    v_has_observation boolean;
    v_deferred jsonb;
    v_eligible_count integer;

BEGIN
    -- Canonical scope, period, clock and metric authority.
    -- No duplicate calculations for these five metrics.

    v_base :=
        public.read_zion_admin_intelligence_snapshot_by_system(
            p_store_id,
            p_start_date,
            p_end_date_exclusive,
            ARRAY[
                'leads_created',
                'opportunities_created',
                'quotes_created',
                'quotes_sent_recorded',
                'contracts_completed'
            ]::text[],
            p_as_of
        );

    IF v_base IS NULL
       OR v_base->>'schemaVersion' IS DISTINCT FROM '1'
       OR jsonb_typeof(v_base->'batches')
          IS DISTINCT FROM 'array'
    THEN
        RAISE EXCEPTION
            'COMMERCIAL_PERFORMANCE_BASE_INVALID';
    END IF;

    v_eligible_count :=
        (v_base->>'eligibleStoreCount')::integer;

    IF v_eligible_count IS NULL OR v_eligible_count < 0 THEN
        RAISE EXCEPTION
            'COMMERCIAL_PERFORMANCE_BASE_POPULATION_INVALID';
    END IF;

    WITH canonical_cells AS MATERIALIZED (
        SELECT
            (c.cell->>'storeId')::uuid AS store_id,
            (c.cell->>'organizationId')::uuid AS organization_id,

            (c.cell->>'observedFrom')::timestamptz
                AS observed_from,

            (c.cell->>'observedUntil')::timestamptz
                AS observed_until

        FROM jsonb_array_elements(
            v_base->'batches'
        ) AS b(batch)

        CROSS JOIN LATERAL jsonb_array_elements(
            b.batch->'cells'
        ) AS c(cell)
    ),
    scope_bounds AS MATERIALIZED (
        SELECT
            c.store_id,
            c.organization_id,
            s.created_at AS store_created_at,
            c.observed_from,
            c.observed_until,

            c.observed_from < c.observed_until
                AS has_observation_window

        FROM canonical_cells c

        JOIN public.stores s
          ON s.id = c.store_id
         AND s.organization_id = c.organization_id

        WHERE isfinite(s.created_at)
          AND s.created_at <= p_as_of
          AND isfinite(c.observed_from)
          AND isfinite(c.observed_until)
          AND (
              p_store_id IS NULL
              OR c.store_id = p_store_id
          )
    ),
    scoped_opportunities AS MATERIALIZED (
        SELECT
            o.id,
            o.organization_id,
            o.store_id,
            o.customer_id,
            o.stage,
            o.created_at

        FROM public.commercial_opportunities o

        JOIN scope_bounds b
          ON b.store_id = o.store_id
         AND b.organization_id = o.organization_id

        WHERE isfinite(o.created_at)
          AND o.created_at >= b.store_created_at
          AND o.created_at <= v_current_at
    ),
    scoped_quotes AS MATERIALIZED (
        SELECT
            q.id,
            q.organization_id,
            q.store_id,
            q.created_at

        FROM public.sales_quotes q

        JOIN scope_bounds b
          ON b.store_id = q.store_id
         AND b.organization_id = q.organization_id

        WHERE isfinite(q.created_at)
          AND q.created_at >= b.store_created_at
          AND q.created_at <= v_current_at
    ),
    evidence AS (
        SELECT
            b.store_id,
            b.organization_id,
            b.observed_from,
            b.observed_until,
            b.has_observation_window,

            jsonb_build_object(
                'earlyStageTransitionEvents',
                    transitions.recorded_events,

                'opportunitiesWithEarlyTransitions',
                    transitions.distinct_opportunities,

                'transitionsIntoNewLead',
                    transitions.into_new_lead,

                'transitionsIntoQualification',
                    transitions.into_qualification,

                'transitionsIntoQuote',
                    transitions.into_quote,

                'transitionsIntoTechnicalVisit',
                    transitions.into_technical_visit,

                'transitionsIntoNegotiation',
                    transitions.into_negotiation,

                'humanLeadQuoteAcceptedOperations',
                    sends.accepted_operations,

                'humanLeadQuotesWithAcceptance',
                    sends.distinct_quotes,

                'humanLeadQuoteVersionsWithAcceptance',
                    sends.distinct_versions,

                'contractRecordsCreated',
                    contracts.created_records
            ) AS historical,

            jsonb_build_object(
                'opportunityRecords',
                    stages.total_records,

                'newLeadStageRecords',
                    stages.new_lead,

                'qualificationStageRecords',
                    stages.qualification,

                'quoteStageRecords',
                    stages.quote,

                'technicalVisitStageRecords',
                    stages.technical_visit,

                'negotiationStageRecords',
                    stages.negotiation,

                'paymentClosingStageRecords',
                    stages.payment_closing,

                'installationDeliveryStageRecords',
                    stages.installation_delivery,

                'postSaleStageRecords',
                    stages.post_sale,

                'lostStageRecords',
                    stages.lost,

                'concludedStageRecords',
                    stages.concluded,

                'otherStageRecords',
                    stages.other_stage,

                'goalConfigurationRecords',
                    goals.configured,

                'goalEnabledRecords',
                    goals.enabled,

                'goalDisabledRecords',
                    goals.disabled,

                'goalEnabledValidAmountRecords',
                    goals.valid_amount,

                'goalEnabledInvalidAmountRecords',
                    goals.invalid_amount,

                'goalEnabledValidAmountCents',
                    goals.valid_amount_cents
            ) AS current_evidence

        FROM scope_bounds b

        -- Historical transitions.
        -- Only recorded transitions between early stages.
        -- No cycle reconstruction or sale recognition.

        CROSS JOIN LATERAL (
            SELECT
                count(*) AS recorded_events,

                count(DISTINCT o.id)
                    AS distinct_opportunities,

                count(*) FILTER (
                    WHERE e.new_stage = 'novo_lead'
                ) AS into_new_lead,

                count(*) FILTER (
                    WHERE e.new_stage = 'qualificacao'
                ) AS into_qualification,

                count(*) FILTER (
                    WHERE e.new_stage = 'orcamento'
                ) AS into_quote,

                count(*) FILTER (
                    WHERE e.new_stage = 'visita_tecnica'
                ) AS into_technical_visit,

                count(*) FILTER (
                    WHERE e.new_stage = 'negociacao'
                ) AS into_negotiation

            FROM public.commercial_opportunity_lifecycle_events e

            JOIN scoped_opportunities o
              ON o.id = e.commercial_opportunity_id
             AND o.organization_id = e.organization_id
             AND o.store_id = e.store_id
             AND o.customer_id = e.customer_id

            WHERE b.has_observation_window

              AND e.store_id = b.store_id
              AND e.organization_id = b.organization_id

              AND e.event_type = 'stage_transition'

              AND e.previous_stage = ANY(v_early_stages)
              AND e.new_stage = ANY(v_early_stages)
              AND e.previous_stage <> e.new_stage

              AND isfinite(e.created_at)
              AND e.created_at >= o.created_at

              AND e.created_at >= b.observed_from
              AND e.created_at < b.observed_until

        ) transitions

        -- Strict human quote send acceptance evidence.
        -- Acceptance is not delivery, customer receipt,
        -- proposal acceptance or completed sale.

        CROSS JOIN LATERAL (
            SELECT
                count(*) AS accepted_operations,

                count(DISTINCT q.id)
                    AS distinct_quotes,

                count(DISTINCT v.id)
                    AS distinct_versions

            FROM public.human_quote_send_operations h

            JOIN scoped_quotes q
              ON q.id = h.quote_id
             AND q.organization_id = h.organization_id
             AND q.store_id = h.store_id

            JOIN public.sales_quote_versions v
              ON v.id = h.quote_version_id
             AND v.quote_id = q.id
             AND v.organization_id = q.organization_id
             AND v.store_id = q.store_id

            WHERE b.has_observation_window

              AND h.store_id = b.store_id
              AND h.organization_id = b.organization_id

              AND h.recipient_kind = 'lead'
              AND h.recipient_lead_id IS NOT NULL

              AND h.status = 'accepted'

              AND nullif(
                  btrim(h.external_message_id), ''
              ) IS NOT NULL

              AND isfinite(h.created_at)
              AND h.created_at >= q.created_at

              AND isfinite(v.created_at)
              AND v.created_at >= q.created_at
              AND v.created_at <= h.created_at

              AND isfinite(h.provider_accepted_at)
              AND h.provider_accepted_at >= h.created_at

              AND h.provider_accepted_at >= b.observed_from
              AND h.provider_accepted_at < b.observed_until

        ) sends

        -- Historical contract creation records.
        -- No contract value is interpreted as revenue.

        CROSS JOIN LATERAL (
            SELECT count(*) AS created_records

            FROM public.sales_contracts c

            WHERE b.has_observation_window

              AND c.store_id = b.store_id
              AND c.organization_id = b.organization_id

              AND isfinite(c.created_at)
              AND c.created_at >= b.store_created_at
              AND c.created_at >= b.observed_from
              AND c.created_at < b.observed_until

        ) contracts

        -- Current stage projection, independent of the
        -- selected historical period.
        -- Stage labels do not establish sale completion.

        CROSS JOIN LATERAL (
            SELECT
                count(*) AS total_records,

                count(*) FILTER (
                    WHERE o.stage = 'novo_lead'
                ) AS new_lead,

                count(*) FILTER (
                    WHERE o.stage = 'qualificacao'
                ) AS qualification,

                count(*) FILTER (
                    WHERE o.stage = 'orcamento'
                ) AS quote,

                count(*) FILTER (
                    WHERE o.stage = 'visita_tecnica'
                ) AS technical_visit,

                count(*) FILTER (
                    WHERE o.stage = 'negociacao'
                ) AS negotiation,

                count(*) FILTER (
                    WHERE o.stage = 'fechamento_pagamento'
                ) AS payment_closing,

                count(*) FILTER (
                    WHERE o.stage = 'instalacao_entrega'
                ) AS installation_delivery,

                count(*) FILTER (
                    WHERE o.stage = 'pos_venda'
                ) AS post_sale,

                count(*) FILTER (
                    WHERE o.stage = 'perdido'
                ) AS lost,

                count(*) FILTER (
                    WHERE o.stage = 'concluido_sem_mais_acoes'
                ) AS concluded,

                count(*) FILTER (
                    WHERE o.stage IS NULL
                       OR o.stage NOT IN (
                           'novo_lead',
                           'qualificacao',
                           'orcamento',
                           'visita_tecnica',
                           'negociacao',
                           'fechamento_pagamento',
                           'instalacao_entrega',
                           'pos_venda',
                           'perdido',
                           'concluido_sem_mais_acoes'
                       )
                ) AS other_stage

            FROM scoped_opportunities o

            WHERE o.store_id = b.store_id
              AND o.organization_id = b.organization_id

        ) stages

        -- Current goal configuration only.
        -- No historical goal reconstruction or attainment.

        CROSS JOIN LATERAL (
            SELECT
                count(*) AS configured,

                count(*) FILTER (
                    WHERE g.monthly_goal_enabled IS TRUE
                ) AS enabled,

                count(*) FILTER (
                    WHERE g.monthly_goal_enabled IS FALSE
                ) AS disabled,

                count(*) FILTER (
                    WHERE g.monthly_goal_enabled IS TRUE
                      AND g.monthly_goal_amount_cents > 0
                ) AS valid_amount,

                count(*) FILTER (
                    WHERE g.monthly_goal_enabled IS TRUE
                      AND (
                          g.monthly_goal_amount_cents IS NULL
                          OR g.monthly_goal_amount_cents <= 0
                      )
                ) AS invalid_amount,

                coalesce(
                    sum(
                        g.monthly_goal_amount_cents::bigint
                    ) FILTER (
                        WHERE g.monthly_goal_enabled IS TRUE
                          AND g.monthly_goal_amount_cents > 0
                    ),
                    0
                ) AS valid_amount_cents

            FROM public.store_monthly_sales_goals g

            WHERE g.store_id = b.store_id
              AND g.organization_id = b.organization_id

              AND isfinite(g.created_at)
              AND g.created_at >= b.store_created_at
              AND g.created_at <= v_current_at

              AND isfinite(g.updated_at)
              AND g.updated_at >= g.created_at
              AND g.updated_at <= v_current_at

        ) goals
    )
    SELECT
        coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'storeId', e.store_id,
                    'organizationId', e.organization_id,
                    'observedFrom', e.observed_from,
                    'observedUntil', e.observed_until,

                    'hasObservationWindow',
                        e.has_observation_window,

                    'historical', e.historical,
                    'current', e.current_evidence
                )
                ORDER BY e.store_id
            ),
            '[]'::jsonb
        ),

        coalesce(
            bool_or(e.has_observation_window),
            false
        )

    INTO v_per_store, v_has_observation
    FROM evidence e;

    IF jsonb_array_length(v_per_store) <> v_eligible_count
       OR (
           SELECT count(DISTINCT s.value->>'storeId')
           FROM jsonb_array_elements(v_per_store) s(value)
       ) <> v_eligible_count
    THEN
        RAISE EXCEPTION
            'COMMERCIAL_PERFORMANCE_POPULATION_MISMATCH';
    END IF;

    -- Exact additive global aggregation.
    -- Zero templates preserve the structural contract
    -- even when there is no eligible store.
    -- Availability must be interpreted from population
    -- and observation flags, not from the raw zero alone.

    WITH values_to_sum AS (
        SELECT k.key, k.value::numeric AS amount
        FROM jsonb_each_text(v_zero_historical) k

        UNION ALL

        SELECT k.key, k.value::numeric
        FROM jsonb_array_elements(v_per_store) s(value)
        CROSS JOIN LATERAL
            jsonb_each_text(s.value->'historical') k
    ),
    totals AS (
        SELECT key, sum(amount) AS total
        FROM values_to_sum
        GROUP BY key
    )
    SELECT jsonb_object_agg(key, total)
    INTO v_global_historical
    FROM totals;

    WITH values_to_sum AS (
        SELECT k.key, k.value::numeric AS amount
        FROM jsonb_each_text(v_zero_current) k

        UNION ALL

        SELECT k.key, k.value::numeric
        FROM jsonb_array_elements(v_per_store) s(value)
        CROSS JOIN LATERAL
            jsonb_each_text(s.value->'current') k
    ),
    totals AS (
        SELECT key, sum(amount) AS total
        FROM values_to_sum
        GROUP BY key
    )
    SELECT jsonb_object_agg(key, total)
    INTO v_global_current
    FROM totals;

    -- Explicit P9 dependency boundary.
    -- No unsupported metric is represented as zero.

    SELECT jsonb_object_agg(
        metric_id,
        jsonb_build_object(
            'value', NULL::numeric,
            'availability', 'unavailable',
            'reason', 'P9_COMMERCIAL_AUTHORITY_PENDING'
        )
    )
    INTO v_deferred
    FROM unnest(ARRAY[
        'salesCompleted',
        'salesRevenueCents',
        'averageTicketCents',
        'commercialConversionRate',
        'opportunityReopenings',
        'newCommercialCycles',
        'confirmedPaymentCents',
        'reversedPaymentCents',
        'netPaymentCents',
        'settledPaymentObligations',
        'acceptedCommercialProposals',
        'completedInstallationsDeliveries',
        'postSalePerformance',
        'completedCommercialOpportunities',
        'commercialLossRate',
        'salesGoalAttainmentPercent'
    ]::text[]) AS d(metric_id);

    RETURN jsonb_build_object(
        'schemaVersion', 1,
        'nucleusId', 'commercial_performance',
        'base', v_base,
        'currentObservedAt', v_current_at,

        'global', jsonb_build_object(
            'hasObservationWindow', v_has_observation,
            'historical', v_global_historical,
            'current', v_global_current
        ),

        'perStore', v_per_store,
        'deferredMetrics', v_deferred
    );
END;
$function$;

ALTER FUNCTION public.read_zion_admin_commercial_performance_snapshot_by_system(
    uuid, date, date, timestamptz
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.read_zion_admin_commercial_performance_snapshot_by_system(
    uuid, date, date, timestamptz
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.read_zion_admin_commercial_performance_snapshot_by_system(
    uuid, date, date, timestamptz
) TO service_role;
