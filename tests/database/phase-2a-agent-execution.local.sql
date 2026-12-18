-- Disposable PostgreSQL only. All fixtures are rolled back.
begin;
insert into auth.users (id, email) values
  ('ad000000-0000-4000-8000-000000000001', 'owner-a@phase2a.example.test'),
  ('ad000000-0000-4000-8000-000000000002', 'owner-b@phase2a.example.test'),
  ('ad000000-0000-4000-8000-000000000003', 'manager-a@phase2a.example.test'),
  ('ad000000-0000-4000-8000-000000000004', 'viewer-a@phase2a.example.test');

set local role authenticated;
do $$
declare
  owner_a uuid := 'ad000000-0000-4000-8000-000000000001';
  owner_b uuid := 'ad000000-0000-4000-8000-000000000002';
  manager_a uuid := 'ad000000-0000-4000-8000-000000000003';
  viewer_a uuid := 'ad000000-0000-4000-8000-000000000004';
  agency_a uuid;
  agency_b uuid;
  client_a uuid;
  client_b uuid;
  campaign_a uuid;
  second_campaign_a uuid;
  campaign_b uuid;
  run_a uuid;
  run_b uuid;
  request_key uuid := gen_random_uuid();
  event_key uuid;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_a, 'role', 'authenticated')::text, true);
  agency_a := public.create_workspace('Phase 2A Agency A', gen_random_uuid());
  perform public.update_workspace_membership(agency_a, manager_a, 'manager', false);
  perform public.update_workspace_membership(agency_a, viewer_a, 'viewer', false);
  insert into public.clients (agency_id, name) values (agency_a, 'Phase 2A Brand A') returning id into client_a;
  insert into public.campaigns (agency_id, client_id, name)
    values (agency_a, client_a, 'Phase 2A Campaign A') returning id into campaign_a;
  update public.campaigns set status = 'planning' where id = campaign_a;
  insert into public.campaigns (agency_id, client_id, name)
    values (agency_a, client_a, 'Phase 2A Second Campaign') returning id into second_campaign_a;
  update public.campaigns set status = 'planning' where id = second_campaign_a;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_b, 'role', 'authenticated')::text, true);
  agency_b := public.create_workspace('Phase 2A Agency B', gen_random_uuid());
  insert into public.clients (agency_id, name) values (agency_b, 'Phase 2A Brand B') returning id into client_b;
  insert into public.campaigns (agency_id, client_id, name)
    values (agency_b, client_b, 'Phase 2A Campaign B') returning id into campaign_b;
  update public.campaigns set status = 'planning' where id = campaign_b;
  run_b := public.create_agent_run(agency_b, campaign_b, gen_random_uuid(), 'What is overdue?');

  perform set_config('request.jwt.claims', jsonb_build_object('sub', manager_a, 'role', 'authenticated')::text, true);
  run_a := public.create_agent_run(agency_a, campaign_a, request_key, 'What is overdue?');
  if public.create_agent_run(agency_a, campaign_a, request_key, 'What is overdue?') <> run_a then
    raise exception 'An idempotent duplicate did not return the existing run';
  end if;
  begin
    perform public.create_agent_run(agency_a, campaign_a, request_key, 'What is due next week?');
    raise exception 'An idempotency key with a different request was accepted';
  exception when unique_violation then
    if sqlerrm not like 'Idempotency key was already used%' then raise; end if;
  end;
  begin
    perform public.create_agent_run(agency_a, second_campaign_a, request_key, 'What is overdue?');
    raise exception 'An idempotency key with a different campaign was accepted';
  exception when unique_violation then
    if sqlerrm not like 'Idempotency key was already used%' then raise; end if;
  end;
  begin
    perform public.create_agent_run(agency_a, campaign_b, gen_random_uuid(), 'Cross-tenant campaign');
    raise exception 'A cross-tenant campaign was accepted';
  exception when foreign_key_violation then null; end;
  begin
    perform public.create_agent_run(agency_b, campaign_b, gen_random_uuid(), 'Cross-tenant agency');
    raise exception 'A cross-tenant agency was accepted';
  exception when insufficient_privilege then null; end;

  if (select count(*) from public.agent_runs where agency_id = agency_b) <> 0 then
    raise exception 'An agency member read another tenant''s run';
  end if;
  if (select count(*) from public.agent_run_events where agency_id = agency_b) <> 0 then
    raise exception 'An agency member read another tenant''s events';
  end if;
  if not exists (
    select 1 from public.agent_runs r
    where r.agency_id = agency_a and r.id = run_a and r.actor_id = manager_a and r.status = 'queued'
  ) then raise exception 'Run actor attribution or initial state is incorrect'; end if;
  select e.id into event_key from public.agent_run_events e
  where e.agency_id = agency_a and e.run_id = run_a and e.event_type = 'run_queued';
  if not exists (
    select 1 from public.agent_run_events e
    where e.agency_id = agency_a and e.id = event_key and e.actor_id = manager_a and e.source = 'user'
  ) then raise exception 'Queued event did not use the authenticated actor'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', viewer_a, 'role', 'authenticated')::text, true);
  begin
    perform public.create_agent_run(agency_a, campaign_a, gen_random_uuid(), 'Viewer write');
    raise exception 'A viewer created an agent run';
  exception when insufficient_privilege then null; end;
  if (select count(*) from public.agent_runs where agency_id = agency_a and id = run_a) <> 1 then
    raise exception 'A workspace viewer could not read the run';
  end if;
  begin
    insert into public.agent_runs (agency_id, actor_id, campaign_id, idempotency_key, request_text)
    values (agency_a, viewer_a, campaign_a, gen_random_uuid(), 'Direct viewer write');
    raise exception 'A viewer inserted directly into agent_runs';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.agent_run_events (agency_id, run_id, event_type, source, actor_id, attempt_count)
    values (agency_a, run_a, 'run_queued', 'user', viewer_a, 0);
    raise exception 'A viewer inserted directly into agent_run_events';
  exception when insufficient_privilege then null; end;
end;
$$;

reset role;
do $$
declare
  target_run_id uuid;
  target_agency_id uuid;
  target_actor_id uuid;
  other_agency_id uuid;
  other_campaign_id uuid;
  event_id uuid;
begin
  select e.run_id into target_run_id from public.agent_run_events e
  where e.event_type = 'run_queued' and e.source = 'user' limit 1;
  if target_run_id is null then raise exception 'Run fixture is missing'; end if;
  select r.agency_id, r.actor_id into target_agency_id, target_actor_id
  from public.agent_runs r where r.id = target_run_id;
  select c.agency_id, c.id into other_agency_id, other_campaign_id
  from public.campaigns c where c.agency_id <> target_agency_id limit 1;

  begin
    insert into public.agent_runs (agency_id, actor_id, campaign_id, idempotency_key, request_text)
    values (target_agency_id, target_actor_id, other_campaign_id, gen_random_uuid(), 'Composite tenant FK');
    raise exception 'Agent run accepted a campaign from another agency';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.agent_run_events (agency_id, run_id, event_type, source, attempt_count)
    values (other_agency_id, target_run_id, 'context_loaded', 'worker', 0);
    raise exception 'Agent event accepted a run from another agency';
  exception when foreign_key_violation then null; end;

  begin
    update public.agent_runs set status = 'completed', result_json = '{}'::jsonb where id = target_run_id;
    raise exception 'An invalid run state transition was accepted';
  exception when check_violation then null; end;

  select e.id into event_id from public.agent_run_events e where e.run_id = target_run_id limit 1;
  begin
    update public.agent_run_events set event_type = 'run_failed' where id = event_id;
    raise exception 'Agent run event update was accepted';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.agent_run_events where id = event_id;
    raise exception 'Agent run event deletion was accepted';
  exception when insufficient_privilege then null; end;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'agent_runs' and c.relrowsecurity
  ) or not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'agent_run_events' and c.relrowsecurity
  ) then raise exception 'RLS is not enabled on agent execution tables'; end if;

  if not has_table_privilege('authenticated', 'public.agent_runs', 'SELECT')
    or not has_table_privilege('authenticated', 'public.agent_run_events', 'SELECT')
    or has_table_privilege('authenticated', 'public.agent_runs', 'INSERT,UPDATE,DELETE')
    or has_table_privilege('anon', 'public.agent_runs', 'SELECT')
    or has_table_privilege('isha_agent_worker', 'public.agent_runs', 'SELECT')
    or has_table_privilege('isha_agent_worker', 'public.campaigns', 'SELECT')
    or has_table_privilege('isha_agent_worker', 'public.deliverables', 'SELECT') then
    raise exception 'Unexpected agent execution table privileges';
  end if;

  if has_function_privilege('isha_agent_worker', 'public.create_workspace(text,uuid)', 'EXECUTE') then
    raise exception 'Worker role can execute an unrelated workspace RPC';
  end if;

  if exists (
    select 1 from pg_auth_members m
    where m.member = 'isha_agent_worker'::regrole or m.roleid = 'isha_agent_worker'::regrole
  ) then raise exception 'Worker role unexpectedly inherits or grants another role'; end if;
  if exists (
    select 1 from pg_roles r
    where r.rolname = 'isha_agent_worker'
      and (r.rolsuper or r.rolbypassrls or r.rolcreatedb or r.rolcreaterole or r.rolinherit or not r.rolcanlogin)
  ) then raise exception 'Worker role has unsafe role attributes'; end if;
end;
$$;

rollback;
do $$
declare
  routine record;
  routine_oid regprocedure;
begin
  for routine in
    select expected.signature, expected.authenticated_executes, expected.worker_executes
    from (values
      ('isha_private.guard_agent_run_change()', false, false),
      ('isha_private.guard_agent_run_event()', false, false),
      ('isha_private.require_agent_worker()', false, false),
      ('isha_private.contains_agent_reasoning(jsonb)', false, false),
      ('isha_private.lock_agent_run_context(uuid,uuid,uuid)', false, false),
      ('public.create_agent_run(uuid,uuid,uuid,text)', true, false),
      ('public.claim_agent_run(integer)', false, true),
      ('public.read_agent_run(uuid,uuid)', false, true),
      ('public.complete_agent_run(uuid,uuid,jsonb,text,text,text)', false, true),
      ('public.fail_agent_run(uuid,uuid,public.agent_run_failure_code,boolean)', false, true)
    ) as expected(signature, authenticated_executes, worker_executes)
  loop
    routine_oid := to_regprocedure(routine.signature);
    if routine_oid is null then
      raise exception 'Expected function is missing: %', routine.signature;
    end if;

    if exists (
      select 1
      from pg_catalog.pg_proc p
      cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) privilege
      where p.oid = routine_oid and privilege.grantee = 0 and privilege.privilege_type = 'EXECUTE'
    ) then
      raise exception 'PUBLIC can execute %', routine.signature;
    end if;
    if has_function_privilege('anon', routine_oid, 'EXECUTE')
      or has_function_privilege('authenticated', routine_oid, 'EXECUTE')
        is distinct from routine.authenticated_executes
      or has_function_privilege('isha_agent_worker', routine_oid, 'EXECUTE')
        is distinct from routine.worker_executes then
      raise exception 'Unexpected EXECUTE grants for %', routine.signature;
    end if;
  end loop;
end;
$$;
select 'Phase 2A agent execution authorization assertions passed.' as result;
