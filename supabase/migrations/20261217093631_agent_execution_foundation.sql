begin;

create type public.agent_run_state as enum ('queued', 'running', 'completed', 'failed');
create type public.agent_run_event_type as enum (
  'run_queued', 'run_claimed', 'run_recovered', 'context_loaded',
  'retry_scheduled', 'run_completed', 'run_failed'
);
create type public.agent_run_failure_code as enum (
  'membership_revoked', 'campaign_unavailable', 'invalid_timezone',
  'provider_unavailable', 'invalid_provider_output', 'worker_error', 'attempts_exhausted'
);

do $$
begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'isha_agent_worker') then
    raise exception 'Reserved role isha_agent_worker already exists';
  end if;

  execute 'create role isha_agent_worker login noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls';
end;
$$;

create table public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  actor_id uuid not null references auth.users(id),
  campaign_id uuid not null,
  idempotency_key uuid not null,
  request_text text not null check (length(btrim(request_text)) between 1 and 2000),
  status public.agent_run_state not null default 'queued',
  available_at timestamptz not null default clock_timestamp(),
  attempt_count integer not null default 0 check (attempt_count between 0 and 3),
  lease_token uuid,
  lease_expires_at timestamptz,
  timezone_used text,
  as_of timestamptz,
  result_json jsonb,
  provider_id text check (provider_id is null or length(provider_id) between 1 and 100),
  model_id text check (model_id is null or length(model_id) between 1 and 200),
  prompt_version text check (prompt_version is null or length(prompt_version) between 1 and 100),
  failure_code public.agent_run_failure_code,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  started_at timestamptz,
  completed_at timestamptz,
  unique (agency_id, id),
  unique (agency_id, actor_id, idempotency_key),
  foreign key (agency_id, actor_id) references public.memberships(agency_id, user_id),
  foreign key (agency_id, campaign_id) references public.campaigns(agency_id, id),
  check (
    (status = 'running' and lease_token is not null and lease_expires_at is not null)
    or (status <> 'running' and lease_token is null and lease_expires_at is null)
  ),
  check ((timezone_used is null) = (as_of is null)),
  check ((status = 'completed') = (result_json is not null)),
  check ((status = 'failed') = (failure_code is not null)),
  check ((status in ('completed', 'failed')) = (completed_at is not null))
);

create index agent_runs_claimable
  on public.agent_runs (available_at, created_at, id)
  where status in ('queued', 'running');
create index agent_runs_agency_recent
  on public.agent_runs (agency_id, created_at desc, id desc);

create table public.agent_run_events (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null,
  run_id uuid not null,
  event_type public.agent_run_event_type not null,
  source text not null check (source in ('user', 'worker')),
  actor_id uuid references auth.users(id),
  attempt_count integer not null check (attempt_count between 0 and 3),
  failure_code public.agent_run_failure_code,
  created_at timestamptz not null default clock_timestamp(),
  unique (agency_id, id),
  foreign key (agency_id, run_id) references public.agent_runs(agency_id, id),
  check ((source = 'user' and actor_id is not null) or (source = 'worker' and actor_id is null)),
  check ((event_type in ('retry_scheduled', 'run_failed')) = (failure_code is not null))
);

create index agent_run_events_history
  on public.agent_run_events (agency_id, run_id, created_at, id);

alter table public.agent_runs enable row level security;
alter table public.agent_run_events enable row level security;
revoke all on public.agent_runs, public.agent_run_events from public, anon, authenticated, isha_agent_worker;
grant select on public.agent_runs, public.agent_run_events to authenticated;
grant usage on type public.agent_run_state, public.agent_run_event_type, public.agent_run_failure_code
  to authenticated, isha_agent_worker;

create policy agent_runs_read on public.agent_runs
  for select to authenticated using (isha_private.workspace_role(agency_id) is not null);
create policy agent_run_events_read on public.agent_run_events
  for select to authenticated using (isha_private.workspace_role(agency_id) is not null);

create function isha_private.guard_agent_run_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.id <> old.id or new.agency_id <> old.agency_id or new.actor_id <> old.actor_id
    or new.campaign_id <> old.campaign_id or new.idempotency_key <> old.idempotency_key
    or new.request_text <> old.request_text or new.created_at <> old.created_at then
    raise exception 'Agent run identity is immutable' using errcode = '23514';
  end if;

  if not (
    (old.status = 'queued' and new.status = 'running')
    or (old.status = 'running' and new.status in ('running', 'queued', 'completed', 'failed'))
  ) then
    raise exception 'Invalid agent run state transition' using errcode = '23514';
  end if;

  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create trigger agent_run_guard
before update on public.agent_runs
for each row execute function isha_private.guard_agent_run_change();

create function isha_private.guard_agent_run_event()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  raise exception 'Agent run events are append-only' using errcode = '42501';
end;
$$;

create trigger agent_run_events_immutable
before update or delete on public.agent_run_events
for each row execute function isha_private.guard_agent_run_event();

create function isha_private.require_agent_worker()
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if session_user <> 'isha_agent_worker' then
    raise exception 'Worker credential required' using errcode = '42501';
  end if;
end;
$$;

create function isha_private.contains_agent_reasoning(p_value jsonb)
returns boolean language plpgsql immutable set search_path = ''
as $$
declare
  pending jsonb[] := array[p_value];
  current_value jsonb;
  entry record;
begin
  if p_value is null or pg_column_size(p_value) > 65536 then return true; end if;

  while cardinality(pending) > 0 loop
    current_value := pending[cardinality(pending)];
    pending := pending[1:cardinality(pending) - 1];

    if jsonb_typeof(current_value) = 'object' then
      for entry in select key, value from jsonb_each(current_value) loop
        if lower(entry.key) in ('reasoning', 'chain_of_thought', 'analysis') then return true; end if;
        pending := array_append(pending, entry.value);
      end loop;
    elsif jsonb_typeof(current_value) = 'array' then
      pending := pending || array(
        select item.value from jsonb_array_elements(current_value) as item(value)
      );
    end if;
  end loop;

  return false;
end;
$$;

create function isha_private.lock_agent_run_context(
  p_agency_id uuid, p_actor_id uuid, p_campaign_id uuid
)
returns public.campaign_stage language plpgsql security definer set search_path = ''
as $$
declare
  campaign_status public.campaign_stage;
begin
  perform 1 from public.agencies a where a.id = p_agency_id for share;
  if not found then raise exception 'Execution context is unavailable' using errcode = '42501'; end if;

  if not exists (
    select 1 from public.memberships m
    where m.agency_id = p_agency_id and m.user_id = p_actor_id and m.revoked_at is null
      and m.role in ('owner', 'admin', 'manager')
  ) then
    raise exception 'Initiating membership is no longer active' using errcode = '42501';
  end if;

  select c.status into campaign_status from public.campaigns c
  where c.agency_id = p_agency_id and c.id = p_campaign_id for update;
  if not found or campaign_status in ('draft', 'completed', 'archived') then
    raise exception 'Campaign context is unavailable' using errcode = '42501';
  end if;
  return campaign_status;
end;
$$;

create function public.create_agent_run(
  p_agency_id uuid, p_campaign_id uuid, p_idempotency_key uuid, p_request_text text
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := isha_private.current_actor();
  normalized_request text := btrim(p_request_text);
  campaign_status public.campaign_stage;
  run_id uuid;
  existing public.agent_runs%rowtype;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_idempotency_key is null or normalized_request is null
    or length(normalized_request) not between 1 and 2000 then
    raise exception 'Invalid agent run request' using errcode = '22023';
  end if;

  perform isha_private.lock_operations_access(p_agency_id);
  select r.* into existing from public.agent_runs r
  where r.agency_id = p_agency_id and r.actor_id = actor and r.idempotency_key = p_idempotency_key
  for update;
  if found then
    if existing.campaign_id <> p_campaign_id or existing.request_text <> normalized_request then
      raise exception 'Idempotency key was already used for a different campaign or request'
        using errcode = '23505', detail = 'agent_idempotency_payload_conflict';
    end if;
    return existing.id;
  end if;

  select c.status into campaign_status from public.campaigns c
  where c.agency_id = p_agency_id and c.id = p_campaign_id for share;
  if not found or campaign_status in ('draft', 'completed', 'archived') then
    raise exception 'Campaign is not available for Campaign Pulse' using errcode = '23503';
  end if;

  insert into public.agent_runs (agency_id, actor_id, campaign_id, idempotency_key, request_text)
  values (p_agency_id, actor, p_campaign_id, p_idempotency_key, normalized_request)
  on conflict (agency_id, actor_id, idempotency_key) do nothing
  returning id into run_id;

  if run_id is null then
    select r.* into existing from public.agent_runs r
    where r.agency_id = p_agency_id and r.actor_id = actor and r.idempotency_key = p_idempotency_key
    for update;
    if existing.campaign_id <> p_campaign_id or existing.request_text <> normalized_request then
      raise exception 'Idempotency key was already used for a different campaign or request'
        using errcode = '23505', detail = 'agent_idempotency_payload_conflict';
    end if;
    return existing.id;
  end if;

  insert into public.agent_run_events
    (agency_id, run_id, event_type, source, actor_id, attempt_count)
  values (p_agency_id, run_id, 'run_queued', 'user', actor, 0);
  return run_id;
end;
$$;

create function public.claim_agent_run(p_lease_seconds integer default 60)
returns table(run_id uuid, lease_token uuid, lease_expires_at timestamptz, attempt_count integer)
language plpgsql security definer set search_path = ''
as $$
declare
  candidate public.agent_runs%rowtype;
  next_token uuid;
  next_expiry timestamptz;
  agency_timezone text;
  timestamp_now timestamptz;
begin
  perform isha_private.require_agent_worker();
  if p_lease_seconds is null or p_lease_seconds not between 1 and 300 then
    raise exception 'Lease duration is outside the permitted range' using errcode = '22023';
  end if;

  loop
    select r.* into candidate from public.agent_runs r
    where (r.status = 'queued' and r.available_at <= clock_timestamp())
      or (r.status = 'running' and r.lease_expires_at <= clock_timestamp())
    order by r.available_at, r.created_at, r.id
    for update skip locked
    limit 1;

    if not found then return; end if;

    if candidate.attempt_count >= 3 then
      update public.agent_runs set status = 'failed', lease_token = null, lease_expires_at = null,
        failure_code = 'attempts_exhausted', completed_at = clock_timestamp()
      where id = candidate.id;
      insert into public.agent_run_events
        (agency_id, run_id, event_type, source, attempt_count, failure_code)
      values (candidate.agency_id, candidate.id, 'run_failed', 'worker',
        candidate.attempt_count, 'attempts_exhausted');
      continue;
    end if;

    select a.timezone into agency_timezone from public.agencies a where a.id = candidate.agency_id;
    timestamp_now := clock_timestamp();
    next_token := gen_random_uuid();
    next_expiry := timestamp_now + make_interval(secs => p_lease_seconds);

    update public.agent_runs set status = 'running', attempt_count = candidate.attempt_count + 1,
      lease_token = next_token, lease_expires_at = next_expiry, timezone_used = agency_timezone,
      as_of = timestamp_now, started_at = coalesce(started_at, timestamp_now), failure_code = null
    where id = candidate.id;

    insert into public.agent_run_events
      (agency_id, run_id, event_type, source, attempt_count)
    values (candidate.agency_id, candidate.id,
      case when candidate.status = 'running' then 'run_recovered'::public.agent_run_event_type
        else 'run_claimed'::public.agent_run_event_type end,
      'worker', candidate.attempt_count + 1);

    return query select candidate.id, next_token, next_expiry, candidate.attempt_count + 1;
    return;
  end loop;
end;
$$;

create function public.read_agent_run(p_run_id uuid, p_lease_token uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  run public.agent_runs%rowtype;
  campaign public.campaigns%rowtype;
  result jsonb;
begin
  perform isha_private.require_agent_worker();
  select r.* into run from public.agent_runs r where r.id = p_run_id for update;
  if not found or run.status <> 'running' or run.lease_token is distinct from p_lease_token
    or run.lease_expires_at <= clock_timestamp() then
    raise exception 'Agent run lease is invalid or expired' using errcode = '40001';
  end if;

  perform isha_private.lock_agent_run_context(run.agency_id, run.actor_id, run.campaign_id);
  if not exists (select 1 from pg_catalog.pg_timezone_names t where t.name = run.timezone_used) then
    raise exception 'Agency timezone is invalid' using errcode = '22023', detail = 'agent_invalid_timezone';
  end if;

  select c.* into campaign from public.campaigns c
  where c.agency_id = run.agency_id and c.id = run.campaign_id;

  select jsonb_build_object(
    'run_id', run.id,
    'agency_id', run.agency_id,
    'actor_id', run.actor_id,
    'campaign_id', run.campaign_id,
    'request_text', run.request_text,
    'as_of', run.as_of,
    'timezone', run.timezone_used,
    'campaign', jsonb_build_object(
      'name', campaign.name,
      'status', campaign.status,
      'ends_on', campaign.ends_on,
      'creator_target', campaign.creator_target,
      'deliverable_target', campaign.deliverable_target
    ),
    'assignment_statuses', (
      select coalesce(jsonb_agg(a.status::text order by a.id), '[]'::jsonb)
      from public.campaign_creators a
      where a.agency_id = run.agency_id and a.campaign_id = run.campaign_id
    ),
    'deliverables', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', d.id, 'kind', d.kind, 'platform', d.platform, 'due_on', d.due_on, 'status', d.status
      ) order by d.due_on, d.id), '[]'::jsonb)
      from public.deliverables d
      where d.agency_id = run.agency_id and d.campaign_id = run.campaign_id
    )
  ) into result;

  insert into public.agent_run_events
    (agency_id, run_id, event_type, source, attempt_count)
  values (run.agency_id, run.id, 'context_loaded', 'worker', run.attempt_count);
  return result;
end;
$$;

create function public.complete_agent_run(
  p_run_id uuid, p_lease_token uuid, p_result jsonb,
  p_provider_id text, p_model_id text, p_prompt_version text
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  run public.agent_runs%rowtype;
begin
  perform isha_private.require_agent_worker();
  select r.* into run from public.agent_runs r where r.id = p_run_id for update;
  if not found or run.status <> 'running' or run.lease_token is distinct from p_lease_token
    or run.lease_expires_at <= clock_timestamp() then
    raise exception 'Agent run lease is invalid or expired' using errcode = '40001';
  end if;
  perform isha_private.lock_agent_run_context(run.agency_id, run.actor_id, run.campaign_id);

  if p_result is null or jsonb_typeof(p_result) <> 'object'
    or not (p_result ?& array['summary', 'finding_keys', 'facts'])
    or p_result - array['summary', 'finding_keys', 'facts'] <> '{}'::jsonb
    or jsonb_typeof(p_result->'summary') <> 'string'
    or length(btrim(p_result->>'summary')) not between 1 and 1000
    or jsonb_typeof(p_result->'finding_keys') <> 'array'
    or jsonb_array_length(p_result->'finding_keys') > 3
    or jsonb_typeof(p_result->'facts') <> 'object'
    or isha_private.contains_agent_reasoning(p_result)
    or pg_column_size(p_result) > 65536
    or p_provider_id is null or length(btrim(p_provider_id)) not between 1 and 100
    or p_model_id is null or length(btrim(p_model_id)) not between 1 and 200
    or p_prompt_version is null or length(btrim(p_prompt_version)) not between 1 and 100 then
    raise exception 'Agent result does not match the permitted output schema' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_result->'finding_keys') as finding(value)
    where jsonb_typeof(finding.value) <> 'string'
      or finding.value #>> '{}' not in ('overdue', 'upcoming', 'attention')
  ) then
    raise exception 'Agent result contains an unknown finding reference' using errcode = '22023';
  end if;

  update public.agent_runs set status = 'completed', lease_token = null, lease_expires_at = null,
    result_json = p_result, provider_id = btrim(p_provider_id), model_id = btrim(p_model_id),
    prompt_version = btrim(p_prompt_version), failure_code = null, completed_at = clock_timestamp()
  where id = run.id;

  insert into public.agent_run_events
    (agency_id, run_id, event_type, source, attempt_count)
  values (run.agency_id, run.id, 'run_completed', 'worker', run.attempt_count);
  return run.id;
end;
$$;

create function public.fail_agent_run(
  p_run_id uuid, p_lease_token uuid, p_failure_code public.agent_run_failure_code,
  p_retry boolean default false
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  run public.agent_runs%rowtype;
  member_active boolean;
  campaign_status public.campaign_stage;
  timestamp_now timestamptz := clock_timestamp();
  retry_run boolean;
begin
  perform isha_private.require_agent_worker();
  select r.* into run from public.agent_runs r where r.id = p_run_id for update;
  if not found or run.status <> 'running' or run.lease_token is distinct from p_lease_token
    or run.lease_expires_at <= timestamp_now then
    raise exception 'Agent run lease is invalid or expired' using errcode = '40001';
  end if;
  if p_failure_code is null or p_failure_code = 'attempts_exhausted' then
    raise exception 'Failure code is not valid for this operation' using errcode = '22023';
  end if;

  perform 1 from public.agencies a where a.id = run.agency_id for share;
  if not found then raise exception 'Execution context is unavailable' using errcode = '42501'; end if;
  select exists (
    select 1 from public.memberships m
    where m.agency_id = run.agency_id and m.user_id = run.actor_id and m.revoked_at is null
      and m.role in ('owner', 'admin', 'manager')
  ) into member_active;
  select c.status into campaign_status from public.campaigns c
  where c.agency_id = run.agency_id and c.id = run.campaign_id for update;

  if p_failure_code = 'membership_revoked' then
    if member_active then raise exception 'Failure code does not match current membership' using errcode = '22023'; end if;
  elsif p_failure_code = 'campaign_unavailable' then
    if not member_active or campaign_status not in ('draft', 'completed', 'archived') then
      raise exception 'Failure code does not match current campaign access' using errcode = '22023';
    end if;
  else
    if not member_active then raise exception 'Initiating membership is no longer active' using errcode = '42501'; end if;
    if campaign_status in ('draft', 'completed', 'archived') then
      raise exception 'Campaign context is unavailable' using errcode = '42501';
    end if;
    if p_failure_code = 'invalid_timezone'
      and exists (select 1 from pg_catalog.pg_timezone_names t where t.name = run.timezone_used) then
      raise exception 'Failure code does not match the execution timezone' using errcode = '22023';
    end if;
  end if;

  retry_run := p_retry and p_failure_code in ('provider_unavailable', 'worker_error')
    and run.attempt_count < 3;
  if p_retry and p_failure_code not in ('provider_unavailable', 'worker_error') then
    raise exception 'This failure code cannot be retried' using errcode = '22023';
  end if;

  if retry_run then
    update public.agent_runs set status = 'queued', lease_token = null, lease_expires_at = null,
      available_at = timestamp_now + make_interval(secs => least(30, attempt_count * 5)),
      failure_code = null, completed_at = null
    where id = run.id;
    insert into public.agent_run_events
      (agency_id, run_id, event_type, source, attempt_count, failure_code)
    values (run.agency_id, run.id, 'retry_scheduled', 'worker', run.attempt_count, p_failure_code);
  else
    update public.agent_runs set status = 'failed', lease_token = null, lease_expires_at = null,
      failure_code = p_failure_code, completed_at = timestamp_now
    where id = run.id;
    insert into public.agent_run_events
      (agency_id, run_id, event_type, source, attempt_count, failure_code)
    values (run.agency_id, run.id, 'run_failed', 'worker', run.attempt_count, p_failure_code);
  end if;
  return run.id;
end;
$$;

revoke all on function isha_private.guard_agent_run_change(),
  isha_private.guard_agent_run_event(), isha_private.require_agent_worker(),
  isha_private.contains_agent_reasoning(jsonb),
  isha_private.lock_agent_run_context(uuid,uuid,uuid)
  from public, anon, authenticated, isha_agent_worker;

revoke all on function public.create_agent_run(uuid,uuid,uuid,text),
  public.claim_agent_run(integer), public.read_agent_run(uuid,uuid),
  public.complete_agent_run(uuid,uuid,jsonb,text,text,text),
  public.fail_agent_run(uuid,uuid,public.agent_run_failure_code,boolean)
  from public, anon, authenticated, isha_agent_worker;

revoke all on all tables in schema public from isha_agent_worker;
revoke all on all sequences in schema public from isha_agent_worker;
revoke all on all functions in schema public from isha_agent_worker;
grant usage on schema public to isha_agent_worker;
grant execute on function public.claim_agent_run(integer), public.read_agent_run(uuid,uuid),
  public.complete_agent_run(uuid,uuid,jsonb,text,text,text),
  public.fail_agent_run(uuid,uuid,public.agent_run_failure_code,boolean)
  to isha_agent_worker;
grant execute on function public.create_agent_run(uuid,uuid,uuid,text) to authenticated;

commit;
