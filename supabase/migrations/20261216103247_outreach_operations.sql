begin;

create type public.outreach_conversation_status as enum ('open', 'awaiting_response', 'responded');
create type public.outreach_message_direction as enum ('outbound', 'inbound');
create type public.outreach_message_state as enum ('draft', 'pending_approval', 'approved', 'rejected', 'simulated_sent', 'received', 'cancelled');
create type public.outreach_sequence_status as enum ('draft', 'active', 'paused', 'cancelled', 'completed', 'stopped');
create type public.outreach_approval_decision as enum ('approved', 'rejected');

create table public.outreach_conversations (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  campaign_id uuid not null,
  creator_id uuid not null,
  status public.outreach_conversation_status not null default 'open',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (agency_id, id),
  unique (agency_id, campaign_id, creator_id),
  foreign key (agency_id, campaign_id) references public.campaigns(agency_id, id),
  foreign key (agency_id, creator_id) references public.creators(agency_id, id)
);

create table public.outreach_sequences (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  conversation_id uuid not null,
  status public.outreach_sequence_status not null default 'draft',
  current_step integer not null default 1 check (current_step > 0),
  stop_reason text check (stop_reason in ('creator_reply', 'message_rejected')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (agency_id, id),
  foreign key (agency_id, conversation_id) references public.outreach_conversations(agency_id, id)
);

create table public.outreach_sequence_steps (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  sequence_id uuid not null,
  ordinal integer not null check (ordinal between 1 and 10),
  after_days integer not null check (after_days between 0 and 365),
  subject text not null check (length(btrim(subject)) between 1 and 200),
  body text not null check (length(btrim(body)) between 1 and 10000),
  created_at timestamptz not null default clock_timestamp(),
  unique (agency_id, id),
  unique (agency_id, sequence_id, ordinal),
  unique (agency_id, sequence_id, id),
  foreign key (agency_id, sequence_id) references public.outreach_sequences(agency_id, id),
  check ((ordinal = 1 and after_days = 0) or (ordinal > 1 and after_days > 0))
);

create table public.outreach_messages (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  conversation_id uuid not null,
  sequence_id uuid,
  sequence_step_id uuid,
  direction public.outreach_message_direction not null,
  state public.outreach_message_state not null,
  subject text not null default '' check (length(subject) <= 200),
  body text not null check (length(btrim(body)) between 1 and 10000),
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id),
  sent_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  version integer not null default 1 check (version > 0),
  unique (agency_id, id),
  foreign key (agency_id, conversation_id) references public.outreach_conversations(agency_id, id),
  foreign key (agency_id, sequence_id, sequence_step_id)
    references public.outreach_sequence_steps(agency_id, sequence_id, id),
  check ((sequence_id is null) = (sequence_step_id is null)),
  check ((direction = 'inbound' and state = 'received') or (direction = 'outbound' and state <> 'received')),
  check ((state = 'simulated_sent') = (sent_at is not null))
);

create unique index outreach_message_sequence_step_unique
  on public.outreach_messages (agency_id, sequence_id, sequence_step_id)
  where sequence_id is not null;
create index outreach_conversations_inbox
  on public.outreach_conversations (agency_id, status, updated_at desc);
create index outreach_messages_thread
  on public.outreach_messages (agency_id, conversation_id, created_at, id);
create index outreach_sequences_status
  on public.outreach_sequences (agency_id, status, updated_at desc);
create unique index outreach_one_open_sequence_per_conversation
  on public.outreach_sequences (agency_id, conversation_id)
  where status in ('draft', 'active', 'paused');
grant usage on type public.outreach_approval_decision to authenticated;

create table public.outreach_approval_history (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id),
  message_id uuid not null,
  decision public.outreach_approval_decision not null,
  reason text check (length(reason) <= 2000),
  payload_snapshot jsonb not null,
  message_version integer not null check (message_version > 0),
  actor_id uuid not null references auth.users(id),
  decided_at timestamptz not null default clock_timestamp(),
  unique (agency_id, id),
  unique (agency_id, message_id, message_version),
  foreign key (agency_id, message_id) references public.outreach_messages(agency_id, id),
  check (decision <> 'rejected' or nullif(btrim(reason), '') is not null)
);

create function isha_private.require_outreach_write(p_agency_id uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := isha_private.current_actor();
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  perform isha_private.lock_operations_access(p_agency_id);
  return actor;
end;
$$;

create function isha_private.require_outreach_context(
  p_agency_id uuid, p_campaign_id uuid, p_creator_id uuid
)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  campaign_status public.campaign_stage;
  creator_status public.relationship_stage;
  assignment_status public.participation_stage;
begin
  select c.status into campaign_status from public.campaigns c
  where c.agency_id = p_agency_id and c.id = p_campaign_id for share;
  if not found then raise exception 'Campaign context is unavailable' using errcode = '23503'; end if;
  if campaign_status in ('completed', 'archived') then
    raise exception 'Campaign is no longer available for outreach' using errcode = '23514';
  end if;

  select c.status into creator_status from public.creators c
  where c.agency_id = p_agency_id and c.id = p_creator_id for share;
  if not found then raise exception 'Creator context is unavailable' using errcode = '23503'; end if;
  if creator_status = 'archived' then
    raise exception 'Creator is no longer available for outreach' using errcode = '23514';
  end if;

  select a.status into assignment_status from public.campaign_creators a
  where a.agency_id = p_agency_id and a.campaign_id = p_campaign_id and a.creator_id = p_creator_id for share;
  if not found then raise exception 'Campaign assignment is unavailable' using errcode = '23503'; end if;
  if assignment_status in ('declined', 'archived') then
    raise exception 'Campaign assignment is no longer available for outreach' using errcode = '23514';
  end if;
end;
$$;

create function isha_private.record_outreach_activity(
  p_agency_id uuid, p_campaign_id uuid, p_entity_type text, p_entity_id uuid,
  p_action text, p_previous_state text default null, p_state text default null
)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := isha_private.current_actor();
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  insert into public.operational_activity
    (agency_id, campaign_id, entity_type, entity_id, actor_id, action, previous_state, state)
  values
    (p_agency_id, p_campaign_id, p_entity_type, p_entity_id, actor, p_action, p_previous_state, p_state);
end;
$$;

create function isha_private.get_or_create_outreach_conversation(
  p_agency_id uuid, p_campaign_id uuid, p_creator_id uuid, p_actor uuid
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  conversation uuid;
begin
  perform isha_private.require_outreach_context(p_agency_id, p_campaign_id, p_creator_id);

  insert into public.outreach_conversations (agency_id, campaign_id, creator_id, created_by)
  values (p_agency_id, p_campaign_id, p_creator_id, p_actor)
  on conflict (agency_id, campaign_id, creator_id) do nothing
  returning id into conversation;

  if conversation is null then
    select c.id into conversation from public.outreach_conversations c
    where c.agency_id = p_agency_id and c.campaign_id = p_campaign_id and c.creator_id = p_creator_id;
  else
    perform isha_private.record_outreach_activity(p_agency_id, p_campaign_id, 'conversation', conversation, 'conversation_created');
  end if;
  return conversation;
end;
$$;

create function isha_private.guard_outreach_message()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := isha_private.current_actor();
  linked_conversation uuid;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  perform isha_private.lock_operations_access(new.agency_id);

  if tg_op = 'INSERT' then
    new.created_by := actor;
    new.updated_by := actor;
    if new.direction = 'inbound' and new.state <> 'received' then
      raise exception 'Inbound messages must be received messages' using errcode = '23514';
    end if;
    if new.direction = 'outbound' and new.state <> 'draft' then
      raise exception 'New outbound messages must start as drafts' using errcode = '23514';
    end if;
  else
    if new.agency_id <> old.agency_id or new.conversation_id <> old.conversation_id
      or new.sequence_id is distinct from old.sequence_id or new.sequence_step_id is distinct from old.sequence_step_id
      or new.direction <> old.direction or new.created_by <> old.created_by or new.created_at <> old.created_at then
      raise exception 'Message identity is immutable' using errcode = '23514';
    end if;
    if not (
      (old.state = 'draft' and new.state in ('draft', 'pending_approval', 'cancelled'))
      or (old.state = 'pending_approval' and new.state in ('draft', 'approved', 'rejected', 'cancelled'))
      or (old.state = 'rejected' and new.state = 'draft')
      or (old.state = 'approved' and new.state in ('simulated_sent', 'cancelled'))
    ) then
      raise exception 'Invalid message state transition' using errcode = '23514';
    end if;
    if old.state = 'approved' and (new.subject is distinct from old.subject or new.body is distinct from old.body) then
      raise exception 'Approved message content is immutable' using errcode = '23514';
    end if;
    new.created_by := old.created_by;
    new.updated_by := actor;
    new.version := old.version + 1;
    new.updated_at := clock_timestamp();
  end if;

  if new.sequence_id is not null then
    select s.conversation_id into linked_conversation
    from public.outreach_sequences s where s.agency_id = new.agency_id and s.id = new.sequence_id;
    if linked_conversation is distinct from new.conversation_id then
      raise exception 'Sequence and message conversation do not match' using errcode = '23503';
    end if;
  end if;
  return new;
end;
$$;

create trigger outreach_message_guard before insert or update on public.outreach_messages
for each row execute function isha_private.guard_outreach_message();

create function isha_private.touch_outreach_conversation()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.outreach_conversations set updated_at = clock_timestamp()
  where agency_id = new.agency_id and id = new.conversation_id;
  return new;
end;
$$;

create trigger outreach_message_touch_conversation
after insert or update on public.outreach_messages
for each row execute function isha_private.touch_outreach_conversation();

create function isha_private.guard_outreach_approval_history()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  raise exception 'Approval history is immutable' using errcode = '42501';
end;
$$;

create trigger outreach_approval_history_immutable
before update or delete on public.outreach_approval_history
for each row execute function isha_private.guard_outreach_approval_history();

do $$
declare target text;
begin
  foreach target in array array['outreach_conversations','outreach_sequences','outreach_sequence_steps',
    'outreach_messages','outreach_approval_history'] loop
    execute format('alter table public.%I enable row level security', target);
    execute format('revoke all on public.%I from public, anon, authenticated', target);
    execute format('grant select on public.%I to authenticated', target);
    execute format(
      'create policy outreach_read on public.%I for select to authenticated using (isha_private.workspace_role(agency_id) is not null)',
      target
    );
  end loop;
end;
$$;

create function public.create_outreach_draft(
  p_agency_id uuid, p_campaign_id uuid, p_creator_id uuid, p_subject text, p_body text
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid;
  conversation uuid;
  message uuid;
begin
  actor := isha_private.require_outreach_write(p_agency_id);
  if p_subject is null or length(btrim(p_subject)) not between 1 and 200
    or p_body is null or length(btrim(p_body)) not between 1 and 10000 then
    raise exception 'Subject and message body are required' using errcode = '22023';
  end if;
  conversation := isha_private.get_or_create_outreach_conversation(p_agency_id, p_campaign_id, p_creator_id, actor);
  insert into public.outreach_messages
    (agency_id, conversation_id, direction, state, subject, body, created_by, updated_by)
  values (p_agency_id, conversation, 'outbound', 'draft', btrim(p_subject), btrim(p_body), actor, actor)
  returning id into message;
  perform isha_private.record_outreach_activity(p_agency_id, p_campaign_id, 'message', message, 'draft_created', null, 'draft');
  return message;
end;
$$;

create function public.edit_outreach_draft(
  p_agency_id uuid, p_message_id uuid, p_expected_version integer, p_subject text, p_body text
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid;
  item public.outreach_messages%rowtype;
  conversation_id uuid;
  sequence_id uuid;
  campaign uuid;
  creator uuid;
  sequence_step integer;
  recovered_sequence_status public.outreach_sequence_status;
  prior_state text;
begin
  actor := isha_private.require_outreach_write(p_agency_id);
  select m.conversation_id, m.sequence_id into conversation_id, sequence_id
  from public.outreach_messages m where m.agency_id = p_agency_id and m.id = p_message_id;
  if not found then raise exception 'Draft is unavailable' using errcode = '23503'; end if;
  perform 1 from public.outreach_conversations c
  where c.agency_id = p_agency_id and c.id = conversation_id for update;
  select c.campaign_id, c.creator_id into campaign, creator
  from public.outreach_conversations c where c.agency_id = p_agency_id and c.id = conversation_id;
  if sequence_id is not null then
    perform 1 from public.outreach_sequences s
    where s.agency_id = p_agency_id and s.id = sequence_id for update;
  end if;
  perform isha_private.require_outreach_context(p_agency_id, campaign, creator);
  select m.* into item from public.outreach_messages m
  where m.agency_id = p_agency_id and m.id = p_message_id for update;
  if not found or item.direction <> 'outbound' then
    raise exception 'Draft is unavailable' using errcode = '23503';
  end if;
  if item.version <> p_expected_version then raise exception 'Draft changed. Reload before editing.' using errcode = '40001'; end if;
  if item.state not in ('draft', 'pending_approval', 'rejected') then
    raise exception 'Only a draft or rejected message can be edited' using errcode = '23514';
  end if;
  if p_subject is null or length(btrim(p_subject)) not between 1 and 200
    or p_body is null or length(btrim(p_body)) not between 1 and 10000 then
    raise exception 'Subject and message body are required' using errcode = '22023';
  end if;
  prior_state := item.state::text;
  update public.outreach_messages set subject = btrim(p_subject), body = btrim(p_body), state = 'draft'
  where agency_id = p_agency_id and id = p_message_id;
  perform isha_private.record_outreach_activity(p_agency_id, campaign, 'message', p_message_id, 'draft_edited', prior_state, 'draft');
  if prior_state = 'rejected' and sequence_id is not null then
    select s.current_step into sequence_step from public.outreach_sequences s
    where s.agency_id = p_agency_id and s.id = sequence_id;
    update public.outreach_sequences set
      status = case when sequence_step = 1 then 'draft'::public.outreach_sequence_status else 'paused'::public.outreach_sequence_status end,
      stop_reason = null, updated_at = clock_timestamp()
    where agency_id = p_agency_id and id = sequence_id
      and status = 'paused' and stop_reason = 'message_rejected'
    returning status into recovered_sequence_status;
    if found then
      perform isha_private.record_outreach_activity(
        p_agency_id, campaign, 'sequence', sequence_id, 'sequence_reopened', 'paused', recovered_sequence_status::text
      );
    end if;
  end if;
  return p_message_id;
end;
$$;

create function public.request_outreach_approval(
  p_agency_id uuid, p_message_id uuid, p_expected_version integer
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid;
  item public.outreach_messages%rowtype;
  conversation_id uuid;
  sequence_id uuid;
  campaign uuid;
  creator uuid;
begin
  actor := isha_private.require_outreach_write(p_agency_id);
  select m.conversation_id, m.sequence_id into conversation_id, sequence_id
  from public.outreach_messages m where m.agency_id = p_agency_id and m.id = p_message_id;
  if not found then raise exception 'Draft is unavailable' using errcode = '23503'; end if;
  perform 1 from public.outreach_conversations c
  where c.agency_id = p_agency_id and c.id = conversation_id for update;
  select c.campaign_id, c.creator_id into campaign, creator
  from public.outreach_conversations c where c.agency_id = p_agency_id and c.id = conversation_id;
  if sequence_id is not null then
    perform 1 from public.outreach_sequences s
    where s.agency_id = p_agency_id and s.id = sequence_id for update;
  end if;
  perform isha_private.require_outreach_context(p_agency_id, campaign, creator);
  select m.* into item from public.outreach_messages m
  where m.agency_id = p_agency_id and m.id = p_message_id for update;
  if not found or item.direction <> 'outbound' then raise exception 'Draft is unavailable' using errcode = '23503'; end if;
  if item.version <> p_expected_version then raise exception 'Draft changed. Reload before requesting approval.' using errcode = '40001'; end if;
  if item.state <> 'draft' then raise exception 'Only a draft can be submitted for approval' using errcode = '23514'; end if;
  update public.outreach_messages set state = 'pending_approval'
  where agency_id = p_agency_id and id = p_message_id;
  perform isha_private.record_outreach_activity(p_agency_id, campaign, 'message', p_message_id, 'approval_requested', 'draft', 'pending_approval');
  return p_message_id;
end;
$$;

create function public.decide_outreach_message(
  p_agency_id uuid, p_message_id uuid, p_expected_version integer,
  p_decision public.outreach_approval_decision, p_reason text default null
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid;
  item public.outreach_messages%rowtype;
  conversation_id uuid;
  sequence_id uuid;
  campaign uuid;
  creator uuid;
begin
  actor := isha_private.require_outreach_write(p_agency_id);
  select m.conversation_id, m.sequence_id into conversation_id, sequence_id
  from public.outreach_messages m where m.agency_id = p_agency_id and m.id = p_message_id;
  if not found then raise exception 'Message is unavailable' using errcode = '23503'; end if;
  perform 1 from public.outreach_conversations c
  where c.agency_id = p_agency_id and c.id = conversation_id for update;
  select c.campaign_id, c.creator_id into campaign, creator
  from public.outreach_conversations c where c.agency_id = p_agency_id and c.id = conversation_id;
  if sequence_id is not null then
    perform 1 from public.outreach_sequences s
    where s.agency_id = p_agency_id and s.id = sequence_id for update;
  end if;
  if p_decision = 'approved' then
    perform isha_private.require_outreach_context(p_agency_id, campaign, creator);
  end if;
  select m.* into item from public.outreach_messages m
  where m.agency_id = p_agency_id and m.id = p_message_id for update;
  if not found or item.direction <> 'outbound' then raise exception 'Message is unavailable' using errcode = '23503'; end if;
  if item.version <> p_expected_version then raise exception 'Message changed. Reload before deciding.' using errcode = '40001'; end if;
  if item.state <> 'pending_approval' then raise exception 'Message is no longer awaiting approval' using errcode = '23514'; end if;
  if p_decision = 'rejected' and (p_reason is null or length(btrim(p_reason)) not between 1 and 2000) then
    raise exception 'A rejection reason is required' using errcode = '22023';
  end if;
  if p_decision = 'approved' and p_reason is not null and length(p_reason) > 2000 then
    raise exception 'Approval note is too long' using errcode = '22023';
  end if;

  insert into public.outreach_approval_history
    (agency_id, message_id, decision, reason, payload_snapshot, message_version, actor_id)
  values (
    p_agency_id, p_message_id, p_decision, nullif(btrim(p_reason), ''),
    jsonb_build_object('subject', item.subject, 'body', item.body, 'version', item.version),
    item.version, actor
  );
  update public.outreach_messages set state = p_decision::text::public.outreach_message_state
  where agency_id = p_agency_id and id = p_message_id;
  perform isha_private.record_outreach_activity(
    p_agency_id, campaign, 'message', p_message_id,
    case p_decision when 'approved' then 'message_approved' else 'message_rejected' end,
    'pending_approval', p_decision::text
  );
  if p_decision = 'rejected' and item.sequence_id is not null then
    update public.outreach_sequences set status = 'paused', stop_reason = 'message_rejected', updated_at = clock_timestamp()
    where agency_id = p_agency_id and id = item.sequence_id and status in ('draft', 'active');
    if found then
      perform isha_private.record_outreach_activity(
        p_agency_id, campaign, 'sequence', item.sequence_id, 'sequence_paused', null, 'paused'
      );
    end if;
  end if;
  return p_message_id;
end;
$$;

create function public.create_outreach_sequence(
  p_agency_id uuid, p_campaign_id uuid, p_creator_id uuid, p_steps jsonb
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid;
  conversation uuid;
  sequence uuid;
  step_id uuid;
  step_data jsonb;
  step_number integer;
  step_subject text;
  step_body text;
  step_days integer;
  initial_message uuid;
begin
  actor := isha_private.require_outreach_write(p_agency_id);
  if p_steps is null or jsonb_typeof(p_steps) is distinct from 'array'
    or jsonb_array_length(p_steps) not between 1 and 10 then
    raise exception 'A sequence must contain between 1 and 10 messages' using errcode = '22023';
  end if;
  conversation := isha_private.get_or_create_outreach_conversation(p_agency_id, p_campaign_id, p_creator_id, actor);
  if exists (
    select 1 from public.outreach_sequences s
    where s.agency_id = p_agency_id and s.conversation_id = conversation
      and s.status in ('draft', 'active', 'paused')
  ) then
    raise exception 'This conversation already has an unfinished sequence' using errcode = '23505';
  end if;

  insert into public.outreach_sequences (agency_id, conversation_id, created_by)
  values (p_agency_id, conversation, actor) returning id into sequence;
  for step_data, step_number in
    select entry.value, entry.ordinality::integer
    from jsonb_array_elements(p_steps) with ordinality as entry(value, ordinality)
  loop
    if jsonb_typeof(step_data->'subject') is distinct from 'string'
      or jsonb_typeof(step_data->'body') is distinct from 'string'
      or jsonb_typeof(step_data->'after_days') is distinct from 'number'
      or (step_data->>'after_days') !~ '^[0-9]{1,3}$' then
      raise exception 'Each sequence step needs a subject, body, and valid interval' using errcode = '22023';
    end if;
    step_subject := btrim(step_data->>'subject');
    step_body := btrim(step_data->>'body');
    step_days := (step_data->>'after_days')::integer;
    if length(step_subject) not between 1 and 200 or length(step_body) not between 1 and 10000
      or step_days < 0 or step_days > 365
      or (step_number = 1 and step_days <> 0) or (step_number > 1 and step_days = 0) then
      raise exception 'Sequence content or follow-up interval is invalid' using errcode = '22023';
    end if;
    insert into public.outreach_sequence_steps
      (agency_id, sequence_id, ordinal, after_days, subject, body)
    values (p_agency_id, sequence, step_number, step_days, step_subject, step_body)
    returning id into step_id;
    if step_number = 1 then
      insert into public.outreach_messages
        (agency_id, conversation_id, sequence_id, sequence_step_id, direction, state, subject, body, created_by, updated_by)
      values (p_agency_id, conversation, sequence, step_id, 'outbound', 'draft', step_subject, step_body, actor, actor)
      returning id into initial_message;
    end if;
  end loop;
  perform isha_private.record_outreach_activity(p_agency_id, p_campaign_id, 'sequence', sequence, 'sequence_created', null, 'draft');
  perform isha_private.record_outreach_activity(
    p_agency_id, p_campaign_id, 'message', initial_message, 'draft_created', null, 'draft'
  );
  return sequence;
end;
$$;

create function public.create_due_outreach_follow_up(p_agency_id uuid, p_sequence_id uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid;
  sequence_row public.outreach_sequences%rowtype;
  conversation_id uuid;
  step_row public.outreach_sequence_steps%rowtype;
  previous_sent_at timestamptz;
  campaign uuid;
  creator uuid;
  message uuid;
begin
  actor := isha_private.require_outreach_write(p_agency_id);
  select s.conversation_id into conversation_id from public.outreach_sequences s
  where s.agency_id = p_agency_id and s.id = p_sequence_id;
  if not found then raise exception 'Sequence is unavailable' using errcode = '23503'; end if;
  perform 1 from public.outreach_conversations c
  where c.agency_id = p_agency_id and c.id = conversation_id for update;
  select c.campaign_id, c.creator_id into campaign, creator
  from public.outreach_conversations c where c.agency_id = p_agency_id and c.id = conversation_id;
  select s.* into sequence_row from public.outreach_sequences s
  where s.agency_id = p_agency_id and s.id = p_sequence_id for update;
  if not found then raise exception 'Sequence is unavailable' using errcode = '23503'; end if;
  perform isha_private.require_outreach_context(p_agency_id, campaign, creator);
  if sequence_row.status <> 'active' then raise exception 'Sequence is not active' using errcode = '23514'; end if;
  select st.* into step_row from public.outreach_sequence_steps st
  where st.agency_id = p_agency_id and st.sequence_id = p_sequence_id and st.ordinal = sequence_row.current_step;
  if not found then raise exception 'No follow-up step remains' using errcode = '23514'; end if;
  select m.sent_at into previous_sent_at
  from public.outreach_sequence_steps prior
  join public.outreach_messages m on m.agency_id = prior.agency_id and m.sequence_id = prior.sequence_id
    and m.sequence_step_id = prior.id and m.state = 'simulated_sent'
  where prior.agency_id = p_agency_id and prior.sequence_id = p_sequence_id and prior.ordinal = step_row.ordinal - 1;
  if previous_sent_at is null or previous_sent_at + make_interval(days => step_row.after_days) > clock_timestamp() then
    raise exception 'The follow-up is not due yet' using errcode = '23514';
  end if;
  select m.id into message from public.outreach_messages m
  where m.agency_id = p_agency_id and m.sequence_id = p_sequence_id and m.sequence_step_id = step_row.id;
  if message is not null then return message; end if;
  insert into public.outreach_messages
    (agency_id, conversation_id, sequence_id, sequence_step_id, direction, state, subject, body, created_by, updated_by)
  values
    (p_agency_id, sequence_row.conversation_id, p_sequence_id, step_row.id, 'outbound', 'draft',
     step_row.subject, step_row.body, actor, actor)
  returning id into message;
  perform isha_private.record_outreach_activity(p_agency_id, campaign, 'message', message, 'follow_up_created', null, 'draft');
  return message;
end;
$$;

create function public.manage_outreach_sequence(p_agency_id uuid, p_sequence_id uuid, p_action text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid;
  sequence_row public.outreach_sequences%rowtype;
  conversation_id uuid;
  campaign uuid;
  creator uuid;
  next_status public.outreach_sequence_status;
  action_name text;
  has_follow_up boolean;
  message_row record;
begin
  actor := isha_private.require_outreach_write(p_agency_id);
  select s.conversation_id into conversation_id from public.outreach_sequences s
  where s.agency_id = p_agency_id and s.id = p_sequence_id;
  if not found then raise exception 'Sequence is unavailable' using errcode = '23503'; end if;
  perform 1 from public.outreach_conversations c
  where c.agency_id = p_agency_id and c.id = conversation_id for update;
  select s.* into sequence_row from public.outreach_sequences s
  where s.agency_id = p_agency_id and s.id = p_sequence_id for update;
  if not found then raise exception 'Sequence is unavailable' using errcode = '23503'; end if;

  if p_action = 'pause' and sequence_row.status = 'active' then
    next_status := 'paused';
    action_name := 'sequence_paused';
  elsif p_action = 'resume' and sequence_row.status = 'paused' and sequence_row.stop_reason is null then
    select c.campaign_id, c.creator_id into campaign, creator
    from public.outreach_conversations c
    where c.agency_id = p_agency_id and c.id = sequence_row.conversation_id;
    perform isha_private.require_outreach_context(p_agency_id, campaign, creator);
    next_status := 'active';
    action_name := 'sequence_resumed';
  elsif p_action = 'cancel' and sequence_row.status in ('draft', 'active', 'paused') then
    next_status := 'cancelled';
    action_name := 'sequence_cancelled';
    select exists (
      select 1 from public.outreach_sequence_steps st
      where st.agency_id = p_agency_id and st.sequence_id = p_sequence_id
      and st.ordinal >= sequence_row.current_step and (sequence_row.current_step > 1 or st.ordinal > 1)
    ) into has_follow_up;
  else
    raise exception 'Sequence cannot perform this action in its current state' using errcode = '23514';
  end if;

  update public.outreach_sequences set status = next_status, stop_reason = null, updated_at = clock_timestamp()
  where agency_id = p_agency_id and id = p_sequence_id;
  select c.campaign_id into campaign from public.outreach_conversations c
  where c.agency_id = p_agency_id and c.id = sequence_row.conversation_id;
  perform isha_private.record_outreach_activity(
    p_agency_id, campaign, 'sequence', p_sequence_id, action_name, sequence_row.status::text, next_status::text
  );
  if p_action = 'cancel' then
    for message_row in
      update public.outreach_messages m set state = 'cancelled'
      from public.outreach_sequence_steps st
      where m.agency_id = p_agency_id and m.sequence_id = p_sequence_id
        and st.agency_id = m.agency_id and st.sequence_id = m.sequence_id and st.id = m.sequence_step_id
        and m.state in ('draft', 'pending_approval', 'approved')
      returning m.id, st.ordinal
    loop
      perform isha_private.record_outreach_activity(
        p_agency_id, campaign, 'message', message_row.id,
        case when message_row.ordinal = 1 then 'draft_cancelled' else 'follow_up_cancelled' end,
        null, 'cancelled'
      );
    end loop;
  end if;
  if has_follow_up then
    perform isha_private.record_outreach_activity(
      p_agency_id, campaign, 'sequence', p_sequence_id, 'follow_up_cancelled', sequence_row.status::text, next_status::text
    );
  end if;
  return p_sequence_id;
end;
$$;

create function public.simulate_outreach_send(
  p_agency_id uuid, p_message_id uuid, p_expected_version integer
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid;
  item public.outreach_messages%rowtype;
  conversation_id uuid;
  sequence_id uuid;
  conversation public.outreach_conversations%rowtype;
  sequence_row public.outreach_sequences%rowtype;
  step_row public.outreach_sequence_steps%rowtype;
  total_steps integer;
  due_at timestamptz;
  sent_time timestamptz := clock_timestamp();
begin
  actor := isha_private.require_outreach_write(p_agency_id);
  select m.conversation_id, m.sequence_id into conversation_id, sequence_id
  from public.outreach_messages m where m.agency_id = p_agency_id and m.id = p_message_id;
  if not found then raise exception 'Message is unavailable' using errcode = '23503'; end if;
  perform 1 from public.outreach_conversations c
  where c.agency_id = p_agency_id and c.id = conversation_id for update;
  select c.* into conversation from public.outreach_conversations c
  where c.agency_id = p_agency_id and c.id = conversation_id;
  if sequence_id is not null then
    select s.* into sequence_row from public.outreach_sequences s
    where s.agency_id = p_agency_id and s.id = sequence_id for update;
    if not found then raise exception 'Sequence is unavailable' using errcode = '23503'; end if;
  end if;
  perform isha_private.require_outreach_context(p_agency_id, conversation.campaign_id, conversation.creator_id);
  select m.* into item from public.outreach_messages m
  where m.agency_id = p_agency_id and m.id = p_message_id for update;
  if not found or item.direction <> 'outbound' then raise exception 'Message is unavailable' using errcode = '23503'; end if;
  if item.version <> p_expected_version then raise exception 'Message changed. Reload before simulating send.' using errcode = '40001'; end if;
  if item.state <> 'approved' then raise exception 'Only an approved message can be simulated as sent' using errcode = '23514'; end if;
  if item.sequence_id is not null then
    if sequence_row.id is null then raise exception 'Sequence is unavailable' using errcode = '23503'; end if;
    select st.* into step_row from public.outreach_sequence_steps st
    where st.agency_id = p_agency_id and st.sequence_id = item.sequence_id and st.id = item.sequence_step_id;
    select count(*)::integer into total_steps from public.outreach_sequence_steps st
    where st.agency_id = p_agency_id and st.sequence_id = item.sequence_id;
    if step_row.ordinal = 1 then
      if sequence_row.status <> 'draft' or sequence_row.current_step <> 1 then
        raise exception 'Initial sequence message is no longer available' using errcode = '23514';
      end if;
    else
      if sequence_row.status <> 'active' or sequence_row.current_step <> step_row.ordinal then
        raise exception 'Sequence step is no longer available' using errcode = '23514';
      end if;
      select prior_message.sent_at + make_interval(days => step_row.after_days) into due_at
      from public.outreach_sequence_steps prior_step
      join public.outreach_messages prior_message on prior_message.agency_id = prior_step.agency_id
        and prior_message.sequence_id = prior_step.sequence_id and prior_message.sequence_step_id = prior_step.id
        and prior_message.state = 'simulated_sent'
      where prior_step.agency_id = p_agency_id and prior_step.sequence_id = item.sequence_id
        and prior_step.ordinal = step_row.ordinal - 1;
      if due_at is null or due_at > sent_time then
        raise exception 'The follow-up is not due yet' using errcode = '23514';
      end if;
    end if;
  end if;

  update public.outreach_messages set state = 'simulated_sent', sent_at = sent_time
  where agency_id = p_agency_id and id = p_message_id;
  update public.outreach_conversations set status = 'awaiting_response', updated_at = sent_time
  where agency_id = p_agency_id and id = item.conversation_id;
  update public.creators set status = 'contacted'
  where agency_id = p_agency_id and id = conversation.creator_id and status in ('discovered', 'shortlisted');
  perform isha_private.record_outreach_activity(
    p_agency_id, conversation.campaign_id, 'message', p_message_id, 'simulated_sent', 'approved', 'simulated_sent'
  );

  if item.sequence_id is not null then
    update public.outreach_sequences
    set current_step = step_row.ordinal + 1,
      status = case when step_row.ordinal = total_steps then 'completed'::public.outreach_sequence_status
        else 'active'::public.outreach_sequence_status end,
      stop_reason = null, updated_at = sent_time
    where agency_id = p_agency_id and id = item.sequence_id;
    if step_row.ordinal = total_steps then
      perform isha_private.record_outreach_activity(
        p_agency_id, conversation.campaign_id, 'sequence', item.sequence_id, 'sequence_completed',
        sequence_row.status::text, 'completed'
      );
    elsif step_row.ordinal = 1 then
      perform isha_private.record_outreach_activity(
        p_agency_id, conversation.campaign_id, 'sequence', item.sequence_id, 'sequence_started', 'draft', 'active'
      );
    end if;
  end if;
  return p_message_id;
end;
$$;

create function public.record_simulated_outreach_reply(p_agency_id uuid, p_conversation_id uuid, p_body text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid;
  conversation public.outreach_conversations%rowtype;
  message uuid;
  sequence_row record;
  message_row record;
begin
  actor := isha_private.require_outreach_write(p_agency_id);
  select c.* into conversation from public.outreach_conversations c
  where c.agency_id = p_agency_id and c.id = p_conversation_id for update;
  if not found then raise exception 'Conversation is unavailable' using errcode = '23503'; end if;
  if p_body is null or length(btrim(p_body)) not between 1 and 10000 then
    raise exception 'Reply text is required' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.outreach_messages m
    where m.agency_id = p_agency_id and m.conversation_id = p_conversation_id
      and m.direction = 'outbound' and m.state = 'simulated_sent'
  ) then raise exception 'Simulate an approved message as sent before recording a reply' using errcode = '23514'; end if;

  insert into public.outreach_messages
    (agency_id, conversation_id, direction, state, body, created_by, updated_by)
  values (p_agency_id, p_conversation_id, 'inbound', 'received', btrim(p_body), actor, actor)
  returning id into message;
  update public.outreach_conversations set status = 'responded', updated_at = clock_timestamp()
  where agency_id = p_agency_id and id = p_conversation_id;
  update public.creators set status = 'responded'
  where agency_id = p_agency_id and id = conversation.creator_id and status = 'contacted';
  for sequence_row in
    update public.outreach_sequences set status = 'stopped', stop_reason = 'creator_reply', updated_at = clock_timestamp()
    where agency_id = p_agency_id and conversation_id = p_conversation_id and status in ('active', 'paused')
    returning id, current_step
  loop
    for message_row in
      update public.outreach_messages m set state = 'cancelled'
      from public.outreach_sequence_steps st
      where m.agency_id = p_agency_id and m.sequence_id = sequence_row.id and m.sequence_step_id = st.id
        and st.agency_id = m.agency_id and st.sequence_id = m.sequence_id and st.ordinal >= sequence_row.current_step
        and m.state in ('draft', 'pending_approval', 'approved')
      returning m.id
    loop
      perform isha_private.record_outreach_activity(
        p_agency_id, conversation.campaign_id, 'message', message_row.id, 'follow_up_cancelled', null, 'cancelled'
      );
    end loop;
    perform isha_private.record_outreach_activity(
      p_agency_id, conversation.campaign_id, 'sequence', sequence_row.id, 'sequence_stopped', null, 'stopped'
    );
  end loop;
  perform isha_private.record_outreach_activity(
    p_agency_id, conversation.campaign_id, 'message', message, 'simulated_reply_received', null, 'received'
  );
  return message;
end;
$$;

create view public.outreach_follow_up_queue with (security_invoker = true) as
with due_steps as (
  select s.agency_id, s.id as sequence_id, s.conversation_id, s.current_step,
    step.id as sequence_step_id, step.subject, step.after_days,
    sent.sent_at + make_interval(days => step.after_days) as due_at,
    conversation.campaign_id, conversation.creator_id
  from public.outreach_sequences s
  join public.outreach_sequence_steps step
    on step.agency_id = s.agency_id and step.sequence_id = s.id and step.ordinal = s.current_step
  join public.outreach_sequence_steps prior_step
    on prior_step.agency_id = s.agency_id and prior_step.sequence_id = s.id and prior_step.ordinal = step.ordinal - 1
  join public.outreach_messages sent
    on sent.agency_id = prior_step.agency_id and sent.sequence_id = prior_step.sequence_id
      and sent.sequence_step_id = prior_step.id and sent.state = 'simulated_sent'
  join public.outreach_conversations conversation
    on conversation.agency_id = s.agency_id and conversation.id = s.conversation_id
  join public.campaigns campaign
    on campaign.agency_id = conversation.agency_id and campaign.id = conversation.campaign_id
  join public.creators creator
    on creator.agency_id = conversation.agency_id and creator.id = conversation.creator_id
  join public.campaign_creators assignment
    on assignment.agency_id = conversation.agency_id
      and assignment.campaign_id = conversation.campaign_id and assignment.creator_id = conversation.creator_id
  where s.status = 'active' and s.current_step > 1
    and campaign.status not in ('completed', 'archived')
    and creator.status <> 'archived'
    and assignment.status not in ('declined', 'archived')
)
select agency_id, sequence_id, conversation_id, campaign_id, creator_id, sequence_step_id,
  subject, due_at, case when due_at <= statement_timestamp() then 'due' else 'upcoming' end as timing
from due_steps;
grant select on public.outreach_follow_up_queue to authenticated;

revoke all on function isha_private.require_outreach_write(uuid),
  isha_private.require_outreach_context(uuid,uuid,uuid),
  isha_private.record_outreach_activity(uuid,uuid,text,uuid,text,text,text),
  isha_private.get_or_create_outreach_conversation(uuid,uuid,uuid,uuid),
  isha_private.guard_outreach_message(), isha_private.touch_outreach_conversation(),
  isha_private.guard_outreach_approval_history()
  from public, anon, authenticated;
revoke all on function public.create_outreach_draft(uuid,uuid,uuid,text,text),
  public.edit_outreach_draft(uuid,uuid,integer,text,text),
  public.request_outreach_approval(uuid,uuid,integer),
  public.decide_outreach_message(uuid,uuid,integer,public.outreach_approval_decision,text),
  public.create_outreach_sequence(uuid,uuid,uuid,jsonb),
  public.create_due_outreach_follow_up(uuid,uuid),
  public.manage_outreach_sequence(uuid,uuid,text),
  public.simulate_outreach_send(uuid,uuid,integer),
  public.record_simulated_outreach_reply(uuid,uuid,text)
  from public, anon, authenticated;
grant execute on function public.create_outreach_draft(uuid,uuid,uuid,text,text),
  public.edit_outreach_draft(uuid,uuid,integer,text,text),
  public.request_outreach_approval(uuid,uuid,integer),
  public.decide_outreach_message(uuid,uuid,integer,public.outreach_approval_decision,text),
  public.create_outreach_sequence(uuid,uuid,uuid,jsonb),
  public.create_due_outreach_follow_up(uuid,uuid),
  public.manage_outreach_sequence(uuid,uuid,text),
  public.simulate_outreach_send(uuid,uuid,integer),
  public.record_simulated_outreach_reply(uuid,uuid,text)
  to authenticated;

commit;
