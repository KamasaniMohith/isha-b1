begin;

create schema isha_private;
revoke all on schema isha_private from public, anon, authenticated;
grant usage on schema isha_private to authenticated;

create type public.workspace_role as enum ('owner', 'admin', 'manager', 'viewer');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.agencies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 100 and name !~ '[[:cntrl:]]'),
  timezone text not null default 'UTC',
  created_by uuid not null references auth.users(id),
  creation_request_id uuid not null,
  created_at timestamptz not null default now(),
  unique (created_by, creation_request_id)
);

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  user_id uuid not null references auth.users(id),
  role public.workspace_role not null,
  finance_access boolean not null default false,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (agency_id, id),
  unique (agency_id, user_id),
  check (role <> 'owner' or revoked_at is null)
);

create unique index memberships_one_owner on public.memberships (agency_id) where role = 'owner';
create index memberships_user_active on public.memberships (user_id, agency_id) where revoked_at is null;
create index memberships_user on public.memberships (user_id);

create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  actor_id uuid not null references auth.users(id),
  action text not null check (action in ('workspace.created', 'membership.saved', 'membership.revoked')),
  object_type text not null check (object_type in ('agency', 'membership')),
  object_id uuid not null,
  result text not null default 'succeeded' check (result = 'succeeded'),
  correlation_id uuid not null default gen_random_uuid(),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (agency_id, id)
);

create index audit_events_agency_created on public.audit_events (agency_id, created_at desc);
create index audit_events_actor on public.audit_events (actor_id);

alter table public.profiles enable row level security;
alter table public.agencies enable row level security;
alter table public.memberships enable row level security;
alter table public.audit_events enable row level security;

revoke all on public.profiles, public.agencies, public.memberships, public.audit_events
  from public, anon, authenticated;
grant select on public.profiles, public.memberships, public.audit_events to authenticated;
grant select (id, name, timezone, created_at) on public.agencies to authenticated;

create function isha_private.current_actor()
returns uuid
language sql stable security invoker set search_path = ''
as $$
  select case when (auth.jwt() ->> 'is_anonymous') is distinct from 'true' then auth.uid() end;
$$;

create function isha_private.workspace_role(p_agency_id uuid)
returns public.workspace_role
language sql stable security definer set search_path = ''
as $$
  select membership.role
  from public.memberships as membership
  where membership.agency_id = p_agency_id
    and membership.user_id = (select isha_private.current_actor())
    and membership.revoked_at is null;
$$;

revoke all on function isha_private.current_actor() from public, anon, authenticated;
revoke all on function isha_private.workspace_role(uuid) from public, anon, authenticated;
grant execute on function isha_private.current_actor() to authenticated;
grant execute on function isha_private.workspace_role(uuid) to authenticated;

create policy profiles_read_self on public.profiles
  for select to authenticated using (id = (select isha_private.current_actor()));

create policy agencies_read_member on public.agencies
  for select to authenticated using (isha_private.workspace_role(id) is not null);

create policy memberships_read_self_or_team_admin on public.memberships
  for select to authenticated using (
    (user_id = (select isha_private.current_actor()) and revoked_at is null)
    or isha_private.workspace_role(agency_id) in ('owner', 'admin')
  );

create policy audit_read_team_admin on public.audit_events
  for select to authenticated using (isha_private.workspace_role(agency_id) in ('owner', 'admin'));

create function isha_private.create_user_profile()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function isha_private.create_user_profile() from public, anon, authenticated;
create trigger isha_create_user_profile after insert on auth.users
  for each row execute function isha_private.create_user_profile();

insert into public.profiles (id) select id from auth.users on conflict (id) do nothing;

create function isha_private.create_workspace(p_name text, p_request_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := isha_private.current_actor();
  workspace_name text := btrim(p_name);
  workspace_id uuid;
  original_name text;
begin
  if actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_request_id is null or workspace_name is null or char_length(workspace_name) not between 2 and 100
      or workspace_name ~ '[[:cntrl:]]' then
    raise exception 'Invalid workspace details' using errcode = '22023';
  end if;

  insert into public.agencies (name, created_by, creation_request_id)
  values (workspace_name, actor, p_request_id)
  on conflict (created_by, creation_request_id) do nothing
  returning id into workspace_id;

  if not found then
    select id, name into workspace_id, original_name
    from public.agencies where created_by = actor and creation_request_id = p_request_id;

    if original_name is distinct from workspace_name then
      raise exception 'Request ID is already bound to different details' using errcode = '22023';
    end if;
    return workspace_id;
  end if;

  insert into public.memberships (agency_id, user_id, role, finance_access)
  values (workspace_id, actor, 'owner', true);

  insert into public.audit_events (agency_id, actor_id, action, object_type, object_id, correlation_id)
  values (workspace_id, actor, 'workspace.created', 'agency', workspace_id, p_request_id);

  return workspace_id;
end;
$$;

create function public.create_workspace(p_name text, p_request_id uuid)
returns uuid
language sql security invoker set search_path = ''
as $$
  select isha_private.create_workspace(p_name, p_request_id);
$$;

create function isha_private.update_workspace_membership(
  p_agency_id uuid, p_user_id uuid, p_role public.workspace_role, p_finance_access boolean
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := isha_private.current_actor();
  actor_role public.workspace_role;
  previous public.memberships%rowtype;
  membership_id uuid;
  audit_action text;
begin
  if actor is null or p_user_id is null or actor = p_user_id then
    raise exception 'Membership change is not allowed' using errcode = '42501';
  end if;
  if p_finance_access is null or (p_role is null and p_finance_access) then
    raise exception 'Invalid finance permission' using errcode = '22023';
  end if;

  -- Check before taking a tenant lock, then recheck after concurrent changes.
  actor_role := isha_private.workspace_role(p_agency_id);
  if actor_role is null or actor_role not in ('owner', 'admin') then
    raise exception 'Membership change is not allowed' using errcode = '42501';
  end if;

  perform id from public.agencies where id = p_agency_id for update;
  actor_role := isha_private.workspace_role(p_agency_id);
  if actor_role is null or actor_role not in ('owner', 'admin') then
    raise exception 'Membership change is not allowed' using errcode = '42501';
  end if;

  select * into previous from public.memberships
  where agency_id = p_agency_id and user_id = p_user_id;

  if p_role = 'owner' or previous.role = 'owner'
    or (actor_role = 'admin' and (coalesce(p_role = 'admin', false) or p_finance_access
        or coalesce(previous.role = 'admin' or previous.finance_access, false))) then
    raise exception 'Membership change is not allowed' using errcode = '42501';
  end if;

  if p_role is null then
    if previous.id is null or previous.revoked_at is not null then
      return;
    end if;
    update public.memberships set revoked_at = now(), finance_access = false
    where agency_id = p_agency_id and id = previous.id returning id into membership_id;
    audit_action := 'membership.revoked';
  else
    if previous.id is not null and previous.revoked_at is null
      and previous.role = p_role and previous.finance_access = p_finance_access then
      return;
    end if;

    insert into public.memberships (agency_id, user_id, role, finance_access)
    values (p_agency_id, p_user_id, p_role, p_finance_access)
    on conflict (agency_id, user_id) do update
      set role = excluded.role, finance_access = excluded.finance_access, revoked_at = null
    returning id into membership_id;
    audit_action := 'membership.saved';
  end if;

  insert into public.audit_events (agency_id, actor_id, action, object_type, object_id, details)
  values (p_agency_id, actor, audit_action, 'membership', membership_id, jsonb_build_object(
    'previous_role', previous.role, 'previous_finance_access', previous.finance_access,
    'role', p_role, 'finance_access', p_finance_access
  ));
end;
$$;

create function public.update_workspace_membership(
  p_agency_id uuid, p_user_id uuid, p_role public.workspace_role, p_finance_access boolean
)
returns void
language sql security invoker set search_path = ''
as $$
  select isha_private.update_workspace_membership(p_agency_id, p_user_id, p_role, p_finance_access);
$$;

revoke all on function isha_private.create_workspace(text, uuid),
  public.create_workspace(text, uuid),
  isha_private.update_workspace_membership(uuid, uuid, public.workspace_role, boolean),
  public.update_workspace_membership(uuid, uuid, public.workspace_role, boolean)
  from public, anon, authenticated;
grant execute on function isha_private.create_workspace(text, uuid),
  public.create_workspace(text, uuid),
  isha_private.update_workspace_membership(uuid, uuid, public.workspace_role, boolean),
  public.update_workspace_membership(uuid, uuid, public.workspace_role, boolean) to authenticated;

commit;
