begin;

create type public.client_status as enum ('active','inactive','archived');
create type public.campaign_stage as enum ('draft','planning','sourcing','recruitment','production','review','publishing','reporting','completed','archived');
create type public.relationship_stage as enum ('discovered','shortlisted','contacted','responded','negotiating','confirmed','active','previous','archived');
create type public.participation_stage as enum ('shortlisted','invited','confirmed','active','completed','declined','archived');
create type public.deliverable_stage as enum ('pending','submitted','in_review','revision_requested','approved','published','cancelled');

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  name text not null check (length(btrim(name)) between 2 and 120),
  industry text check (length(industry) <= 120),
  website text check (length(website) <= 2048 and website ~* '^https?://[^[:space:]]+$'),
  contact_name text check (length(contact_name) <= 120),
  contact_email text check (length(contact_email) <= 254 and contact_email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  contact_phone text check (length(contact_phone) <= 60),
  notes text check (length(notes) <= 8000),
  status public.client_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (agency_id, id)
);

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  client_id uuid not null,
  name text not null check (length(btrim(name)) between 2 and 120),
  manager_id uuid,
  objectives text check (length(objectives) <= 8000),
  starts_on date,
  ends_on date,
  creator_target integer not null default 0 check (creator_target between 0 and 100000),
  deliverable_target integer not null default 0 check (deliverable_target between 0 and 100000),
  brief text check (length(brief) <= 30000),
  status public.campaign_stage not null default 'draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (agency_id, id),
  foreign key (agency_id, client_id) references public.clients(agency_id, id),
  foreign key (agency_id, manager_id) references public.memberships(agency_id, user_id),
  check (ends_on >= starts_on)
);

create table public.creators (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  name text not null check (length(btrim(name)) between 2 and 120),
  email text check (length(email) <= 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  phone text check (length(phone) <= 60),
  location text check (length(location) <= 160),
  niche text check (length(niche) <= 120),
  tags text check (length(tags) <= 600),
  followers integer check (followers >= 0),
  engagement_percent numeric(5,2) check (engagement_percent between 0 and 100),
  relationship_owner_id uuid,
  notes text check (length(notes) <= 8000),
  status public.relationship_stage not null default 'discovered',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (agency_id, id),
  foreign key (agency_id, relationship_owner_id) references public.memberships(agency_id, user_id)
);

create table public.creator_handles (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  creator_id uuid not null,
  platform text not null check (length(btrim(platform)) between 2 and 40),
  handle text not null check (ltrim(btrim(handle), '@') ~ '^[A-Za-z0-9_.-]{1,160}$'),
  platform_key text generated always as (lower(btrim(platform))) stored,
  handle_key text generated always as (lower(ltrim(btrim(handle), '@'))) stored,
  created_at timestamptz not null default now(),
  unique (agency_id, platform_key, handle_key),
  foreign key (agency_id, creator_id) references public.creators(agency_id, id)
);

create table public.campaign_creators (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  campaign_id uuid not null,
  creator_id uuid not null,
  requirements text check (length(requirements) <= 8000),
  status public.participation_stage not null default 'shortlisted',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (agency_id, campaign_id, creator_id),
  unique (agency_id, campaign_id, id),
  foreign key (agency_id, campaign_id) references public.campaigns(agency_id, id),
  foreign key (agency_id, creator_id) references public.creators(agency_id, id)
);

create table public.deliverables (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  campaign_id uuid not null,
  assignment_id uuid not null,
  kind text not null check (length(btrim(kind)) between 2 and 80),
  platform text not null check (length(btrim(platform)) between 2 and 40),
  description text check (length(description) <= 8000),
  due_on date not null,
  status public.deliverable_stage not null default 'pending',
  revision integer not null default 0 check (revision >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (agency_id, campaign_id, id),
  foreign key (agency_id, campaign_id, assignment_id) references public.campaign_creators(agency_id, campaign_id, id)
);

create table public.deliverable_history (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  campaign_id uuid not null,
  deliverable_id uuid not null,
  stage public.deliverable_stage not null check (stage <> 'pending'),
  expected_version integer not null check (expected_version > 0),
  revision integer not null check (revision >= 0),
  actor_id uuid not null references auth.users(id),
  recorded_at timestamptz not null,
  occurred_on date,
  url text check (length(url) <= 2048 and url ~* '^https?://[^[:space:]]+$'),
  notes text check (length(notes) <= 8000),
  evidence_label text check (length(evidence_label) <= 200),
  evidence_url text check (length(evidence_url) <= 2048 and evidence_url ~* '^https?://[^[:space:]]+$'),
  check ((stage in ('submitted','published')) = (url is not null)),
  check (stage <> 'revision_requested' or nullif(btrim(notes), '') is not null),
  check (evidence_url is null or nullif(btrim(evidence_label), '') is not null),
  unique (agency_id, campaign_id, deliverable_id, expected_version),
  foreign key (agency_id, campaign_id, deliverable_id) references public.deliverables(agency_id, campaign_id, id)
);

create table public.campaign_budgets (
  agency_id uuid not null references public.agencies(id),
  campaign_id uuid not null,
  amount numeric(14,2) not null check (amount >= 0 and amount <> 'NaN'::numeric),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  primary key (agency_id, campaign_id),
  foreign key (agency_id, campaign_id) references public.campaigns(agency_id, id)
);

create table public.creator_rates (
  agency_id uuid not null references public.agencies(id),
  creator_id uuid not null,
  amount numeric(14,2) not null check (amount >= 0 and amount <> 'NaN'::numeric),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  primary key (agency_id, creator_id),
  foreign key (agency_id, creator_id) references public.creators(agency_id, id)
);

create table public.assignment_terms (
  agency_id uuid not null references public.agencies(id),
  campaign_id uuid not null,
  assignment_id uuid not null,
  amount numeric(14,2) not null check (amount >= 0 and amount <> 'NaN'::numeric),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  terms text check (length(terms) <= 8000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  primary key (agency_id, campaign_id, assignment_id),
  foreign key (agency_id, campaign_id, assignment_id) references public.campaign_creators(agency_id, campaign_id, id)
);

create table public.operational_activity (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  campaign_id uuid,
  entity_type text not null,
  entity_id uuid not null,
  actor_id uuid not null references auth.users(id),
  action text not null,
  previous_state text,
  state text,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (agency_id, campaign_id) references public.campaigns(agency_id, id)
);

create index clients_agency_status_name on public.clients (agency_id, status, name);
create index campaigns_agency_status on public.campaigns (agency_id, status, ends_on);
create index campaigns_client on public.campaigns (agency_id, client_id);
create index campaigns_manager on public.campaigns (agency_id, manager_id);
create index creators_agency_status_name on public.creators (agency_id, status, name);
create index creators_relationship_owner on public.creators (agency_id, relationship_owner_id);
create index creator_handles_creator on public.creator_handles (agency_id, creator_id);
create index assignments_creator on public.campaign_creators (agency_id, creator_id);
create index deliverables_assignment on public.deliverables (agency_id, campaign_id, assignment_id);
create index deliverables_deadline on public.deliverables (agency_id, due_on, status);
create index activity_recent on public.operational_activity (agency_id, created_at desc, id desc);
create index activity_campaign on public.operational_activity (agency_id, campaign_id, created_at desc, id desc);
create index activity_entity on public.operational_activity (agency_id, entity_type, entity_id, created_at desc);

create function isha_private.has_operational_finance(p_agency_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.memberships
    where agency_id = p_agency_id and user_id = (select isha_private.current_actor())
      and revoked_at is null and finance_access);
$$;

revoke all on function isha_private.has_operational_finance(uuid) from public, anon, authenticated;
grant execute on function isha_private.has_operational_finance(uuid) to authenticated;

do $$
declare
  target text;
  read_rule text;
  write_rule text;
begin
  foreach target in array array['clients','campaigns','creators','creator_handles','campaign_creators','deliverables',
    'deliverable_history','operational_activity','campaign_budgets','creator_rates','assignment_terms'] loop
    read_rule := 'isha_private.workspace_role(agency_id) is not null';
    write_rule := 'isha_private.workspace_role(agency_id) in (''owner'', ''admin'', ''manager'')';
    if target in ('campaign_budgets','creator_rates','assignment_terms') then
      read_rule := 'isha_private.has_operational_finance(agency_id)';
      write_rule := write_rule || ' and ' || read_rule;
    end if;
    execute format('alter table public.%I enable row level security', target);
    execute format('revoke all on public.%I from public, anon, authenticated', target);
    execute format('grant select on public.%I to authenticated', target);
    execute format('create policy operation_read on public.%I for select to authenticated using (%s)', target, read_rule);
    if target <> 'operational_activity' then
      execute format('create policy operation_insert on public.%I for insert to authenticated with check (%s)', target, write_rule);
    end if;
    if target not in ('operational_activity','deliverable_history') then
      execute format('create policy operation_update on public.%I for update to authenticated using (%s) with check (%s)',
        target, write_rule, write_rule);
    end if;
  end loop;
end;
$$;

grant insert (agency_id, name, industry, website, contact_name, contact_email, contact_phone, notes, status),
  update (name, industry, website, contact_name, contact_email, contact_phone, notes, status) on public.clients to authenticated;
grant insert (agency_id, client_id, name, manager_id, objectives, starts_on, ends_on, creator_target, deliverable_target, brief),
  update (client_id, name, manager_id, objectives, starts_on, ends_on, creator_target, deliverable_target, brief, status)
  on public.campaigns to authenticated;
grant insert (agency_id, name, email, phone, location, niche, tags, followers, engagement_percent, relationship_owner_id, notes),
  update (name, email, phone, location, niche, tags, followers, engagement_percent, relationship_owner_id, notes, status)
  on public.creators to authenticated;
grant insert (agency_id, creator_id, platform, handle), update (platform, handle) on public.creator_handles to authenticated;
grant insert (agency_id, campaign_id, creator_id, requirements), update (requirements, status) on public.campaign_creators to authenticated;
grant insert (agency_id, campaign_id, assignment_id, kind, platform, description, due_on),
  update (kind, platform, description, due_on) on public.deliverables to authenticated;
grant insert (agency_id, campaign_id, deliverable_id, stage, expected_version, occurred_on, url, notes, evidence_label, evidence_url)
  on public.deliverable_history to authenticated;
grant insert (agency_id, campaign_id, amount, currency), update (amount, currency) on public.campaign_budgets to authenticated;
grant insert (agency_id, creator_id, amount, currency), update (amount, currency) on public.creator_rates to authenticated;
grant insert (agency_id, campaign_id, assignment_id, amount, currency, terms), update (amount, currency, terms)
  on public.assignment_terms to authenticated;

-- The Phase 0 membership mutation locks the same agency row exclusively.
create function isha_private.lock_operations_access(p_agency_id uuid, p_finance boolean default false)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not coalesce(isha_private.workspace_role(p_agency_id) in ('owner','admin','manager'), false) then
    raise exception 'Operation not permitted' using errcode = '42501';
  end if;
  perform 1 from public.agencies where id = p_agency_id for share;
  if not coalesce(isha_private.workspace_role(p_agency_id) in ('owner','admin','manager'), false)
    or (p_finance and not isha_private.has_operational_finance(p_agency_id)) then
    raise exception 'Operation not permitted' using errcode = '42501';
  end if;
end;
$$;

create function isha_private.guard_operational_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  stages public.campaign_stage[] := enum_range(null::public.campaign_stage);
  campaign_status public.campaign_stage;
  assignment_status public.participation_stage;
  related_member uuid;
  available boolean;
begin
  perform isha_private.lock_operations_access(new.agency_id, tg_table_name in ('campaign_budgets','creator_rates','assignment_terms'));
  if tg_op = 'UPDATE' and tg_table_name <> 'creator_handles' then
    if to_jsonb(old)->>'status' = 'archived' then
      raise exception 'Archived records are read-only' using errcode = '23514';
    end if;
    new.updated_at := clock_timestamp();
    new.version := old.version + 1;
  end if;

  if tg_table_name = 'campaigns' then
    if tg_op = 'INSERT' or new.client_id is distinct from old.client_id then
      select status <> 'archived' into available from public.clients
      where agency_id = new.agency_id and id = new.client_id for share;
      if available is false then raise exception 'Client is archived' using errcode = '23514'; end if;
    end if;
    if tg_op = 'UPDATE' and new.status is distinct from old.status then
      if new.status <> 'archived' and array_position(stages, new.status) <> array_position(stages, old.status) + 1 then
        raise exception 'Campaign must advance one stage at a time' using errcode = '23514', detail = 'campaign_stage_order';
      end if;

      -- Deliverable writes take a shared lock on this campaign row before changing work.
      if new.status in ('completed','archived') and exists (
        select 1 from public.deliverables
        where agency_id = new.agency_id and campaign_id = new.id and status not in ('published','cancelled')
      ) then
        raise exception 'Publish or cancel all open deliverables before closing the campaign'
          using errcode = '23514', detail = 'campaign_open_deliverables';
      end if;
    end if;
    if tg_op = 'INSERT' or new.manager_id is distinct from old.manager_id then related_member := new.manager_id; end if;
  elsif tg_table_name = 'creators' then
    if tg_op = 'INSERT' or new.relationship_owner_id is distinct from old.relationship_owner_id then
      related_member := new.relationship_owner_id;
    end if;
  end if;

  if related_member is not null and not exists (
    select 1 from public.memberships where agency_id = new.agency_id and user_id = related_member
      and revoked_at is null and role in ('owner','admin','manager')
  ) then
    raise exception 'Select an active operations member' using errcode = '23514';
  end if;

  if tg_table_name in ('creator_handles','creator_rates') or (tg_table_name = 'campaign_creators' and tg_op = 'INSERT') then
    select status <> 'archived' into available from public.creators
    where agency_id = new.agency_id and id = new.creator_id for share;
    if available is false then raise exception 'Creator is archived' using errcode = '23514'; end if;
  end if;

  if tg_table_name in ('campaign_creators','deliverables','campaign_budgets','assignment_terms') then
    select status into campaign_status from public.campaigns where agency_id = new.agency_id and id = new.campaign_id for share;
    if campaign_status = 'archived' then
      raise exception 'Campaign is archived' using errcode = '23514', detail = 'campaign_archived';
    end if;
    if campaign_status = 'completed' and tg_table_name = 'deliverables' and tg_op = 'INSERT' then
      raise exception 'New deliverables cannot be added to a completed campaign'
        using errcode = '23514', detail = 'campaign_deliverables_closed';
    end if;
  end if;

  if tg_table_name = 'campaign_creators' and tg_op = 'UPDATE' then
    if new.status is distinct from old.status and new.status in ('archived','declined') and exists (
      select 1 from public.deliverables
      where agency_id = new.agency_id and campaign_id = new.campaign_id and assignment_id = new.id
        and status not in ('published','cancelled')
    ) then
      raise exception 'Finish or cancel open deliverables before deactivating the assignment' using errcode = '23514';
    end if;
  end if;

  if tg_table_name in ('deliverables','assignment_terms') then
    select status into assignment_status from public.campaign_creators
    where agency_id = new.agency_id and campaign_id = new.campaign_id and id = new.assignment_id for share;
    if assignment_status in ('archived','declined') then
      raise exception 'Assignment is inactive' using errcode = '23514';
    end if;
  end if;

  if tg_table_name = 'deliverables' and tg_op = 'UPDATE' then
    if old.status in ('published','cancelled') then
      raise exception 'Final deliverables are read-only' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create function isha_private.apply_deliverable_history()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  item public.deliverables%rowtype;
  eligible boolean;
begin
  perform isha_private.lock_operations_access(new.agency_id);
  select * into item from public.deliverables
  where agency_id = new.agency_id and campaign_id = new.campaign_id and id = new.deliverable_id for update;
  if not found then raise exception 'Deliverable is unavailable' using errcode = '23503'; end if;
  if new.expected_version <> item.version then
    raise exception 'Deliverable changed. Reload before trying again.' using errcode = '40001';
  end if;
  eligible := case item.status
    when 'pending' then new.stage in ('submitted','cancelled')
    when 'submitted' then new.stage in ('in_review','revision_requested','approved','cancelled')
    when 'in_review' then new.stage in ('revision_requested','approved','cancelled')
    when 'revision_requested' then new.stage in ('submitted','cancelled')
    when 'approved' then new.stage in ('published','cancelled')
    else false end;
  if not eligible then raise exception 'Invalid deliverable transition' using errcode = '23514'; end if;
  new.actor_id := isha_private.current_actor();
  new.recorded_at := clock_timestamp();
  new.revision := item.revision + case when new.stage = 'submitted' then 1 else 0 end;
  if new.stage in ('submitted','published') and new.occurred_on is null then
    select (new.recorded_at at time zone timezone)::date into new.occurred_on from public.agencies where id = new.agency_id;
  end if;
  update public.deliverables set status = new.stage, revision = new.revision
  where agency_id = new.agency_id and campaign_id = new.campaign_id and id = new.deliverable_id;
  return new;
end;
$$;

create function isha_private.record_operational_activity()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := isha_private.current_actor();
  campaign uuid;
  event_action text := case tg_op when 'INSERT' then 'created' else 'updated' end;
  entity text := case tg_table_name
    when 'clients' then 'client' when 'campaigns' then 'campaign'
    when 'creators' then 'creator' when 'creator_handles' then 'creator'
    when 'campaign_creators' then 'assignment' else 'deliverable' end;
  entity_id uuid := new.id;
  before_state text;
  after_state text := to_jsonb(new)->>'status';
begin
  if actor is null then return new; end if;
  if tg_op = 'UPDATE' then before_state := to_jsonb(old)->>'status'; end if;
  if tg_table_name = 'campaigns' then
    campaign := new.id;
  elsif tg_table_name in ('campaign_creators','deliverables','deliverable_history') then
    campaign := new.campaign_id;
  end if;
  if tg_table_name = 'deliverable_history' then
    entity_id := new.deliverable_id;
    after_state := new.stage::text;
    event_action := after_state;
  elsif tg_table_name = 'creator_handles' then
    entity_id := new.creator_id;
    event_action := case tg_op when 'INSERT' then 'handle_added' else 'handle_updated' end;
  elsif tg_table_name = 'deliverables' and tg_op = 'UPDATE' and before_state is distinct from after_state then
    return new;
  elsif tg_op = 'UPDATE' and before_state is distinct from after_state then
    event_action := case after_state when 'archived' then 'archived' else 'stage_changed' end;
  end if;
  insert into public.operational_activity (agency_id, campaign_id, entity_type, entity_id, actor_id, action, previous_state, state)
  values (new.agency_id, campaign, entity, entity_id, actor, event_action, before_state, after_state);
  return new;
end;
$$;

do $$
declare target text;
begin
  foreach target in array array['clients','campaigns','creators','creator_handles','campaign_creators','deliverables',
    'campaign_budgets','creator_rates','assignment_terms'] loop
    execute format('create trigger operation_guard before insert or update on public.%I for each row execute function isha_private.guard_operational_change()', target);
  end loop;
  foreach target in array array['clients','campaigns','creators','creator_handles','campaign_creators','deliverables','deliverable_history'] loop
    execute format('create trigger operation_activity after insert or update on public.%I for each row execute function isha_private.record_operational_activity()', target);
  end loop;
end;
$$;

create trigger deliverable_history_transition before insert on public.deliverable_history
for each row execute function isha_private.apply_deliverable_history();

revoke all on function isha_private.lock_operations_access(uuid,boolean), isha_private.guard_operational_change(),
  isha_private.record_operational_activity(), isha_private.apply_deliverable_history() from public, anon, authenticated;

create function public.create_creator_profile(p_agency_id uuid, p_name text, p_platform text, p_handle text, p_profile jsonb)
returns uuid language plpgsql security invoker set search_path = ''
as $$
declare
  creator uuid;
  profile public.creators%rowtype;
begin
  profile := jsonb_populate_record(null::public.creators, p_profile);
  insert into public.creators (agency_id, name, email, phone, location, niche, tags, followers,
    engagement_percent, relationship_owner_id, notes)
  values (p_agency_id, p_name, profile.email, profile.phone, profile.location, profile.niche, profile.tags,
    profile.followers, profile.engagement_percent, profile.relationship_owner_id, profile.notes)
  returning id into creator;
  insert into public.creator_handles (agency_id, creator_id, platform, handle)
  values (p_agency_id, creator, p_platform, p_handle);
  return creator;
end;
$$;

create function isha_private.operational_assignees(p_agency_id uuid)
returns table(user_id uuid, role public.workspace_role)
language sql stable security definer set search_path = ''
as $$
  select m.user_id, m.role from public.memberships m
  where m.agency_id = p_agency_id and m.revoked_at is null and m.role in ('owner','admin','manager')
    and isha_private.workspace_role(p_agency_id) is not null
  order by m.created_at, m.user_id;
$$;

create function public.operational_assignees(p_agency_id uuid)
returns table(user_id uuid, role public.workspace_role)
language sql stable security invoker set search_path = ''
as $$ select * from isha_private.operational_assignees(p_agency_id); $$;

revoke all on function public.create_creator_profile(uuid,text,text,text,jsonb),
  public.operational_assignees(uuid), isha_private.operational_assignees(uuid) from public, anon, authenticated;
grant execute on function public.create_creator_profile(uuid,text,text,text,jsonb),
  public.operational_assignees(uuid), isha_private.operational_assignees(uuid) to authenticated;

commit;
