-- Administrator metadata review after migrations. This transaction is read-only.
begin read only;

select n.nspname as schema, c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class as c join pg_namespace as n on n.oid = c.relnamespace
where (n.nspname, c.relname) in (
  ('public', 'profiles'), ('public', 'agencies'), ('public', 'memberships'), ('public', 'audit_events'),
  ('isha_private', 'workspace_storage_objects'), ('storage', 'objects')
)
order by 1, 2;

select schemaname, tablename, policyname, permissive, roles, cmd
from pg_policies
where (schemaname = 'public' and tablename in ('profiles', 'agencies', 'memberships', 'audit_events'))
  or (schemaname = 'storage' and tablename = 'objects')
order by 1, 2, 3;

select id, public, file_size_limit from storage.buckets where id = 'workspace-private';

select
  has_function_privilege('anon', 'public.create_workspace(text,uuid)', 'EXECUTE') as anon_can_create,
  has_function_privilege('authenticated', 'public.create_workspace(text,uuid)', 'EXECUTE') as authenticated_can_call_create,
  has_table_privilege('authenticated', 'public.memberships', 'INSERT, UPDATE, DELETE') as authenticated_can_write_memberships,
  has_table_privilege('authenticated', 'public.audit_events', 'INSERT, UPDATE, DELETE') as authenticated_can_write_audit,
  has_table_privilege('authenticated', 'isha_private.workspace_storage_objects', 'SELECT, INSERT, UPDATE, DELETE') as authenticated_can_access_registry;

select count(*) as workspaces_without_exactly_one_owner
from public.agencies as agency
where (select count(*) from public.memberships as member
  where member.agency_id = agency.id and member.role = 'owner' and member.revoked_at is null
) <> 1;

select count(*) as active_owners_without_finance_access
from public.memberships
where role = 'owner' and revoked_at is null and not finance_access;

rollback;
