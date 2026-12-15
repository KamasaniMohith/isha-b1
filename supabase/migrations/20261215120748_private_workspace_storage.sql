begin;

insert into storage.buckets (id, name, public, file_size_limit)
values ('workspace-private', 'workspace-private', false, 10485760);

-- Trusted registry for exact object keys. Document intake will populate it in Phase 1.
create table isha_private.workspace_storage_objects (
  object_key text primary key,
  agency_id uuid not null references public.agencies(id),
  finance_restricted boolean not null,
  check (
    split_part(object_key, '/', 1) = agency_id::text
    and object_key ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}$'
    and split_part(object_key, '/', 2)::uuid::text = split_part(object_key, '/', 2)
    and split_part(object_key, '/', 3)::uuid::text = split_part(object_key, '/', 3)
  )
);

create index workspace_storage_objects_agency on isha_private.workspace_storage_objects (agency_id);
alter table isha_private.workspace_storage_objects enable row level security;
revoke all on isha_private.workspace_storage_objects from public, anon, authenticated;

create function isha_private.can_read_workspace_object(p_object_key text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from isha_private.workspace_storage_objects as object
    join public.memberships as membership on membership.agency_id = object.agency_id
    where object.object_key = p_object_key
      and membership.user_id = (select isha_private.current_actor())
      and membership.revoked_at is null
      and (not object.finance_restricted or membership.finance_access)
  );
$$;

revoke all on function isha_private.can_read_workspace_object(text) from public, anon, authenticated;
grant execute on function isha_private.can_read_workspace_object(text) to authenticated;

create policy isha_workspace_storage_read on storage.objects
  for select to authenticated
  using (bucket_id = 'workspace-private' and isha_private.can_read_workspace_object(name));

-- Restrictive guards prevent generic policies from granting broader access to this bucket.
create policy isha_workspace_storage_read_guard on storage.objects as restrictive
  for select to public using (bucket_id <> 'workspace-private' or current_user = 'authenticated');

create policy isha_workspace_storage_registered_guard on storage.objects as restrictive
  for select to authenticated using (
    bucket_id <> 'workspace-private' or isha_private.can_read_workspace_object(name)
  );

create policy isha_workspace_storage_insert_guard on storage.objects as restrictive
  for insert to public with check (bucket_id <> 'workspace-private');

create policy isha_workspace_storage_update_guard on storage.objects as restrictive
  for update to public
  using (bucket_id <> 'workspace-private')
  with check (bucket_id <> 'workspace-private');

create policy isha_workspace_storage_delete_guard on storage.objects as restrictive
  for delete to public using (bucket_id <> 'workspace-private');

commit;
