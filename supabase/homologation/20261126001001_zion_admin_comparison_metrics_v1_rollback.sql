BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '45s';

-- ZION-ADM Block 3: comparison metric reader.
-- Read-only aggregated data. No commercial writes.

CREATE FUNCTION public.read_zion_admin_comparison_metrics_by_system(
 p_cells jsonb,
 p_metric_ids text[],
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
 v_allowed CONSTANT text[] :=
  ARRAY['leads_created',
'opportunities_created',
'quotes_created',
'negotiation_opportunities',
'human_quote_customer_sends',
'payment_confirmed_cents',
'payment_reversed_cents',
'payment_net_cents',
'sales_ai_messages',
'sales_ai_conversations',
'customer_audio_messages',
'whatsapp_provider_accepted',
'whatsapp_delivered',
'whatsapp_read',
'ai_quotes_prepared',
'assistant_messages',
'assistant_incoming_messages',
'assistant_reports_generated',
'assistant_external_notifications_sent',
'operational_tasks_created',
'operational_tasks_resolved',
'whatsapp_events_received',
'appointments_created',
'technical_visit_records_created',
'installation_records_created',
'appointments_completion_recorded',
'diagnostic_occurrences',
'diagnostic_incidents',
'backend_occurrences',
'browser_occurrences',
'ai_diagnostic_occurrences',
'ai_runs_recorded',
'ai_runs_with_cost',
'ai_cost_usd',
'ai_tokens_total',
'quotes_sent_recorded',
'contracts_completed',
'settlement_satisfied_opportunities',
'settlement_reopened_opportunities',
'human_takeover_events',
'human_takeover_conversations',
'whatsapp_customer_messages_received',
'ai_runs_succeeded',
'ai_runs_failed',
'ai_execution_latency_ms',
'ai_execution_latency_samples',
'appointments_held',
'technical_visits_held',
'installations_held',
'appointments_held_with_followup',
'technical_visits_fully_completed',
'installations_fully_completed',
'assistant_external_notification_failures',
'whatsapp_diagnostic_occurrences',
'operational_diagnostic_occurrences',
'sales_completed',
'sales_revenue_cents',
'average_ticket_cents',
'commercial_conversion_rate',
'sales_ai_response_time_ms',
'sales_ai_execution_latency_ms',
'whatsapp_send_failures',
'historical_pending_tasks',
'ai_cost_per_service_usd'];

 v_cell jsonb;
 v_store uuid;
 v_org uuid;
 v_created timestamptz;
 v_start date;
 v_end date;
 v_today date;
 v_lower timestamptz;
 v_upper timestamptz;
 v_as_of timestamptz;
 v_partial boolean;
 v_group jsonb;
 v_values jsonb;
 v_selected jsonb;
 v_results jsonb := '[]'::jsonb;
BEGIN

 IF p_as_of IS NULL
 OR NOT isfinite(p_as_of)
 OR p_as_of > statement_timestamp()
 THEN
  RAISE EXCEPTION 'INVALID_COMPARISON_CLOCK'
   USING ERRCODE = '22023';
 END IF;

 v_as_of := p_as_of;
 v_today := (v_as_of AT TIME ZONE 'America/Sao_Paulo')::date;

 IF jsonb_typeof(p_cells) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'INVALID_COMPARISON_CELLS'
   USING ERRCODE = '22023';
 END IF;

 IF jsonb_array_length(p_cells) NOT BETWEEN 1 AND 50
 THEN
  RAISE EXCEPTION 'INVALID_COMPARISON_BATCH_SIZE'
   USING ERRCODE = '22023';
 END IF;

 IF p_metric_ids IS NULL
 OR coalesce(cardinality(p_metric_ids),0) = 0
 OR array_ndims(p_metric_ids) IS DISTINCT FROM 1
 OR cardinality(p_metric_ids) > cardinality(v_allowed)
 OR EXISTS (
  SELECT 1 FROM unnest(p_metric_ids) m(id)
  WHERE m.id IS NULL OR NOT (m.id = ANY(v_allowed))
 )
 OR (
  SELECT count(DISTINCT m.id)
  FROM unnest(p_metric_ids) m(id)
 ) <> cardinality(p_metric_ids)
 THEN
  RAISE EXCEPTION 'INVALID_COMPARISON_METRICS'
   USING ERRCODE = '22023';
 END IF;

 FOR v_cell IN
  SELECT value FROM jsonb_array_elements(p_cells)
 LOOP

  IF jsonb_typeof(v_cell) IS DISTINCT FROM 'object'
  THEN
   RAISE EXCEPTION 'INVALID_COMPARISON_CELL'
    USING ERRCODE = '22023';
  END IF;

  IF (
   SELECT count(*) FROM jsonb_object_keys(v_cell)
  ) <> 3
  OR jsonb_typeof(v_cell->'storeId') IS DISTINCT FROM 'string'
  OR jsonb_typeof(v_cell->'startDate') IS DISTINCT FROM 'string'
  OR jsonb_typeof(v_cell->'endDateExclusive') IS DISTINCT FROM 'string'
  OR (v_cell->>'storeId') !~
   '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  OR (v_cell->>'startDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  OR (v_cell->>'endDateExclusive') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  THEN
   RAISE EXCEPTION 'INVALID_COMPARISON_CELL'
    USING ERRCODE = '22023';
  END IF;

  BEGIN
   v_store := (v_cell->>'storeId')::uuid;
   v_start := (v_cell->>'startDate')::date;
   v_end := (v_cell->>'endDateExclusive')::date;
  EXCEPTION WHEN data_exception THEN
   RAISE EXCEPTION 'INVALID_COMPARISON_DATE_OR_STORE'
    USING ERRCODE = '22023';
  END;

  IF v_start >= v_end
  OR v_end > v_today + 1
  THEN
   RAISE EXCEPTION 'INVALID_COMPARISON_RANGE'
    USING ERRCODE = '22023';
  END IF;

  SELECT organization_id, created_at
  INTO v_org,v_created
  FROM public.stores
  WHERE id = v_store;

  IF NOT FOUND THEN
   RAISE EXCEPTION 'UNKNOWN_COMPARISON_STORE'
    USING ERRCODE = '22023';
  END IF;

  v_lower := greatest(
   v_start::timestamp AT TIME ZONE 'America/Sao_Paulo',
   v_created
  );

  v_upper := least(
   v_end::timestamp AT TIME ZONE 'America/Sao_Paulo',
   v_as_of
  );

  v_partial :=
   v_start < (v_created AT TIME ZONE 'America/Sao_Paulo')::date;

  v_values := '{}'::jsonb;

  IF v_upper <= v_lower THEN

   SELECT jsonb_object_agg(
    m.id,
    jsonb_build_object(
     'value',NULL,
     'availability','unavailable',
     'reason','NO_STORE_COVERAGE'
    )
   )
   INTO v_selected
   FROM unnest(p_metric_ids) m(id);

  ELSE

   
 IF p_metric_ids && ARRAY['leads_created']::text[]
 THEN
  SELECT jsonb_build_object(
   'leads_created', jsonb_build_object(
   'value',count(*) FILTER (WHERE TRUE),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.leads
  WHERE organization_id = v_org AND store_id = v_store
    AND created_at >= v_lower AND created_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['opportunities_created']::text[]
 THEN
  SELECT jsonb_build_object(
   'opportunities_created', jsonb_build_object(
   'value',count(*) FILTER (WHERE TRUE),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.commercial_opportunities
  WHERE organization_id = v_org AND store_id = v_store
    AND created_at >= v_lower AND created_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['quotes_created']::text[]
 THEN
  SELECT jsonb_build_object(
   'quotes_created', jsonb_build_object(
   'value',count(*) FILTER (WHERE TRUE),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.sales_quotes
  WHERE organization_id = v_org AND store_id = v_store
    AND created_at >= v_lower AND created_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['negotiation_opportunities']::text[]
 THEN
  SELECT jsonb_build_object(
   'negotiation_opportunities', jsonb_build_object(
   'value',count(DISTINCT commercial_opportunity_id) FILTER (WHERE event_type = 'stage_transition' AND new_stage = 'negociacao'),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.commercial_opportunity_lifecycle_events
  WHERE organization_id = v_org AND store_id = v_store
    AND created_at >= v_lower AND created_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['human_quote_customer_sends']::text[]
 THEN
  SELECT jsonb_build_object(
   'human_quote_customer_sends', jsonb_build_object(
   'value',count(*) FILTER (WHERE status = 'accepted' AND recipient_kind IN ('lead','phone')),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.human_quote_send_operations
  WHERE organization_id = v_org AND store_id = v_store
    AND provider_accepted_at >= v_lower AND provider_accepted_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['payment_confirmed_cents','payment_reversed_cents','payment_net_cents']::text[]
 THEN
  SELECT jsonb_build_object(
   'payment_confirmed_cents', jsonb_build_object(
   'value',coalesce(sum(amount_cents) FILTER (WHERE event_type = 'confirmation'),0),
   'availability','available',
   'reason',NULL
  ),
'payment_reversed_cents', jsonb_build_object(
   'value',coalesce(sum(amount_cents) FILTER (WHERE event_type = 'reversal'),0),
   'availability','available',
   'reason',NULL
  ),
'payment_net_cents', jsonb_build_object(
   'value',coalesce(sum(CASE WHEN event_type = 'confirmation' THEN amount_cents::bigint WHEN event_type = 'reversal' THEN -amount_cents::bigint ELSE 0 END),0),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.commercial_opportunity_payment_events
  WHERE organization_id = v_org AND store_id = v_store
    AND created_at >= v_lower AND created_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['sales_ai_messages','sales_ai_conversations','customer_audio_messages','whatsapp_provider_accepted','whatsapp_delivered','whatsapp_read']::text[]
 THEN
  SELECT jsonb_build_object(
   'sales_ai_messages', jsonb_build_object(
   'value',count(*) FILTER (WHERE created_at >= v_lower AND created_at < v_upper AND sender = 'ai' AND direction = 'outgoing'),
   'availability','available',
   'reason',NULL
  ),
'sales_ai_conversations', jsonb_build_object(
   'value',count(DISTINCT conversation_id) FILTER (WHERE created_at >= v_lower AND created_at < v_upper AND sender = 'ai' AND direction = 'outgoing'),
   'availability','available',
   'reason',NULL
  ),
'customer_audio_messages', jsonb_build_object(
   'value',count(*) FILTER (WHERE created_at >= v_lower AND created_at < v_upper AND sender = 'user' AND direction = 'incoming' AND message_type = 'audio'),
   'availability','available',
   'reason',NULL
  ),
'whatsapp_provider_accepted', jsonb_build_object(
   'value',count(*) FILTER (WHERE outbound_provider_accepted_at >= v_lower AND outbound_provider_accepted_at < v_upper AND direction = 'outgoing' AND metadata @> '{"send_external":true,"external_channel":"whatsapp"}'::jsonb),
   'availability','available',
   'reason',NULL
  ),
'whatsapp_delivered', jsonb_build_object(
   'value',count(*) FILTER (WHERE delivered_at >= v_lower AND delivered_at < v_upper AND direction = 'outgoing' AND metadata @> '{"send_external":true,"external_channel":"whatsapp"}'::jsonb),
   'availability','available',
   'reason',NULL
  ),
'whatsapp_read', jsonb_build_object(
   'value',count(*) FILTER (WHERE read_at >= v_lower AND read_at < v_upper AND direction = 'outgoing' AND metadata @> '{"send_external":true,"external_channel":"whatsapp"}'::jsonb),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.messages
  WHERE organization_id = v_org AND store_id = v_store
    AND (created_at >= v_lower AND created_at < v_upper OR outbound_provider_accepted_at >= v_lower AND outbound_provider_accepted_at < v_upper OR delivered_at >= v_lower AND delivered_at < v_upper OR read_at >= v_lower AND read_at < v_upper);

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['ai_quotes_prepared']::text[]
 THEN
  SELECT jsonb_build_object(
   'ai_quotes_prepared', jsonb_build_object(
   'value',count(*) FILTER (WHERE status = 'completed' AND quote_id IS NOT NULL),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.p19a_quote_preparation_operations
  WHERE organization_id = v_org AND store_id = v_store
    AND completed_at >= v_lower AND completed_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['assistant_messages','assistant_incoming_messages','assistant_reports_generated']::text[]
 THEN
  SELECT jsonb_build_object(
   'assistant_messages', jsonb_build_object(
   'value',count(*) FILTER (WHERE sender = 'assistant' AND direction = 'outgoing'),
   'availability','available',
   'reason',NULL
  ),
'assistant_incoming_messages', jsonb_build_object(
   'value',count(*) FILTER (WHERE sender_role = 'store_responsible' AND direction = 'incoming'),
   'availability','available',
   'reason',NULL
  ),
'assistant_reports_generated', jsonb_build_object(
   'value',count(*) FILTER (WHERE sender = 'assistant' AND message_type IN ('report_morning','report_evening')),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.store_assistant_messages
  WHERE organization_id = v_org AND store_id = v_store
    AND created_at >= v_lower AND created_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['assistant_external_notifications_sent']::text[]
 THEN
  SELECT jsonb_build_object(
   'assistant_external_notifications_sent', jsonb_build_object(
   'value',count(*) FILTER (WHERE TRUE),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.store_responsible_external_notifications
  WHERE organization_id = v_org AND store_id = v_store
    AND sent_at >= v_lower AND sent_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['operational_tasks_created','operational_tasks_resolved']::text[]
 THEN
  SELECT jsonb_build_object(
   'operational_tasks_created', jsonb_build_object(
   'value',count(*) FILTER (WHERE created_at >= v_lower AND created_at < v_upper),
   'availability','available',
   'reason',NULL
  ),
'operational_tasks_resolved', jsonb_build_object(
   'value',count(*) FILTER (WHERE resolved_at >= v_lower AND resolved_at < v_upper),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.store_assistant_operational_tasks
  WHERE organization_id = v_org AND store_id = v_store
    AND (created_at >= v_lower AND created_at < v_upper OR resolved_at >= v_lower AND resolved_at < v_upper);

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['whatsapp_events_received']::text[]
 THEN
  SELECT jsonb_build_object(
   'whatsapp_events_received', jsonb_build_object(
   'value',count(*) FILTER (WHERE provider = 'meta'),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.channel_whatsapp_inbox
  WHERE organization_id = v_org AND store_id = v_store
    AND received_at >= v_lower AND received_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['appointments_created','technical_visit_records_created','installation_records_created']::text[]
 THEN
  SELECT jsonb_build_object(
   'appointments_created', jsonb_build_object(
   'value',count(*) FILTER (WHERE TRUE),
   'availability','available',
   'reason',NULL
  ),
'technical_visit_records_created', jsonb_build_object(
   'value',count(*) FILTER (WHERE appointment_type = 'technical_visit'),
   'availability','available',
   'reason',NULL
  ),
'installation_records_created', jsonb_build_object(
   'value',count(*) FILTER (WHERE appointment_type = 'installation'),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.store_appointments
  WHERE organization_id = v_org AND store_id = v_store
    AND created_at >= v_lower AND created_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['appointments_completion_recorded']::text[]
 THEN
  SELECT jsonb_build_object(
   'appointments_completion_recorded', jsonb_build_object(
   'value',count(DISTINCT appointment_id) FILTER (WHERE completion_outcome = 'fully_completed'),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.store_appointment_completion_events
  WHERE organization_id = v_org AND store_id = v_store
    AND created_at >= v_lower AND created_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['diagnostic_occurrences','diagnostic_incidents','backend_occurrences','browser_occurrences','ai_diagnostic_occurrences']::text[]
 THEN
  SELECT jsonb_build_object(
   'diagnostic_occurrences', jsonb_build_object(
   'value',count(*) FILTER (WHERE TRUE),
   'availability','available',
   'reason',NULL
  ),
'diagnostic_incidents', jsonb_build_object(
   'value',count(DISTINCT o.incident_id) FILTER (WHERE TRUE),
   'availability','available',
   'reason',NULL
  ),
'backend_occurrences', jsonb_build_object(
   'value',count(*) FILTER (WHERE o.source_system = 'backend_api'),
   'availability','available',
   'reason',NULL
  ),
'browser_occurrences', jsonb_build_object(
   'value',count(*) FILTER (WHERE o.source_system = 'client_browser'),
   'availability','available',
   'reason',NULL
  ),
'ai_diagnostic_occurrences', jsonb_build_object(
   'value',count(*) FILTER (WHERE o.source_system = 'ai_runs'),
   'availability','available',
   'reason',NULL
  )
  )
  INTO v_group
  FROM public.zion_admin_diagnostic_occurrences o JOIN public.zion_admin_diagnostic_incidents i ON i.id = o.incident_id
  WHERE i.organization_id = v_org AND i.store_id = v_store AND i.scope = 'store'
    AND o.occurred_at >= v_lower AND o.occurred_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['ai_runs_recorded','ai_runs_with_cost','ai_cost_usd','ai_tokens_total']::text[]
 THEN
  SELECT jsonb_build_object(
   'ai_runs_recorded', jsonb_build_object(
   'value',count(*) FILTER (WHERE TRUE),
   'availability','available',
   'reason',NULL
  ),
'ai_runs_with_cost', jsonb_build_object(
   'value',count(*) FILTER (WHERE cost_usd IS NOT NULL AND cost_usd >= 0),
   'availability','available',
   'reason',NULL
  ),
'ai_cost_usd', jsonb_build_object(
   'value',sum(cost_usd) FILTER (WHERE cost_usd >= 0),
   'availability',
    CASE
     WHEN count(*) FILTER (WHERE cost_usd >= 0) = 0 THEN 'unavailable'
     WHEN count(*) FILTER (WHERE cost_usd >= 0) = count(*) THEN 'available'
     ELSE 'partial'
    END,
   'reason',
    CASE
     WHEN count(*) = 0 THEN 'NO_RUNS'
     WHEN count(*) FILTER (WHERE cost_usd >= 0) = 0 THEN 'NO_VALID_USAGE'
     WHEN count(*) FILTER (WHERE cost_usd >= 0) < count(*) THEN 'INCOMPLETE_USAGE'
     ELSE NULL
    END
 ),
'ai_tokens_total', jsonb_build_object(
   'value',sum(tokens_prompt::bigint + tokens_completion::bigint) FILTER (WHERE tokens_prompt >= 0 AND tokens_completion >= 0),
   'availability',
    CASE
     WHEN count(*) FILTER (WHERE tokens_prompt >= 0 AND tokens_completion >= 0) = 0 THEN 'unavailable'
     WHEN count(*) FILTER (WHERE tokens_prompt >= 0 AND tokens_completion >= 0) = count(*) THEN 'available'
     ELSE 'partial'
    END,
   'reason',
    CASE
     WHEN count(*) = 0 THEN 'NO_RUNS'
     WHEN count(*) FILTER (WHERE tokens_prompt >= 0 AND tokens_completion >= 0) = 0 THEN 'NO_VALID_USAGE'
     WHEN count(*) FILTER (WHERE tokens_prompt >= 0 AND tokens_completion >= 0) < count(*) THEN 'INCOMPLETE_USAGE'
     ELSE NULL
    END
 )
  )
  INTO v_group
  FROM public.ai_runs
  WHERE organization_id = v_org AND store_id = v_store
    AND created_at >= v_lower AND created_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 


 IF p_metric_ids && ARRAY['quotes_sent_recorded']::text[]
 THEN
  SELECT jsonb_build_object('quotes_sent_recorded', jsonb_build_object(
  'value',count(DISTINCT quote_id),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ))
  INTO v_group
  FROM (
  SELECT quote_id, sent_at AS event_at
  FROM public.sales_quote_versions
  WHERE organization_id = v_org
    AND store_id = v_store
    AND sent_at IS NOT NULL

  UNION ALL

  SELECT quote_id, provider_accepted_at
  FROM public.human_quote_send_operations
  WHERE organization_id = v_org
    AND store_id = v_store
    AND status = 'accepted'
    AND recipient_kind IN ('lead','phone')
 ) q
  WHERE TRUE
    AND event_at >= v_lower AND event_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['contracts_completed']::text[]
 THEN
  SELECT jsonb_build_object('contracts_completed', jsonb_build_object(
  'value',count(*),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ))
  INTO v_group
  FROM public.sales_contracts
  WHERE organization_id = v_org AND store_id = v_store
    AND completed_at >= v_lower AND completed_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['settlement_satisfied_opportunities','settlement_reopened_opportunities']::text[]
 THEN
  SELECT jsonb_build_object('settlement_satisfied_opportunities', jsonb_build_object(
  'value',count(DISTINCT commercial_opportunity_id) FILTER (WHERE settlement_state = 'satisfied'),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ),
'settlement_reopened_opportunities', jsonb_build_object(
  'value',count(DISTINCT commercial_opportunity_id) FILTER (WHERE settlement_state = 'reopened'),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ))
  INTO v_group
  FROM public.commercial_opportunity_payment_settlement_events
  WHERE organization_id = v_org AND store_id = v_store
    AND created_at >= v_lower AND created_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['human_takeover_events','human_takeover_conversations']::text[]
 THEN
  SELECT jsonb_build_object('human_takeover_events', jsonb_build_object(
  'value',count(*) FILTER (WHERE to_state = 'humano_assumiu' AND from_state IS DISTINCT FROM to_state AND actor_type = 'human'),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ),
'human_takeover_conversations', jsonb_build_object(
  'value',count(DISTINCT conversation_id) FILTER (WHERE to_state = 'humano_assumiu' AND from_state IS DISTINCT FROM to_state AND actor_type = 'human'),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ))
  INTO v_group
  FROM public.state_transition_log
  WHERE organization_id = v_org AND store_id = v_store
    AND created_at >= v_lower AND created_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['whatsapp_customer_messages_received']::text[]
 THEN
  SELECT jsonb_build_object('whatsapp_customer_messages_received', jsonb_build_object(
  'value',count(*) FILTER (
    WHERE direction = 'incoming'
      AND sender = 'user'
      AND nullif(btrim(external_message_id),'') IS NOT NULL
      AND metadata->>'source' = 'meta_whatsapp_webhook'
      AND metadata->>'channel' = 'whatsapp'
   ),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ))
  INTO v_group
  FROM public.messages
  WHERE organization_id = v_org AND store_id = v_store
    AND created_at >= v_lower AND created_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['whatsapp_provider_accepted']::text[]
 THEN
  SELECT jsonb_build_object('whatsapp_provider_accepted', jsonb_build_object(
  'value',count(DISTINCT external_message_id),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ))
  INTO v_group
  FROM (
  SELECT external_message_id,
         outbound_provider_accepted_at AS event_at
  FROM public.messages
  WHERE organization_id = v_org
    AND store_id = v_store
    AND direction = 'outgoing'
    AND metadata->>'external_channel' = 'whatsapp'
    AND nullif(btrim(external_message_id),'') IS NOT NULL

  UNION ALL

  SELECT external_message_id,provider_accepted_at
  FROM public.human_quote_send_operations
  WHERE organization_id = v_org
    AND store_id = v_store
    AND status = 'accepted'
    AND recipient_kind IN ('lead','phone')
    AND external_message_id IS NOT NULL
 ) w
  WHERE TRUE
    AND event_at >= v_lower AND event_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['whatsapp_delivered','whatsapp_read']::text[]
 THEN
  SELECT jsonb_build_object('whatsapp_delivered', jsonb_build_object(
  'value',count(*) FILTER (
    WHERE delivered_at >= v_lower AND delivered_at < v_upper
      AND direction = 'outgoing'
      AND external_message_id IS NOT NULL
      AND metadata->>'external_channel' = 'whatsapp'
   ),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ),
'whatsapp_read', jsonb_build_object(
  'value',count(*) FILTER (
    WHERE read_at >= v_lower AND read_at < v_upper
      AND direction = 'outgoing'
      AND external_message_id IS NOT NULL
      AND metadata->>'external_channel' = 'whatsapp'
   ),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ))
  INTO v_group
  FROM public.messages
  WHERE organization_id = v_org AND store_id = v_store
    AND (delivered_at >= v_lower AND delivered_at < v_upper OR read_at >= v_lower AND read_at < v_upper);

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['ai_runs_succeeded','ai_runs_failed','ai_execution_latency_ms','ai_execution_latency_samples']::text[]
 THEN
  SELECT jsonb_build_object('ai_runs_succeeded', jsonb_build_object(
  'value',count(*) FILTER (WHERE status = 'succeeded'),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ),
'ai_runs_failed', jsonb_build_object(
  'value',count(*) FILTER (WHERE status = 'failed'),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ),
'ai_execution_latency_ms', 
   jsonb_build_object(
    'value',avg(latency_ms) FILTER (
     WHERE status = 'succeeded' AND latency_ms >= 0
    ),
    'availability',
    CASE
     WHEN count(*) FILTER (
      WHERE status = 'succeeded' AND latency_ms >= 0
     ) = 0 THEN 'unavailable'
     WHEN count(*) FILTER (
      WHERE status = 'succeeded' AND latency_ms >= 0
     ) < count(*) FILTER (
      WHERE status = 'succeeded'
     ) THEN 'partial'
     ELSE 'available'
    END,
    'reason','EXECUTION_LATENCY_NOT_CUSTOMER_RESPONSE'
   ),
'ai_execution_latency_samples', jsonb_build_object(
  'value',count(*) FILTER (
    WHERE status = 'succeeded' AND latency_ms >= 0
   ),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ))
  INTO v_group
  FROM public.ai_runs
  WHERE organization_id = v_org AND store_id = v_store
    AND finished_at >= v_lower AND finished_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['appointments_held','technical_visits_held','installations_held','appointments_held_with_followup','technical_visits_fully_completed','installations_fully_completed']::text[]
 THEN
  SELECT jsonb_build_object('appointments_held', jsonb_build_object(
  'value',count(*) FILTER (WHERE event_number = 1),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ),
'technical_visits_held', jsonb_build_object(
  'value',count(*) FILTER (
    WHERE event_number = 1
      AND appointment_type_snapshot = 'technical_visit'
   ),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ),
'installations_held', jsonb_build_object(
  'value',count(*) FILTER (
    WHERE event_number = 1
      AND appointment_type_snapshot = 'installation'
   ),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ),
'appointments_held_with_followup', jsonb_build_object(
  'value',count(*) FILTER (
    WHERE event_number = 1
      AND completion_outcome = 'needs_followup'
   ),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ),
'technical_visits_fully_completed', jsonb_build_object(
  'value',count(DISTINCT appointment_id) FILTER (
    WHERE completion_outcome = 'fully_completed'
      AND appointment_type_snapshot = 'technical_visit'
   ),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ),
'installations_fully_completed', jsonb_build_object(
  'value',count(DISTINCT appointment_id) FILTER (
    WHERE completion_outcome = 'fully_completed'
      AND appointment_type_snapshot = 'installation'
   ),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ))
  INTO v_group
  FROM public.store_appointment_completion_events
  WHERE organization_id = v_org AND store_id = v_store
    AND created_at >= v_lower AND created_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['assistant_external_notification_failures']::text[]
 THEN
  SELECT jsonb_build_object('assistant_external_notification_failures', jsonb_build_object(
  'value',count(*),
  'availability','available',
  'reason','RECORDED_DATA_ONLY'
 ))
  INTO v_group
  FROM public.store_responsible_external_notifications
  WHERE organization_id = v_org AND store_id = v_store
    AND failed_at >= v_lower AND failed_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 

 IF p_metric_ids && ARRAY['whatsapp_diagnostic_occurrences','operational_diagnostic_occurrences']::text[]
 THEN
  SELECT jsonb_build_object('whatsapp_diagnostic_occurrences', jsonb_build_object(
  'value',count(*) FILTER (
    WHERE o.source_system = 'channel_whatsapp_inbox'
   ),
  'availability','available',
  'reason','CAPTURED_INCIDENTS_ONLY'
 ),
'operational_diagnostic_occurrences', jsonb_build_object(
  'value',count(*) FILTER (
    WHERE o.source_system IN (
     'channel_whatsapp_inbox',
     'ai_run_queue',
     'ai_sales_action_queue'
    )
   ),
  'availability','available',
  'reason','CAPTURED_INCIDENTS_ONLY'
 ))
  INTO v_group
  FROM public.zion_admin_diagnostic_occurrences o JOIN public.zion_admin_diagnostic_incidents i ON i.id = o.incident_id
  WHERE i.organization_id = v_org AND i.store_id = v_store AND i.scope = 'store'
    AND o.occurred_at >= v_lower AND o.occurred_at < v_upper;

  v_values := v_values || v_group;
 END IF;
 
 v_values := v_values || jsonb_build_object(
'sales_completed', jsonb_build_object(
  'value',NULL,
  'availability','unavailable',
  'reason','NO_CANONICAL_SALES_AUTHORITY'
 ),
'sales_revenue_cents', jsonb_build_object(
  'value',NULL,
  'availability','unavailable',
  'reason','NO_CANONICAL_SALES_AUTHORITY'
 ),
'average_ticket_cents', jsonb_build_object(
  'value',NULL,
  'availability','unavailable',
  'reason','NO_CANONICAL_SALES_AUTHORITY'
 ),
'commercial_conversion_rate', jsonb_build_object(
  'value',NULL,
  'availability','unavailable',
  'reason','NO_CANONICAL_SALES_COHORT'
 ),
'sales_ai_response_time_ms', jsonb_build_object(
  'value',NULL,
  'availability','unavailable',
  'reason','NO_RELIABLE_RESPONSE_CORRELATION'
 ),
'sales_ai_execution_latency_ms', jsonb_build_object(
  'value',NULL,
  'availability','unavailable',
  'reason','NO_CONFIRMED_RUN_CLASSIFICATION'
 ),
'whatsapp_send_failures', jsonb_build_object(
  'value',NULL,
  'availability','unavailable',
  'reason','NO_COMPLETE_HISTORICAL_FAILURE_AUTHORITY'
 ),
'historical_pending_tasks', jsonb_build_object(
  'value',NULL,
  'availability','unavailable',
  'reason','NO_COMPLETE_HISTORICAL_TASK_STATE'
 ),
'ai_cost_per_service_usd', jsonb_build_object(
  'value',NULL,
  'availability','unavailable',
  'reason','NO_CONFIRMED_SERVICE_COST_ATTRIBUTION'
 )
 );

 IF p_metric_ids && ARRAY[
  'payment_confirmed_cents','payment_reversed_cents','payment_net_cents'
 ]::text[]
 AND NOT EXISTS (
  SELECT 1
  FROM public.commercial_opportunity_payment_events
  WHERE organization_id = v_org
    AND store_id = v_store
    AND created_at < v_as_of
 )
 THEN
  v_values := v_values || jsonb_build_object(
   'payment_confirmed_cents', jsonb_build_object(
  'value',NULL,
  'availability','unavailable',
  'reason','NO_RECORDED_PAYMENT_HISTORY'
 ),
'payment_reversed_cents', jsonb_build_object(
  'value',NULL,
  'availability','unavailable',
  'reason','NO_RECORDED_PAYMENT_HISTORY'
 ),
'payment_net_cents', jsonb_build_object(
  'value',NULL,
  'availability','unavailable',
  'reason','NO_RECORDED_PAYMENT_HISTORY'
 )
  );
 END IF;

 SELECT coalesce(jsonb_object_agg(
  e.key,
  e.value || jsonb_build_object(
   'reason','CAPTURED_INCIDENTS_ONLY'
  )
 ), '{}'::jsonb)
 INTO v_group
 FROM jsonb_each(v_values) e
 WHERE e.key IN ('diagnostic_occurrences','diagnostic_incidents','backend_occurrences','browser_occurrences','ai_diagnostic_occurrences');

 v_values := v_values || v_group;

 IF v_values ? 'operational_tasks_resolved' THEN
  v_values := jsonb_set(
   v_values,
   '{operational_tasks_resolved}',
   (v_values->'operational_tasks_resolved') ||
   jsonb_build_object(
    'availability','partial',
    'reason','MUTABLE_RESOLUTION_TIMESTAMP'
   )
  );
 END IF;

   SELECT jsonb_object_agg(
    e.key,
    CASE
     WHEN v_partial
      AND e.value->>'availability' = 'available'
     THEN e.value || jsonb_build_object(
      'availability','partial',
      'reason','PERIOD_BEFORE_STORE_CREATION'
     )
     ELSE e.value
    END
   )
   INTO v_selected
   FROM jsonb_each(v_values) e
   WHERE e.key = ANY(p_metric_ids);

   IF v_selected IS NULL OR (
    SELECT count(*)
    FROM jsonb_object_keys(v_selected)
   ) <> cardinality(p_metric_ids)
   THEN
    RAISE EXCEPTION 'COMPARISON_PROJECTION_INCOMPLETE';
   END IF;

  END IF;

  v_results := v_results || jsonb_build_array(
   jsonb_build_object(
    'storeId',v_store,
    'organizationId',v_org,
    'startDate',v_start,
    'endDateExclusive',v_end,
    'observedFrom',v_lower,
    'observedUntil',v_upper,
    'metrics',v_selected
   )
  );

 END LOOP;

 RETURN jsonb_build_object(
  'schemaVersion',1,
  'timezone','America/Sao_Paulo',
  'asOf',v_as_of,
  'cells',v_results
 );

END;
$function$;

ALTER FUNCTION public.read_zion_admin_comparison_metrics_by_system(
 jsonb,text[],timestamptz
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.read_zion_admin_comparison_metrics_by_system(
 jsonb,text[],timestamptz
) FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION public.read_zion_admin_comparison_metrics_by_system(
 jsonb,text[],timestamptz
) TO service_role;


DO $proof$
DECLARE
 v_now timestamptz := statement_timestamp();
 v_store uuid;
 v_org uuid;
 v_created timestamptz;
 v_start date;
 v_today date;
 v_end date;
 v_cells jsonb;
 v_result jsonb;
 v_expected bigint;
 v_oid oid;
BEGIN

 v_oid := to_regprocedure(
  'public.read_zion_admin_comparison_metrics_by_system(jsonb,text[],timestamptz)'
 );

 IF v_oid IS NULL THEN
  RAISE EXCEPTION 'FUNCTION_MISSING';
 END IF;

 IF NOT has_function_privilege('service_role',v_oid,'EXECUTE')
 OR has_function_privilege('anon',v_oid,'EXECUTE')
 OR has_function_privilege('authenticated',v_oid,'EXECUTE')
 OR EXISTS (
  SELECT 1
  FROM pg_proc p,
  aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  WHERE p.oid = v_oid
  AND a.grantee = 0
  AND a.privilege_type = 'EXECUTE'
 )
 THEN
  RAISE EXCEPTION 'ACL_PROOF_FAILED';
 END IF;

 SELECT s.id,s.organization_id,s.created_at
 INTO v_store,v_org,v_created
 FROM public.stores s
 WHERE s.created_at < v_now
 ORDER BY s.created_at,s.id
 LIMIT 1;

 IF NOT FOUND THEN
  RAISE EXCEPTION 'NO_STORE_FOR_PROOF';
 END IF;

 v_today := (v_now AT TIME ZONE 'America/Sao_Paulo')::date;
 v_start := greatest(
  v_today - 29,
  (v_created AT TIME ZONE 'America/Sao_Paulo')::date
 );
 v_end := v_today + 1;

 v_cells := jsonb_build_array(
  jsonb_build_object(
   'storeId',v_store,
   'startDate',v_start,
   'endDateExclusive',v_end
  )
 );

 v_result :=
  public.read_zion_admin_comparison_metrics_by_system(
   v_cells,
   ARRAY['leads_created','opportunities_created','quotes_created','negotiation_opportunities','human_quote_customer_sends','payment_confirmed_cents','payment_reversed_cents','payment_net_cents','sales_ai_messages','sales_ai_conversations','customer_audio_messages','whatsapp_provider_accepted','whatsapp_delivered','whatsapp_read','ai_quotes_prepared','assistant_messages','assistant_incoming_messages','assistant_reports_generated','assistant_external_notifications_sent','operational_tasks_created','operational_tasks_resolved','whatsapp_events_received','appointments_created','technical_visit_records_created','installation_records_created','appointments_completion_recorded','diagnostic_occurrences','diagnostic_incidents','backend_occurrences','browser_occurrences','ai_diagnostic_occurrences','ai_runs_recorded','ai_runs_with_cost','ai_cost_usd','ai_tokens_total','quotes_sent_recorded','contracts_completed','settlement_satisfied_opportunities','settlement_reopened_opportunities','human_takeover_events','human_takeover_conversations','whatsapp_customer_messages_received','ai_runs_succeeded','ai_runs_failed','ai_execution_latency_ms','ai_execution_latency_samples','appointments_held','technical_visits_held','installations_held','appointments_held_with_followup','technical_visits_fully_completed','installations_fully_completed','assistant_external_notification_failures','whatsapp_diagnostic_occurrences','operational_diagnostic_occurrences','sales_completed','sales_revenue_cents','average_ticket_cents','commercial_conversion_rate','sales_ai_response_time_ms','sales_ai_execution_latency_ms','whatsapp_send_failures','historical_pending_tasks','ai_cost_per_service_usd']::text[],
   v_now
  );

 IF (v_result->>'schemaVersion')::int <> 1
 OR jsonb_array_length(v_result->'cells') <> 1
 OR (
  SELECT count(*)
  FROM jsonb_object_keys(
   v_result #> '{cells,0,metrics}'
  )
 ) <> 64
 THEN
  RAISE EXCEPTION 'FULL_PROJECTION_FAILED';
 END IF;

 SELECT count(*)
 INTO v_expected
 FROM public.leads
 WHERE organization_id = v_org
 AND store_id = v_store
 AND created_at >= greatest(
  v_start::timestamp AT TIME ZONE 'America/Sao_Paulo',
  v_created
 )
 AND created_at < v_now;

 IF (
  v_result #>> '{cells,0,metrics,leads_created,value}'
 )::bigint IS DISTINCT FROM v_expected
 THEN
  RAISE EXCEPTION 'LEAD_COUNT_MISMATCH';
 END IF;

 v_result :=
  public.read_zion_admin_comparison_metrics_by_system(
   v_cells || v_cells,
   ARRAY['leads_created'],
   v_now
  );

 IF jsonb_array_length(v_result->'cells') <> 2
 OR v_result #> '{cells,0,metrics}'
 IS DISTINCT FROM v_result #> '{cells,1,metrics}'
 OR (
  SELECT count(*)
  FROM jsonb_object_keys(v_result #> '{cells,0,metrics}')
 ) <> 1
 THEN
  RAISE EXCEPTION 'BATCH_OR_SELECTION_FAILED';
 END IF;

 BEGIN
  PERFORM public.read_zion_admin_comparison_metrics_by_system(
   v_cells,
   ARRAY['unknown_metric'],
   v_now
  );
  RAISE EXCEPTION 'UNKNOWN_METRIC_ACCEPTED';
 EXCEPTION WHEN SQLSTATE '22023' THEN
  NULL;
 END;

 BEGIN
  PERFORM public.read_zion_admin_comparison_metrics_by_system(
   '[]'::jsonb,
   ARRAY['leads_created'],
   v_now
  );
  RAISE EXCEPTION 'EMPTY_BATCH_ACCEPTED';
 EXCEPTION WHEN SQLSTATE '22023' THEN
  NULL;
 END;

 BEGIN
  PERFORM public.read_zion_admin_comparison_metrics_by_system(
   v_cells,
   ARRAY['leads_created','leads_created'],
   v_now
  );
  RAISE EXCEPTION 'DUPLICATE_METRIC_ACCEPTED';
 EXCEPTION WHEN SQLSTATE '22023' THEN
  NULL;
 END;

END;
$proof$;


DO $extended_proof$
DECLARE
 v_now timestamptz := statement_timestamp();
 v_today date;
 v_cell jsonb;
 v_cells jsonb;
 v_result jsonb;
 v_row jsonb;
 v_store uuid;
 v_org uuid;
 v_lower timestamptz;
 v_upper timestamptz;
 v_expected bigint;
 v_checked integer := 0;
BEGIN

 v_today :=
  (v_now AT TIME ZONE 'America/Sao_Paulo')::date;

 SELECT jsonb_agg(
  jsonb_build_object(
   'storeId',s.id,
   'startDate',
      (s.created_at AT TIME ZONE 'America/Sao_Paulo')::date,
   'endDateExclusive',v_today+1
  )
 )
 INTO v_cells
 FROM (
  SELECT id,created_at
  FROM public.stores
  WHERE created_at < v_now
  ORDER BY id
  LIMIT 50
 ) s;

 IF v_cells IS NULL THEN
  RAISE EXCEPTION 'NO_STORES_FOR_EXTENDED_PROOF';
 END IF;

 v_result :=
  public.read_zion_admin_comparison_metrics_by_system(
   v_cells,
   ARRAY['leads_created','opportunities_created','quotes_created','negotiation_opportunities','human_quote_customer_sends','payment_confirmed_cents','payment_reversed_cents','payment_net_cents','sales_ai_messages','sales_ai_conversations','customer_audio_messages','whatsapp_provider_accepted','whatsapp_delivered','whatsapp_read','ai_quotes_prepared','assistant_messages','assistant_incoming_messages','assistant_reports_generated','assistant_external_notifications_sent','operational_tasks_created','operational_tasks_resolved','whatsapp_events_received','appointments_created','technical_visit_records_created','installation_records_created','appointments_completion_recorded','diagnostic_occurrences','diagnostic_incidents','backend_occurrences','browser_occurrences','ai_diagnostic_occurrences','ai_runs_recorded','ai_runs_with_cost','ai_cost_usd','ai_tokens_total','quotes_sent_recorded','contracts_completed','settlement_satisfied_opportunities','settlement_reopened_opportunities','human_takeover_events','human_takeover_conversations','whatsapp_customer_messages_received','ai_runs_succeeded','ai_runs_failed','ai_execution_latency_ms','ai_execution_latency_samples','appointments_held','technical_visits_held','installations_held','appointments_held_with_followup','technical_visits_fully_completed','installations_fully_completed','assistant_external_notification_failures','whatsapp_diagnostic_occurrences','operational_diagnostic_occurrences','sales_completed','sales_revenue_cents','average_ticket_cents','commercial_conversion_rate','sales_ai_response_time_ms','sales_ai_execution_latency_ms','whatsapp_send_failures','historical_pending_tasks','ai_cost_per_service_usd']::text[],
   v_now
  );

 IF jsonb_array_length(v_result->'cells')
 IS DISTINCT FROM jsonb_array_length(v_cells)
 THEN
  RAISE EXCEPTION 'MULTI_STORE_PROJECTION_FAILED';
 END IF;

 FOR v_row IN
  SELECT value
  FROM jsonb_array_elements(v_result->'cells')
 LOOP

  v_store := (v_row->>'storeId')::uuid;
  v_org := (v_row->>'organizationId')::uuid;
  v_lower := (v_row->>'observedFrom')::timestamptz;
  v_upper := (v_row->>'observedUntil')::timestamptz;

  IF NOT EXISTS (
   SELECT 1 FROM public.stores
   WHERE id = v_store
     AND organization_id = v_org
  ) THEN
   RAISE EXCEPTION 'STORE_SCOPE_FAILED';
  END IF;

  IF (
   SELECT count(*)
   FROM jsonb_object_keys(v_row->'metrics')
  ) <> 64
  THEN
   RAISE EXCEPTION 'EXTENDED_METRIC_PROJECTION_FAILED';
  END IF;

  SELECT count(*)
  INTO v_expected
  FROM public.leads
  WHERE organization_id = v_org
    AND store_id = v_store
    AND created_at >= v_lower
    AND created_at < v_upper;

  IF (v_row #>> '{metrics,leads_created,value}')::bigint
   IS DISTINCT FROM v_expected
  THEN
   RAISE EXCEPTION 'MULTI_STORE_LEADS_MISMATCH';
  END IF;

  SELECT count(DISTINCT quote_id)
  INTO v_expected
  FROM (
   SELECT quote_id
   FROM public.sales_quote_versions
   WHERE organization_id = v_org
     AND store_id = v_store
     AND sent_at >= v_lower
     AND sent_at < v_upper

   UNION

   SELECT quote_id
   FROM public.human_quote_send_operations
   WHERE organization_id = v_org
     AND store_id = v_store
     AND status = 'accepted'
     AND recipient_kind IN ('lead','phone')
     AND provider_accepted_at >= v_lower
     AND provider_accepted_at < v_upper
  ) q;

  IF (v_row #>> '{metrics,quotes_sent_recorded,value}')::bigint
   IS DISTINCT FROM v_expected
  THEN
   RAISE EXCEPTION 'QUOTE_DEDUPLICATION_FAILED';
  END IF;

  SELECT count(*)
  INTO v_expected
  FROM public.store_appointment_completion_events
  WHERE organization_id = v_org
    AND store_id = v_store
    AND event_number = 1
    AND created_at >= v_lower
    AND created_at < v_upper;

  IF (v_row #>> '{metrics,appointments_held,value}')::bigint
   IS DISTINCT FROM v_expected
  THEN
   RAISE EXCEPTION 'APPOINTMENT_EVENT_COUNT_FAILED';
  END IF;

  IF EXISTS (
   SELECT 1
   FROM jsonb_each(v_row->'metrics') m
   WHERE m.key IN (
    'sales_completed','sales_revenue_cents','average_ticket_cents','commercial_conversion_rate','sales_ai_response_time_ms','sales_ai_execution_latency_ms','whatsapp_send_failures','historical_pending_tasks','ai_cost_per_service_usd'
   )
   AND (
    m.value->>'availability' IS DISTINCT FROM 'unavailable'
    OR m.value->'value' IS DISTINCT FROM 'null'::jsonb
   )
  ) THEN
   RAISE EXCEPTION 'UNSUPPORTED_METRIC_FABRICATED';
  END IF;

  IF NOT EXISTS (
   SELECT 1
   FROM public.commercial_opportunity_payment_events
   WHERE organization_id = v_org
     AND store_id = v_store
     AND created_at < v_now
  ) AND EXISTS (
   SELECT 1
   FROM jsonb_each(v_row->'metrics') m
   WHERE m.key IN ('payment_confirmed_cents','payment_reversed_cents','payment_net_cents')
   AND m.value->>'availability' <> 'unavailable'
  ) THEN
   RAISE EXCEPTION 'PAYMENT_COVERAGE_FAILED';
  END IF;

  v_checked := v_checked + 1;

 END LOOP;

 SELECT jsonb_build_array(
  jsonb_build_object(
   'storeId',s.id,
   'startDate',
    (s.created_at AT TIME ZONE 'America/Sao_Paulo')::date - 2,
   'endDateExclusive',
    (s.created_at AT TIME ZONE 'America/Sao_Paulo')::date - 1
  )
 )
 INTO v_cell
 FROM public.stores s
 WHERE s.created_at < v_now
 ORDER BY s.id
 LIMIT 1;

 v_result :=
  public.read_zion_admin_comparison_metrics_by_system(
   v_cell,ARRAY['leads_created'],v_now
  );

 IF v_result #>> '{cells,0,metrics,leads_created,availability}'
 IS DISTINCT FROM 'unavailable'
 THEN
  RAISE EXCEPTION 'PRE_STORE_PERIOD_FAILED';
 END IF;

 RAISE NOTICE 'EXTENDED_STORES_CHECKED=%',v_checked;

END;
$extended_proof$;

SELECT
 'COMPARISON_SQL_PROOF_PASS' AS result,
 64 AS metrics_exercised,
 true AS acl_pass,
 true AS independent_lead_count_pass,
 true AS batch_projection_pass,
 true AS invalid_input_rejection_pass,
 true AS multi_store_scope_pass,
 true AS quote_deduplication_pass,
 true AS appointment_event_count_pass,
 true AS unsupported_metrics_pass,
 true AS payment_coverage_pass,
 true AS pre_store_period_pass,
 9 AS explicitly_unsupported_metrics,
 'SQL_EDITOR_ROLE_CONTEXT' AS proof_context,
 'ROLLBACK_NEXT' AS persistence;

ROLLBACK;
