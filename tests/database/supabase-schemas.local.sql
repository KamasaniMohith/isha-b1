-- Disposable vanilla PostgreSQL only. Never run against a Supabase project.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema storage;
grant usage on schema auth, storage to anon, authenticated;

create table auth.users (id uuid primary key, email text unique);

create function auth.jwt()
returns jsonb language sql stable
as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;

create function auth.uid()
returns uuid language sql stable
as $$ select (auth.jwt() ->> 'sub')::uuid $$;

create table storage.buckets (
  id text primary key, name text not null, public boolean not null, file_size_limit bigint
);

create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text not null references storage.buckets(id),
  name text not null,
  unique (bucket_id, name)
);

alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to anon, authenticated;
