-- Transactional, fictional fixtures. Run only on a disposable PostgreSQL test database.
begin;

insert into auth.users (id, email) values
  ('a0000000-0000-4000-8000-000000000001', 'bloom-owner@example.test'),
  ('a0000000-0000-4000-8000-000000000002', 'cedar-owner@example.test'),
  ('a0000000-0000-4000-8000-000000000003', 'bloom-admin@example.test'),
  ('a0000000-0000-4000-8000-000000000004', 'bloom-viewer@example.test');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select set_config('isha_tests.bloom', public.create_workspace('Bloom Media', 'b0000000-0000-4000-8000-000000000001')::text, true);

do $$
declare
  bloom uuid := current_setting('isha_tests.bloom')::uuid;
begin
  if public.create_workspace('Bloom Media', 'b0000000-0000-4000-8000-000000000001') <> bloom then
    raise exception 'Workspace retry changed the workspace';
  end if;
  if (select count(*) from public.memberships where agency_id = bloom and role = 'owner') <> 1
    or (select count(*) from public.audit_events where agency_id = bloom and action = 'workspace.created') <> 1
    or (select count(*) from public.profiles) <> 1 then
    raise exception 'Workspace, owner, profile or audit invariant failed';
  end if;
  begin
    perform public.create_workspace('Tampered name', 'b0000000-0000-4000-8000-000000000001');
    raise exception 'Changed retry payload was accepted';
  exception when invalid_parameter_value then null;
  end;
  perform public.update_workspace_membership(bloom, 'a0000000-0000-4000-8000-000000000003', 'admin', false);
  perform public.update_workspace_membership(bloom, 'a0000000-0000-4000-8000-000000000004', 'viewer', false);
  if exists (select 1 from public.memberships where agency_id = bloom and role <> 'owner' and finance_access) then
    raise exception 'A non-owner membership received finance access without a grant';
  end if;
  begin
    perform public.update_workspace_membership(bloom, 'a0000000-0000-4000-8000-000000000001', 'admin', false);
    raise exception 'Owner modified their own membership';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select set_config('isha_tests.cedar', public.create_workspace('Cedar Studio', 'b0000000-0000-4000-8000-000000000002')::text, true);

do $$
declare
  cedar uuid := current_setting('isha_tests.cedar')::uuid;
  bloom uuid := current_setting('isha_tests.bloom')::uuid;
begin
  if exists (select 1 from public.agencies where id = bloom)
    or exists (select 1 from public.memberships where agency_id = bloom)
    or exists (select 1 from public.audit_events where agency_id = bloom) then
    raise exception 'Cross-agency records visible';
  end if;
  begin
    perform public.update_workspace_membership(bloom, 'a0000000-0000-4000-8000-000000000004', 'manager', true);
    raise exception 'Cross-agency membership mutation was accepted';
  exception when insufficient_privilege then null;
  end;
  perform public.update_workspace_membership(cedar, 'a0000000-0000-4000-8000-000000000004', 'viewer', false);
end $$;

reset role;
create policy fixture_generic_read on storage.objects for select to anon, authenticated using (true);
create policy fixture_generic_write on storage.objects for insert to authenticated with check (true);
create policy fixture_generic_update on storage.objects for update to authenticated using (true) with check (true);
create policy fixture_generic_delete on storage.objects for delete to authenticated using (true);

insert into isha_private.workspace_storage_objects (agency_id, object_key, finance_restricted) values
  (current_setting('isha_tests.bloom')::uuid, current_setting('isha_tests.bloom') || '/aa000000-0000-4000-8000-000000000001/aa000000-0000-4000-8000-000000000001', false),
  (current_setting('isha_tests.bloom')::uuid, current_setting('isha_tests.bloom') || '/aa000000-0000-4000-8000-000000000001/aa000000-0000-4000-8000-000000000002', true),
  (current_setting('isha_tests.cedar')::uuid, current_setting('isha_tests.cedar') || '/aa000000-0000-4000-8000-000000000001/aa000000-0000-4000-8000-000000000001', false),
  (current_setting('isha_tests.cedar')::uuid, current_setting('isha_tests.cedar') || '/aa000000-0000-4000-8000-000000000001/aa000000-0000-4000-8000-000000000002', true);

insert into storage.objects (bucket_id, name)
select 'workspace-private', object_key from isha_private.workspace_storage_objects;

insert into storage.objects (bucket_id, name) values ('workspace-private',
  current_setting('isha_tests.bloom') || '/aa000000-0000-4000-8000-000000000001/aa000000-0000-4000-8000-000000000003');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

do $$
declare
  cedar text := current_setting('isha_tests.cedar');
  bloom text := current_setting('isha_tests.bloom');
  finance_suffix constant text := '/aa000000-0000-4000-8000-000000000001/aa000000-0000-4000-8000-000000000002';
begin
  if not exists (select 1 from storage.objects where bucket_id = 'workspace-private' and name = cedar || finance_suffix) then
    raise exception 'Cedar owner could not read their registered finance object';
  end if;
  if exists (select 1 from storage.objects where bucket_id = 'workspace-private' and split_part(name, '/', 1) = bloom) then
    raise exception 'Cedar owner accessed Bloom storage';
  end if;

  perform set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  if not exists (select 1 from storage.objects where bucket_id = 'workspace-private' and name = bloom || finance_suffix) then
    raise exception 'Bloom owner could not read their registered finance object';
  end if;
  if exists (select 1 from storage.objects where bucket_id = 'workspace-private' and split_part(name, '/', 1) = cedar) then
    raise exception 'Bloom owner accessed Cedar storage';
  end if;
end $$;

select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
do $$
declare
  bloom uuid := current_setting('isha_tests.bloom')::uuid;
  cedar uuid := current_setting('isha_tests.cedar')::uuid;
begin
  if (select count(*) from public.agencies where id in (bloom, cedar)) <> 2
    or (select count(*) from public.memberships where agency_id in (bloom, cedar)) <> 2
    or exists (select 1 from public.audit_events)
    or (select count(*) from storage.objects where bucket_id = 'workspace-private') <> 2 then
    raise exception 'Viewer switching, team scope, audit scope or restricted storage failed';
  end if;
  begin
    update public.memberships set role = 'owner' where agency_id = bloom;
    raise exception 'Direct membership change was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.update_workspace_membership(bloom, 'a0000000-0000-4000-8000-000000000004', 'admin', true);
    raise exception 'Self-escalation was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('workspace-private', bloom::text || '/unauthorized');
    raise exception 'Storage insertion was allowed';
  exception when insufficient_privilege then null;
  end;
  update storage.objects set name = name || '/unauthorized' where bucket_id = 'workspace-private';
  if found then raise exception 'Storage update was allowed'; end if;
  delete from storage.objects where bucket_id = 'workspace-private';
  if found then raise exception 'Storage deletion was allowed'; end if;
end $$;

select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
do $$
declare
  bloom uuid := current_setting('isha_tests.bloom')::uuid;
begin
  begin
    perform public.update_workspace_membership(bloom, 'a0000000-0000-4000-8000-000000000001', null, false);
    raise exception 'Admin revoked the owner';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.update_workspace_membership(bloom, 'a0000000-0000-4000-8000-000000000004', 'admin', false);
    raise exception 'Admin granted an admin role';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.update_workspace_membership(bloom, 'a0000000-0000-4000-8000-000000000004', 'viewer', true);
    raise exception 'Admin granted finance permission';
  exception when insufficient_privilege then null;
  end;
  perform public.update_workspace_membership(bloom, 'a0000000-0000-4000-8000-000000000004', 'manager', false);
end $$;

select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.update_workspace_membership(current_setting('isha_tests.bloom')::uuid, 'a0000000-0000-4000-8000-000000000004', 'viewer', true);

select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
do $$
begin
  if (select count(*) from storage.objects where bucket_id = 'workspace-private') <> 3 then
    raise exception 'Explicit finance grant did not permit the approved object';
  end if;
end $$;

select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.update_workspace_membership(current_setting('isha_tests.bloom')::uuid, 'a0000000-0000-4000-8000-000000000004', null, false);

select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
do $$
begin
  if exists (select 1 from public.agencies where id = current_setting('isha_tests.bloom')::uuid)
    or (select count(*) from storage.objects where bucket_id = 'workspace-private') <> 1 then
    raise exception 'Revoked membership retained workspace or storage access';
  end if;
end $$;

select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000004","role":"authenticated","is_anonymous":true}', true);
do $$
begin
  if exists (select 1 from public.agencies) then raise exception 'Anonymous session accessed workspaces'; end if;
  begin
    perform public.create_workspace('Anonymous', 'b0000000-0000-4000-8000-000000000003');
    raise exception 'Anonymous session created a workspace';
  exception when insufficient_privilege then null;
  end;
end $$;

set local role anon;
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'workspace-private') then
    raise exception 'Anonymous API role could read files';
  end if;
  begin
    perform public.create_workspace('Anonymous', 'b0000000-0000-4000-8000-000000000003');
    raise exception 'Anonymous API role could create a workspace';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
rollback;

select 'Phase 0 PostgreSQL authorization assertions passed' as result;
