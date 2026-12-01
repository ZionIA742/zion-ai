begin;

-- Follow-up: modern PostgREST JWT role compatibility.
-- Existing commercial logic and grants remain unchanged.

DO $guard$
BEGIN
    IF (
        SELECT md5(prosrc)
        FROM pg_catalog.pg_proc
        WHERE oid = to_regprocedure('public.panel_read_followup_monitoring_evidence_scoped_v1(uuid,uuid,uuid)')
    ) IS DISTINCT FROM 'bc75fa28b1eeebef982f895f47c4b9ba' THEN
        RAISE EXCEPTION 'R515_UNEXPECTED_INSTALLED_SOURCE';
    END IF;
END;
$guard$;
create or replace function public.panel_read_followup_monitoring_evidence_scoped_v1(
    p_organization_id uuid,
    p_store_id uuid default null,
    p_commercial_opportunity_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path to pg_catalog, pg_temp, public
set row_security to off
as $function$
declare
    v_user_id uuid := auth.uid();
    v_role text :=
        case
        when nullif(
            pg_catalog.current_setting('request.jwt.claims', true),
            ''
        ) is not null
        then (
            pg_catalog.current_setting(
                'request.jwt.claims', true
            )::jsonb ->> 'role'
        )
        else nullif(
            pg_catalog.current_setting(
                'request.jwt.claim.role', true
            ),
            ''
        )
    end;
    v_result jsonb;
begin
    if v_user_id is null
       or v_role is distinct from 'authenticated' then
        raise exception using
            errcode = '42501',
            message = 'FOLLOWUP_MONITORING_UNAUTHORIZED';
    end if;

    if p_organization_id is null then
        raise exception using
            errcode = '22023',
            message = 'FOLLOWUP_MONITORING_ORGANIZATION_REQUIRED';
    end if;

    if not exists (
        select 1
        from public.memberships m
        where m.organization_id = p_organization_id
          and m.user_id = v_user_id
          and m.is_active is true
    ) then
        raise exception using
            errcode = '42501',
            message = 'FOLLOWUP_MONITORING_UNAUTHORIZED';
    end if;

    if p_store_id is not null
       and not exists (
           select 1
           from public.stores s
           where s.id = p_store_id
             and s.organization_id = p_organization_id
       ) then
        raise exception using
            errcode = '42501',
            message = 'FOLLOWUP_MONITORING_UNAUTHORIZED';
    end if;

    if p_commercial_opportunity_id is not null
       and not exists (
           select 1
           from public.commercial_opportunities o
           where o.id = p_commercial_opportunity_id
             and o.organization_id = p_organization_id
             and (
                 p_store_id is null
                 or o.store_id = p_store_id
             )
       ) then
        raise exception using
            errcode = '42501',
            message = 'FOLLOWUP_MONITORING_UNAUTHORIZED';
    end if;

    with cycle_candidates as materialized (
        select f.*
        from public.commercial_opportunity_followups f
        where f.organization_id = p_organization_id
          and (
              p_store_id is null
              or f.store_id = p_store_id
          )
        order by f.started_at desc, f.id
        limit 1001
    ),

    cycles as materialized (
        select *
        from cycle_candidates
        order by started_at desc, id
        limit 1000
    ),

    message_candidates as materialized (
        select
            m.id,
            m.organization_id,
            m.store_id,
            m.conversation_id,
            m.conversation_session_id,
            m.commercial_session_context_link_id,
            m.commercial_context_capture_state,
            m.sender,
            m.direction,
            m.message_type,
            m.created_at,
            m.deleted_at,
            m.metadata,
            m.external_message_id,
            m.outbound_delivery_state,
            m.outbound_claimed_at,
            m.outbound_attempt_started_at,
            m.outbound_provider_accepted_at,
            m.outbound_uncertain_at
        from public.messages m
        where m.organization_id = p_organization_id
          and (
              p_store_id is null
              or m.store_id = p_store_id
          )
          and (
              m.metadata ->> 'outbound_kind'
                  = 'canonical_followup'
              or m.metadata ->> 'outbound_origin'
                  = 'canonical_followup'
              or m.metadata ->> 'source' in (
                  'ai_sales_real_handler_followup_offer',
                  'ai_sales_real_handler_followup_visit'
              )
          )
        order by m.created_at desc, m.id
        limit 2001
    ),

    message_sample as materialized (
        select *
        from message_candidates
        order by created_at desc, id
        limit 2000
    ),

    messages_classified as materialized (
        select
            m.*,
            coalesce(
                m.metadata ->> 'outbound_kind'
                    = 'canonical_followup'
                or m.metadata ->> 'outbound_origin'
                    = 'canonical_followup'
                or m.metadata ? 'followup_id'
                or m.metadata ? 'followup_cycle'
                or m.metadata ? 'followup_operation_key'
                or m.metadata ? 'action_queue_id',
                false
            ) as canonical_marker
        from message_sample m
    ),

    correlated as materialized (
        select
            m.*,
            f.id as matched_followup_id,
            f.cycle as matched_cycle,

            coalesce(
                f.id is not null
                and q.id is not null
                and o.id is not null
                and l.id is not null
                and s.id is not null

                and m.sender = 'ai'
                and m.direction = 'outgoing'
                and m.message_type = 'text'
                and m.deleted_at is null

                and m.metadata ->> 'outbound_kind'
                    = 'canonical_followup'
                and m.metadata ->> 'outbound_origin'
                    = 'canonical_followup'
                and m.metadata ->> 'external_channel'
                    = 'whatsapp'
                and m.metadata ->> 'send_external'
                    = 'true'

                and nullif(
                    m.metadata ->> 'followup_operation_key',
                    ''
                ) is not null

                and q.payload ->> 'followup_operation_key'
                    = m.metadata ->> 'followup_operation_key'
                and q.payload ->> 'followup_id'
                    = f.id::text
                and q.payload ->> 'followup_cycle'
                    = f.cycle::text
                and q.payload ->> 'commercial_opportunity_id'
                    = f.commercial_opportunity_id::text

                and q.payload ->> 'organization_id'
                    = m.organization_id::text
                and q.payload ->> 'store_id'
                    = m.store_id::text
                and q.payload ->> 'conversation_id'
                    = m.conversation_id::text

                and q.next_action in (
                    'followup_offer',
                    'followup_visit'
                )

                and m.metadata ->> 'source' =
                    case q.next_action
                        when 'followup_offer'
                            then 'ai_sales_real_handler_followup_offer'
                        when 'followup_visit'
                            then 'ai_sales_real_handler_followup_visit'
                    end

                and m.metadata ->> 'handler_key' =
                    case q.next_action
                        when 'followup_offer'
                            then 'real_handler_followup_offer'
                        when 'followup_visit'
                            then 'real_handler_followup_visit'
                    end

                and m.created_at >= f.started_at

                and m.commercial_context_capture_state
                    = 'captured'
                and l.commercial_opportunity_id = o.id
                and l.customer_id = o.customer_id
                and l.lifecycle_cycle is not null

                and l.linked_at <= m.created_at
                and (
                    l.unlinked_at is null
                    or l.unlinked_at >= m.created_at
                ),

                false
            ) as identity_confirmed,

            coalesce(
                f.status = 'active'
                and o.primary_conversation_id = m.conversation_id
                and o.stage not in (
                    'perdido',
                    'concluido_sem_mais_acoes'
                )
                and q.enqueued_at is not null

                and exists (
                    select 1
                    from public.conversations cv
                    join public.leads ld
                        on ld.id = cv.lead_id
                       and ld.organization_id = m.organization_id
                       and ld.store_id = m.store_id
                    where cv.id = m.conversation_id
                      and cv.organization_id = m.organization_id
                      and not coalesce(cv.is_human_active, false)
                      and lower(btrim(coalesce(cv.status, '')))
                            <> 'humano_assumiu'
                )

                and not exists (
                    select 1
                    from public.conversation_human_takeover_leases hl
                    where hl.conversation_id = m.conversation_id
                      and (
                          hl.organization_id
                              is distinct from m.organization_id
                          or hl.store_id
                              is distinct from m.store_id
                          or hl.hard_hold is true
                          or hl.released_at is null
                      )
                )

                and not exists (
                    select 1
                    from public.commercial_opportunity_followups opt
                    where opt.organization_id = f.organization_id
                      and opt.store_id = f.store_id
                      and opt.commercial_opportunity_id =
                          f.commercial_opportunity_id
                      and opt.status = 'opted_out'
                )

                and not exists (
                    select 1
                    from public.messages newer
                    where newer.organization_id = m.organization_id
                      and newer.store_id = m.store_id
                      and newer.conversation_id = m.conversation_id
                      and newer.sender = 'user'
                      and newer.direction = 'incoming'
                      and newer.deleted_at is null
                      and newer.created_at > q.enqueued_at
                ),

                false
            ) as preparation_snapshot_clear

        from messages_classified m

        left join cycles f
            on f.id::text =
                m.metadata ->> 'followup_id'
           and f.organization_id = m.organization_id
           and f.store_id = m.store_id
           and f.cycle::text =
                m.metadata ->> 'followup_cycle'
           and f.commercial_opportunity_id::text =
                m.metadata ->> 'commercial_opportunity_id'

        left join public.ai_sales_action_queue q
            on q.id::text =
                m.metadata ->> 'action_queue_id'
           and q.organization_id = m.organization_id
           and q.store_id = m.store_id
           and q.conversation_id = m.conversation_id

        left join public.commercial_opportunities o
            on o.id = f.commercial_opportunity_id
           and o.organization_id = f.organization_id
           and o.store_id = f.store_id

        left join public.commercial_session_context_links l
            on l.id = m.commercial_session_context_link_id
           and l.organization_id = m.organization_id
           and l.store_id = m.store_id
           and l.conversation_session_id =
                m.conversation_session_id

        left join public.conversation_sessions s
            on s.id = m.conversation_session_id
           and s.organization_id = m.organization_id
           and s.store_id = m.store_id
           and s.conversation_id = m.conversation_id

        where m.canonical_marker
    ),

    delivery as materialized (
        select
            c.*,
            case
                when not c.identity_confirmed then
                    'unknown'

                when c.outbound_delivery_state = 'sent'
                 and nullif(
                     btrim(c.external_message_id), ''
                 ) is not null
                 and c.outbound_provider_accepted_at
                     is not null
                 and c.outbound_provider_accepted_at
                     >= c.created_at
                then 'accepted'

                when c.outbound_delivery_state in (
                    'pending', 'template_required'
                )
                 and c.external_message_id is null
                 and c.outbound_provider_accepted_at is null
                 and c.outbound_claimed_at is null
                 and c.outbound_attempt_started_at is null
                 and c.outbound_uncertain_at is null
                then 'prepared'

                when c.outbound_delivery_state in (
                    'processing', 'uncertain'
                )
                then 'uncertain'

                when c.outbound_delivery_state = 'failed'
                 and c.external_message_id is null
                 and c.outbound_provider_accepted_at is null
                 and c.outbound_attempt_started_at is null
                 and c.outbound_uncertain_at is null
                then 'none'

                else 'unknown'
            end as delivery_evidence

        from correlated c
    ),

    cycle_facts as materialized (
        select
            f.id,
            f.organization_id,
            f.store_id,
            f.commercial_opportunity_id,
            f.cycle,
            f.status,
            f.attempt_count,

            count(d.id) as message_count,

            count(d.id) filter (
                where d.delivery_evidence = 'accepted'
            ) as accepted_count,

            count(d.id) filter (
                where d.delivery_evidence = 'prepared'
            ) as prepared_count,

            count(d.id) filter (
                where d.delivery_evidence = 'prepared'
                  and d.preparation_snapshot_clear
            ) as prepared_snapshot_clear_count,

            count(d.id) filter (
                where d.delivery_evidence = 'none'
            ) as none_count,

            min(d.outbound_provider_accepted_at) filter (
                where d.delivery_evidence = 'accepted'
            ) as accepted_at

        from cycles f

        left join delivery d
            on d.matched_followup_id = f.id
           and d.matched_cycle = f.cycle
           and d.organization_id = f.organization_id
           and d.store_id = f.store_id

        group by
            f.id,
            f.organization_id,
            f.store_id,
            f.commercial_opportunity_id,
            f.cycle,
            f.status,
            f.attempt_count
    ),

    accepted_deliveries as materialized (
        select d.*
        from delivery d
        join cycle_facts f
            on f.id = d.matched_followup_id
           and f.organization_id = d.organization_id
           and f.store_id = d.store_id
           and f.cycle = d.matched_cycle
        where f.accepted_count >= 1
          and f.message_count =
              f.accepted_count + f.none_count
          and d.delivery_evidence = 'accepted'
    ),

    incoming_per_delivery as materialized (
        select
            a.matched_followup_id,
            a.matched_cycle,
            a.organization_id,
            a.store_id,

            (
                next_cycle.started_at is null
                or a.outbound_provider_accepted_at <
                    next_cycle.started_at
            ) as valid_reply_interval,

            case
                when r.id is null then 0
                else 1
            end as later_incoming_count,

            case
                when r.id is not null

                 and r.created_at >
                     a.outbound_provider_accepted_at

                 and r.deleted_at is null

                 and r.store_id = a.store_id

                 and r.conversation_session_id =
                     a.conversation_session_id

                 and r.commercial_session_context_link_id =
                     a.commercial_session_context_link_id

                 and r.commercial_context_capture_state =
                     'captured'

                 and nullif(
                     btrim(r.external_message_id), ''
                 ) is not null

                 and r.metadata ->> 'source' =
                     'meta_whatsapp_webhook'

                 and r.metadata ->> 'provider' = 'meta'
                 and r.metadata ->> 'channel' = 'whatsapp'
                 and r.metadata ->> 'external_channel' =
                     'whatsapp'

                 and (
                     next_cycle.started_at is null
                     or r.created_at < next_cycle.started_at
                 )

                 -- A second incoming at the same instant
                 -- prevents deterministic attribution.
                 and not exists (
                     select 1
                     from public.messages duplicate_incoming
                     where duplicate_incoming.organization_id =
                           a.organization_id
                       and duplicate_incoming.conversation_id =
                           a.conversation_id
                       and duplicate_incoming.sender = 'user'
                       and duplicate_incoming.direction =
                           'incoming'
                       and duplicate_incoming.id <> r.id
                       and duplicate_incoming.created_at =
                           r.created_at
                 )

                 -- Reject ambiguous attribution when another
                 -- outbound can intervene before the reply.
                 and not exists (
                     select 1
                     from public.messages other_outbound
                     where other_outbound.organization_id =
                           a.organization_id
                       and other_outbound.conversation_id =
                           a.conversation_id
                       and other_outbound.direction = 'outgoing'
                       and other_outbound.id <> a.id

                       and (
                           (
                               other_outbound.created_at >=
                                   a.created_at

                               and other_outbound.created_at <=
                                   r.created_at
                           )
                           or (
                               other_outbound.outbound_provider_accepted_at
                                   >= a.outbound_provider_accepted_at

                               and other_outbound.outbound_provider_accepted_at
                                   <= r.created_at
                           )
                           or (
                               other_outbound.outbound_attempt_started_at
                                   >= a.outbound_provider_accepted_at

                               and other_outbound.outbound_attempt_started_at
                                   <= r.created_at
                           )
                       )
                 )

                then r.created_at
                else null
            end as attributed_reply_at

        from accepted_deliveries a

        left join lateral (
            select min(f.started_at) as started_at

            from public.commercial_opportunity_followups f

            where f.organization_id = a.organization_id
              and f.store_id = a.store_id
              and f.commercial_opportunity_id::text =
                  a.metadata ->> 'commercial_opportunity_id'
              and f.cycle > a.matched_cycle
        ) next_cycle on true

        -- Do not discard deleted or ambiguous incoming records.
        -- They must prevent a false claim of reply absence.
        left join lateral (
            select
                incoming.id,
                incoming.store_id,
                incoming.created_at,
                incoming.deleted_at,
                incoming.conversation_session_id,
                incoming.commercial_session_context_link_id,
                incoming.commercial_context_capture_state,
                incoming.external_message_id,
                incoming.metadata

            from public.messages incoming

            where incoming.organization_id = a.organization_id
              and incoming.conversation_id = a.conversation_id
              and incoming.sender = 'user'
              and incoming.direction = 'incoming'

              and incoming.created_at >=
                  a.outbound_provider_accepted_at

              and (
                  next_cycle.started_at is null
                  or incoming.created_at <=
                      next_cycle.started_at
              )

            order by incoming.created_at, incoming.id
            limit 1

        ) r on true
    ),

    incoming_facts as materialized (
        select
            matched_followup_id,
            matched_cycle,
            organization_id,
            store_id,

            case
                when bool_and(valid_reply_interval)
                then sum(later_incoming_count)
                else null
            end as later_incoming_count,

            case
                when bool_and(valid_reply_interval)
                then min(attributed_reply_at)
                else null
            end as attributed_reply_at

        from incoming_per_delivery

        group by
            matched_followup_id,
            matched_cycle,
            organization_id,
            store_id
    ),

    classified_cycles as materialized (
        select
            f.*,

            case
                when f.message_count = 0
                 and f.attempt_count = 0
                then 'none'

                when f.message_count > 0
                 and f.message_count = f.none_count
                then 'none'

                when f.accepted_count >= 1
                 and f.message_count =
                     f.accepted_count + f.none_count
                then 'accepted'

                when f.prepared_count = 1
                 and f.message_count =
                     f.prepared_count + f.none_count
                then 'prepared'

                else 'unknown'
            end as delivery_state,

            case
                when f.status <> 'active'
                then 'absent'
                else 'unknown'
            end as send_authorization,

            case
                when i.attributed_reply_at is not null
                then 'confirmed'

                when i.later_incoming_count = 0
                 and not exists (
                     select 1
                     from public.commercial_opportunity_followup_events e
                     where e.organization_id = f.organization_id
                       and e.store_id = f.store_id
                       and e.commercial_opportunity_id =
                           f.commercial_opportunity_id
                       and e.followup_id = f.id
                       and e.cycle = f.cycle
                       and e.event_type = 'resolved'
                       and e.created_at >= f.accepted_at
                       and strpos(
                           e.operation_key,
                           'system_resolve_customer_reply:'
                       ) = 1
                 )
                then 'absent'

                else 'unknown'
            end as reply_evidence,

            i.attributed_reply_at,

            case
                when f.status <> 'active'
                 and f.prepared_count > 0
                then 'absent'

                when f.prepared_count = 1
                 and f.message_count =
                     f.prepared_count + f.none_count
                 and f.prepared_snapshot_clear_count = 1
                then 'confirmed'

                when f.message_count = 0
                 and f.attempt_count = 0
                then 'absent'

                when f.message_count =
                     f.accepted_count + f.none_count
                 and f.message_count > 0
                then 'absent'

                else 'unknown'
            end as preparation_evidence

        from cycle_facts f

        left join incoming_facts i
            on i.matched_followup_id = f.id
           and i.matched_cycle = f.cycle
           and i.organization_id = f.organization_id
           and i.store_id = f.store_id
    ),

    history_candidates as materialized (
        select
            e.id,
            e.followup_id,
            e.cycle,
            e.event_type,
            e.actor_type,
            e.created_at
        from public.commercial_opportunity_followup_events e

        join public.commercial_opportunity_followups f
            on f.id = e.followup_id
           and f.organization_id = e.organization_id
           and f.store_id = e.store_id
           and f.commercial_opportunity_id =
                e.commercial_opportunity_id
           and f.cycle = e.cycle

        where p_commercial_opportunity_id is not null
          and e.commercial_opportunity_id =
                p_commercial_opportunity_id
          and e.organization_id = p_organization_id
          and (
              p_store_id is null
              or e.store_id = p_store_id
          )

        order by e.created_at desc, e.id
        limit 201
    ),

    history as (
        select *
        from history_candidates
        order by created_at desc, id
        limit 200
    ),

    coverage as (
        select
            (
                select count(*) <= 1000
                from cycle_candidates
            ) as cycles_complete,

            (
                select count(*) <= 2000
                from message_candidates
            ) as messages_complete,

            (
                select count(*)
                from correlated
                where matched_followup_id is null
            ) as unmatched_canonical_messages,

            (
                select count(*)
                from messages_classified
                where not canonical_marker
            ) as legacy_messages
    )

    select jsonb_build_object(
        'contractVersion', 1,
        'organizationId', p_organization_id,
        'storeId', p_store_id,

        'coverageComplete',
            c.cycles_complete
            and c.messages_complete
            and c.unmatched_canonical_messages = 0,

        'coverage', jsonb_build_object(
            'cyclesComplete', c.cycles_complete,
            'messagesComplete', c.messages_complete,
            'unmatchedCanonicalMessages',
                c.unmatched_canonical_messages,
            'legacyMessages', c.legacy_messages,
            'scope', 'canonical_followup_cycles',
            'legacyHistoryIncluded', false,
            'positiveSendAuthorizationSupported', false,
            'preparationEvidenceSupported', true,
            'positiveReplyCorrelationSupported', true,
            'replyCorrelationMethod',
                'unambiguous_contextual_return_v2'
        ),

        'cycles', coalesce(
            (
                select jsonb_agg(
                    jsonb_build_object(
                        'organizationId', f.organization_id,
                        'storeId', f.store_id,
                        'opportunityId', f.commercial_opportunity_id,
                        'followupId', f.id,
                        'cycle', f.cycle,
                        'canonicalIdentityConfirmed', true,
                        'active', f.status = 'active',
                        'delivery', f.delivery_state,
                        'sendAuthorization', f.send_authorization,
                        'preparationEvidence', f.preparation_evidence,

                        'acceptedAt',
                            case
                                when f.delivery_state = 'accepted'
                                then f.accepted_at
                                else null
                            end,

                        'replyEvidence',
                            case
                                when f.delivery_state = 'accepted'
                                then f.reply_evidence
                                else 'unknown'
                            end,

                        'replyAt',
                            case
                                when f.delivery_state = 'accepted'
                                 and f.reply_evidence = 'confirmed'
                                then f.attributed_reply_at
                                else null
                            end
                    )
                    order by f.id, f.cycle
                )
                from classified_cycles f
            ),
            '[]'::jsonb
        ),

        'historyRequested',
            p_commercial_opportunity_id is not null,

        'historyOpportunityId',
            p_commercial_opportunity_id,

        'historyComplete',
            case
                when p_commercial_opportunity_id is null
                then null
                else (
                    select count(*) <= 200
                    from history_candidates
                )
            end,

        'history', coalesce(
            (
                select jsonb_agg(
                    jsonb_build_object(
                        'eventId', h.id,
                        'followupId', h.followup_id,
                        'cycle', h.cycle,
                        'eventType', h.event_type,
                        'actorType', h.actor_type,
                        'createdAt', h.created_at
                    )
                    order by h.created_at desc, h.id
                )
                from history h
            ),
            '[]'::jsonb
        )
    )
    into v_result
    from coverage c;

    return v_result;
end;
$function$;

DO $verify$
DECLARE
    v_oid oid := to_regprocedure('public.panel_read_followup_monitoring_evidence_scoped_v1(uuid,uuid,uuid)');
BEGIN
    IF (
        SELECT md5(prosrc)
        FROM pg_catalog.pg_proc
        WHERE oid = v_oid
    ) IS DISTINCT FROM 'd782c726ffd4377ab253e9d1e958f465' THEN
        RAISE EXCEPTION 'R515_CORRECTED_SOURCE_MISMATCH';
    END IF;

    IF NOT has_function_privilege(
        'authenticated', v_oid, 'EXECUTE'
    ) OR has_function_privilege(
        'anon', v_oid, 'EXECUTE'
    ) OR has_function_privilege(
        'service_role', v_oid, 'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'R515_PERMISSION_REGRESSION';
    END IF;
END;
$verify$;

commit;
