begin;
set local lock_timeout = '3s';

do $security_patch$
declare
    v_oid oid := to_regprocedure(
        'public.zion_system_worker_tick(uuid,integer)'
    );
    v_source text;
    v_definition text;
    v_expected text;
    v_anchor text := E'begin\n  if p_organization_id is null then';
    v_guard text := $guard$
begin
  if not (
    auth.role() is not distinct from 'service_role'
    or (
      session_user = 'postgres'
      and coalesce(current_setting('role', true), 'none')
          in ('none', 'postgres')
      and nullif(auth.role(), '') is null
    )
  ) then
    raise exception using
      errcode = '42501',
      message = 'ZION_SYSTEM_WORKER_NOT_AUTHORIZED';
  end if;

  if p_organization_id is null then$guard$;
begin
    if v_oid is null then
        raise exception 'SYSTEM_WORKER_NOT_FOUND';
    end if;

    select p.prosrc
    into v_source
    from pg_proc p
    where p.oid = v_oid
      and p.prosecdef
      and pg_get_userbyid(p.proowner) = 'postgres';

    if v_source is null
       or md5(v_source) is distinct from
          '16a987a61b5d70097f1d544d8e981101'
    then
        raise exception 'SYSTEM_WORKER_BASELINE_DRIFT';
    end if;

    v_source := replace(v_source, E'\r\n', E'\n');

    v_definition := replace(
        pg_get_functiondef(v_oid),
        E'\r\n',
        E'\n'
    );

    if length(v_source) -
       length(replace(v_source, v_anchor, ''))
       <> length(v_anchor)
    then
        raise exception 'SYSTEM_WORKER_ANCHOR_MISMATCH';
    end if;

    v_guard := replace(v_guard, E'\r\n', E'\n');

    v_expected := replace(
        v_source, v_anchor, v_guard
    );

    execute replace(
        v_definition, v_anchor, v_guard
    );

    if (
        select replace(prosrc, E'\r\n', E'\n')
        from pg_proc
        where oid = v_oid
    ) is distinct from v_expected then
        raise exception 'SYSTEM_WORKER_BODY_MISMATCH';
    end if;
end;
$security_patch$;

revoke all on function
    public.zion_system_worker_tick(uuid,integer)
from public, anon, authenticated;

grant execute on function
    public.zion_system_worker_tick(uuid,integer)
to service_role;

do $verify$
declare
    v_oid oid := to_regprocedure(
        'public.zion_system_worker_tick(uuid,integer)'
    );
begin
    if has_function_privilege('anon', v_oid, 'EXECUTE')
       or has_function_privilege(
           'authenticated', v_oid, 'EXECUTE'
       )
       or not has_function_privilege(
           'service_role', v_oid, 'EXECUTE'
       )
       or exists (
           select 1
           from pg_proc p,
           lateral aclexplode(
               coalesce(p.proacl, acldefault('f', p.proowner))
           ) a
           where p.oid = v_oid
             and a.grantee = 0
             and a.privilege_type = 'EXECUTE'
       )
    then
        raise exception 'SYSTEM_WORKER_ACL_FAILED';
    end if;

    raise notice 'PASS: SYSTEM_WORKER_SECURITY';
end;
$verify$;
-- Probes use invalid arguments only.
-- No operational worker can be reached.

set local role anon;
set local request.jwt.claim.role = 'anon';
set local request.jwt.claims = '{"role":"anon"}';

do $probe$
begin
    perform public.zion_system_worker_tick(null::uuid, 0);
    raise exception 'ANON_UNEXPECTED_SUCCESS';
exception
    when insufficient_privilege then
        raise notice 'PASS: ANON_DENIED';
end;
$probe$;

set local role authenticated;
set local request.jwt.claim.role = 'authenticated';
set local request.jwt.claims = '{"role":"authenticated"}';

do $probe$
begin
    perform public.zion_system_worker_tick(null::uuid, 0);
    raise exception 'AUTHENTICATED_UNEXPECTED_SUCCESS';
exception
    when insufficient_privilege then
        raise notice 'PASS: AUTHENTICATED_DENIED';
end;
$probe$;

reset role;

do $probe$
begin
    perform public.zion_system_worker_tick(null::uuid, 0);
    raise exception 'BODY_GUARD_UNEXPECTED_SUCCESS';
exception
    when insufficient_privilege then
        if sqlerrm <> 'ZION_SYSTEM_WORKER_NOT_AUTHORIZED' then
            raise;
        end if;
        raise notice 'PASS: BODY_GUARD';
end;
$probe$;

set local role service_role;
set local request.jwt.claim.role = 'service_role';
set local request.jwt.claims = '{"role":"service_role"}';

do $probe$
begin
    perform public.zion_system_worker_tick(null::uuid, 0);
    raise exception 'INVALID_INPUT_UNEXPECTED_SUCCESS';
exception
    when raise_exception then
        if position('p_organization_id' in sqlerrm) <> 1 then
            raise;
        end if;
        raise notice 'PASS: SERVICE_ROLE_REACHED_INPUT_VALIDATION';
end;
$probe$;

reset role;
set local request.jwt.claim.role = '';
set local request.jwt.claims = '{}';

do $probe$
begin
    perform public.zion_system_worker_tick(null::uuid, 0);
    raise exception 'INVALID_INPUT_UNEXPECTED_SUCCESS';
exception
    when raise_exception then
        if position('p_organization_id' in sqlerrm) <> 1 then
            raise;
        end if;
        raise notice 'PASS: ADMIN_REACHED_INPUT_VALIDATION';
end;
$probe$;

select 'PASS_PENDING_ROLLBACK' as verdict;
rollback;
