-- Disposable PostgreSQL only. All fixtures are rolled back.
begin;
insert into auth.users (id, email) values
  ('ac000000-0000-4000-8000-000000000001', 'owner-a@phase1c.example.test'),
  ('ac000000-0000-4000-8000-000000000002', 'owner-b@phase1c.example.test'),
  ('ac000000-0000-4000-8000-000000000003', 'viewer-a@phase1c.example.test');

create temp table phase1c_outreach_ids (
  owner_a uuid, owner_b uuid, viewer_a uuid, agency_a uuid, agency_b uuid,
  campaign_a uuid, campaign_b uuid, creator_a uuid, creator_b uuid,
  draft uuid, rejected uuid, sequence_key uuid, sequence_message uuid
);
grant select, insert on phase1c_outreach_ids to authenticated;

create function pg_temp.assert_workflow_blocked(p_statement text)
returns void language plpgsql
as $$
begin
  begin
    execute p_statement;
  exception when sqlstate '23514' then
    return;
  end;
  raise exception 'Expected workflow-state rejection: %', p_statement using errcode = 'P0001';
end;
$$;

do $$
declare
  table_name text;
  expected_count integer;
  actual_count integer;
begin
  for table_name, expected_count in
    select * from (values
      ('outreach_conversations', 2),
      ('outreach_sequences', 1),
      ('outreach_sequence_steps', 1),
      ('outreach_messages', 2),
      ('outreach_approval_history', 1)
    ) as expected(name, composite_foreign_keys)
  loop
    if not exists (
      select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = table_name and c.relrowsecurity
    ) then
      raise exception 'RLS is not enabled on public.%', table_name;
    end if;
    if not has_table_privilege('authenticated', 'public.' || table_name, 'SELECT')
      or has_table_privilege('anon', 'public.' || table_name, 'SELECT')
      or not exists (
        select 1 from pg_policies p
        where p.schemaname = 'public' and p.tablename = table_name
          and p.policyname = 'outreach_read' and p.cmd = 'SELECT' and 'authenticated'::name = any(p.roles)
      ) then
      raise exception 'Unexpected read grants or policy on public.%', table_name;
    end if;
    select count(*) into actual_count from pg_constraint c
    where c.conrelid = ('public.' || table_name)::regclass and c.contype = 'f'
      and array_length(c.conkey, 1) > 1;
    if actual_count <> expected_count then
      raise exception 'Expected % composite tenant foreign keys on public.%, found %',
        expected_count, table_name, actual_count;
    end if;
  end loop;
  if not has_table_privilege('authenticated', 'public.outreach_follow_up_queue', 'SELECT')
    or not (select c.reloptions @> array['security_invoker=true']
      from pg_class c where c.oid = 'public.outreach_follow_up_queue'::regclass) then
    raise exception 'Follow-up queue must be a readable security-invoker view';
  end if;
end;
$$;

set local role authenticated;
do $$
declare
  owner_a uuid := 'ac000000-0000-4000-8000-000000000001';
  owner_b uuid := 'ac000000-0000-4000-8000-000000000002';
  viewer_a uuid := 'ac000000-0000-4000-8000-000000000003';
  agency_a uuid;
  agency_b uuid;
  client_a uuid;
  client_b uuid;
  campaign_a uuid;
  campaign_b uuid;
  creator_a uuid;
  creator_b uuid;
  assignment_b uuid;
  draft uuid;
  rejected uuid;
  pending_for_viewer uuid;
  sequence_key uuid;
  sequence_message uuid;
  message_version integer;
  pending_version integer;
  history_count integer;
  action_count integer;
  expected_message_version integer;
  message_state text;
  timing text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_a, 'role', 'authenticated')::text, true);
  agency_a := public.create_workspace('Phase 1C Agency A', gen_random_uuid());
  insert into public.clients (agency_id, name) values (agency_a, 'Phase 1C Brand A') returning id into client_a;
  insert into public.campaigns (agency_id, client_id, name) values (agency_a, client_a, 'Phase 1C Campaign A') returning id into campaign_a;
  creator_a := public.create_creator_profile(agency_a, 'Phase 1C Creator A', 'Instagram', 'phase1c-a', '{}');
  insert into public.campaign_creators (agency_id, campaign_id, creator_id)
    values (agency_a, campaign_a, creator_a);

  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_b, 'role', 'authenticated')::text, true);
  agency_b := public.create_workspace('Phase 1C Agency B', gen_random_uuid());
  insert into public.clients (agency_id, name) values (agency_b, 'Phase 1C Brand B') returning id into client_b;
  insert into public.campaigns (agency_id, client_id, name) values (agency_b, client_b, 'Phase 1C Campaign B') returning id into campaign_b;
  creator_b := public.create_creator_profile(agency_b, 'Phase 1C Creator B', 'Instagram', 'phase1c-b', '{}');
  insert into public.campaign_creators (agency_id, campaign_id, creator_id)
    values (agency_b, campaign_b, creator_b) returning id into assignment_b;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_a, 'role', 'authenticated')::text, true);
  perform public.update_workspace_membership(agency_a, viewer_a, 'viewer', false);
  begin
    perform public.create_outreach_draft(agency_b, campaign_b, creator_b, 'Wrong tenant', 'Must be denied.');
    raise exception 'Cross-tenant outreach write was accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.create_outreach_draft(agency_a, campaign_a, creator_b, 'Wrong creator', 'Must be denied.');
    raise exception 'Cross-tenant creator reference was accepted';
  exception when foreign_key_violation then null; end;

  draft := public.create_outreach_draft(agency_a, campaign_a, creator_a, 'Manual subject', 'Manual body.');
  select version into message_version from public.outreach_messages where agency_id = agency_a and id = draft;
  begin
    perform public.simulate_outreach_send(agency_a, draft, message_version);
    raise exception 'An unapproved draft was simulated as sent';
  exception when check_violation then null; end;
  perform public.edit_outreach_draft(agency_a, draft, message_version, 'Edited subject', 'Edited manually.');
  select version into message_version from public.outreach_messages where agency_id = agency_a and id = draft;
  perform public.request_outreach_approval(agency_a, draft, message_version);
  select version into message_version from public.outreach_messages where agency_id = agency_a and id = draft;
  perform public.decide_outreach_message(agency_a, draft, message_version, 'approved', null);
  select state, version into message_state, message_version
  from public.outreach_messages where agency_id = agency_a and id = draft;
  if message_state <> 'approved' or exists (
    select 1 from public.outreach_messages where id = draft and sent_at is not null
  ) then raise exception 'Approval sent a message automatically'; end if;
  select count(*) into history_count from public.outreach_approval_history where agency_id = agency_a and message_id = draft;
  if history_count <> 1 then raise exception 'Approval history is missing or duplicated'; end if;
  expected_message_version := message_version - 1;
  if not exists (
    select 1 from public.outreach_approval_history history
    join public.outreach_messages message on message.agency_id = history.agency_id and message.id = history.message_id
    where history.agency_id = agency_a and history.message_id = draft
      and history.actor_id = owner_a and history.message_version = expected_message_version
      and history.payload_snapshot = jsonb_build_object('subject', message.subject, 'body', message.body, 'version', history.message_version)
  ) then raise exception 'Approval is not bound to the reviewed content and actor'; end if;
  begin
    perform public.decide_outreach_message(agency_a, draft, message_version, 'approved', null);
    raise exception 'A message was approved twice';
  exception when check_violation then null; end;
  perform public.simulate_outreach_send(agency_a, draft, message_version);
  select version into message_version from public.outreach_messages where agency_id = agency_a and id = draft;
  begin
    perform public.simulate_outreach_send(agency_a, draft, message_version);
    raise exception 'A simulated send was recorded twice';
  exception when check_violation then null; end;
  select count(*) into action_count from public.operational_activity
  where agency_id = agency_a and entity_id = draft and action = 'simulated_sent';
  if action_count <> 1 then raise exception 'Duplicate send activity was recorded'; end if;
  if (select status from public.creators where agency_id = agency_a and id = creator_a) <> 'contacted'
    or (select status from public.outreach_conversations where agency_id = agency_a and creator_id = creator_a) <> 'awaiting_response' then
    raise exception 'Simulated send did not synchronize the explicit CRM/contact states';
  end if;

  rejected := public.create_outreach_draft(agency_a, campaign_a, creator_a, 'Reject this', 'Do not send.');
  select version into message_version from public.outreach_messages where id = rejected;
  perform public.request_outreach_approval(agency_a, rejected, message_version);
  select version into message_version from public.outreach_messages where id = rejected;
  perform public.decide_outreach_message(agency_a, rejected, message_version, 'rejected', 'Not approved by the campaign owner.');
  select version into message_version from public.outreach_messages where id = rejected;
  begin
    perform public.simulate_outreach_send(agency_a, rejected, message_version);
    raise exception 'Rejected message was sent';
  exception when check_violation then null; end;
  select count(*) into history_count from public.outreach_approval_history
  where agency_id = agency_a and message_id = rejected;
  expected_message_version := message_version - 1;
  if history_count <> 1 or not exists (
    select 1 from public.outreach_approval_history history
    where history.agency_id = agency_a and history.message_id = rejected
      and history.decision = 'rejected' and history.message_version = expected_message_version
      and history.payload_snapshot = jsonb_build_object(
        'subject', 'Reject this', 'body', 'Do not send.', 'version', history.message_version
      )
  ) then raise exception 'Rejection did not preserve the exact rejected revision'; end if;
  perform public.edit_outreach_draft(agency_a, rejected, message_version, 'Revised message', 'Freshly reviewed copy.');
  select version into message_version from public.outreach_messages where agency_id = agency_a and id = rejected;
  if (select state from public.outreach_messages where agency_id = agency_a and id = rejected) <> 'draft'
    or (select count(*) from public.outreach_approval_history where agency_id = agency_a and message_id = rejected) <> 1 then
    raise exception 'Revision did not retain the rejection history and return to draft';
  end if;
  begin
    perform public.simulate_outreach_send(agency_a, rejected, message_version);
    raise exception 'Revised but unapproved draft was sent';
  exception when check_violation then null; end;
  perform public.request_outreach_approval(agency_a, rejected, message_version);
  select version into message_version from public.outreach_messages where agency_id = agency_a and id = rejected;
  perform public.decide_outreach_message(agency_a, rejected, message_version, 'approved', null);
  select version into message_version from public.outreach_messages where agency_id = agency_a and id = rejected;
  perform public.simulate_outreach_send(agency_a, rejected, message_version);
  select count(*) into history_count from public.outreach_approval_history
  where agency_id = agency_a and message_id = rejected;
  if history_count <> 2
    or not exists (
      select 1 from public.outreach_approval_history history
      where history.agency_id = agency_a and history.message_id = rejected and history.decision = 'rejected'
        and history.payload_snapshot->>'body' = 'Do not send.'
    )
    or not exists (
      select 1 from public.outreach_approval_history history
      where history.agency_id = agency_a and history.message_id = rejected and history.decision = 'approved'
        and history.payload_snapshot->>'body' = 'Freshly reviewed copy.'
    )
    or (select body from public.outreach_messages where agency_id = agency_a and id = rejected) <> 'Freshly reviewed copy.' then
    raise exception 'Fresh approval did not preserve and bind the revised content';
  end if;

  pending_for_viewer := public.create_outreach_draft(agency_a, campaign_a, creator_a, 'Viewer decision target', 'Await approval.');
  perform public.request_outreach_approval(agency_a, pending_for_viewer, 1);
  select version into pending_version from public.outreach_messages where agency_id = agency_a and id = pending_for_viewer;

  sequence_key := public.create_outreach_sequence(agency_a, campaign_a, creator_a, jsonb_build_array(
    jsonb_build_object('subject', 'Sequence initial', 'body', 'Initial manual text', 'after_days', 0),
    jsonb_build_object('subject', 'Sequence follow-up', 'body', 'Follow-up manual text', 'after_days', 1)
  ));
  select id, version into sequence_message, message_version
  from public.outreach_messages where agency_id = agency_a and sequence_id = sequence_key and state = 'draft';
  perform public.request_outreach_approval(agency_a, sequence_message, message_version);
  select version into message_version from public.outreach_messages where id = sequence_message;
  perform public.decide_outreach_message(agency_a, sequence_message, message_version, 'approved', null);
  select version into message_version from public.outreach_messages where id = sequence_message;
  perform public.simulate_outreach_send(agency_a, sequence_message, message_version);
  select queue.timing into timing from public.outreach_follow_up_queue queue
  where queue.agency_id = agency_a and queue.sequence_id = sequence_key;
  if timing is distinct from 'upcoming' then raise exception 'Follow-up timing was not derived from the send timestamp'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', viewer_a, 'role', 'authenticated')::text, true);
  if not exists (select 1 from public.outreach_conversations where agency_id = agency_a)
    or not exists (select 1 from public.outreach_sequences where agency_id = agency_a)
    or not exists (select 1 from public.outreach_sequence_steps where agency_id = agency_a)
    or not exists (select 1 from public.outreach_messages where agency_id = agency_a)
    or not exists (select 1 from public.outreach_approval_history where agency_id = agency_a)
    or not exists (select 1 from public.outreach_follow_up_queue where agency_id = agency_a) then
    raise exception 'Agency viewer cannot read every authorized outreach resource';
  end if;
  begin
    perform public.create_outreach_draft(agency_a, campaign_a, creator_a, 'Viewer draft', 'Must be denied.');
    raise exception 'Viewer created outreach';
  exception when insufficient_privilege then null; end;
  begin
    perform public.decide_outreach_message(agency_a, pending_for_viewer, pending_version, 'approved', null);
    raise exception 'Viewer approved a message';
  exception when insufficient_privilege then null; end;
  begin
    perform public.decide_outreach_message(agency_a, pending_for_viewer, pending_version, 'rejected', 'Viewer cannot decide.');
    raise exception 'Viewer rejected a message';
  exception when insufficient_privilege then null; end;
  begin
    perform public.simulate_outreach_send(agency_a, pending_for_viewer, pending_version);
    raise exception 'Viewer simulated a send';
  exception when insufficient_privilege then null; end;
  begin
    perform public.edit_outreach_draft(agency_a, pending_for_viewer, pending_version, 'Viewer edit', 'Denied.');
    raise exception 'Viewer edited a draft';
  exception when insufficient_privilege then null; end;
  begin
    perform public.request_outreach_approval(agency_a, pending_for_viewer, pending_version);
    raise exception 'Viewer requested approval';
  exception when insufficient_privilege then null; end;
  begin
    perform public.create_outreach_sequence(agency_a, campaign_a, creator_a, jsonb_build_array(
      jsonb_build_object('subject', 'Viewer sequence', 'body', 'Denied.', 'after_days', 0)
    ));
    raise exception 'Viewer created a sequence';
  exception when insufficient_privilege then null; end;
  begin
    perform public.create_due_outreach_follow_up(agency_a, sequence_key);
    raise exception 'Viewer created a follow-up';
  exception when insufficient_privilege then null; end;
  begin
    perform public.manage_outreach_sequence(agency_a, sequence_key, 'pause');
    raise exception 'Viewer changed a sequence';
  exception when insufficient_privilege then null; end;
  begin
    perform public.record_simulated_outreach_reply(
      agency_a,
      (select id from public.outreach_conversations
        where agency_id = agency_a and campaign_id = campaign_a and creator_id = creator_a),
      'Viewer reply must be denied.'
    );
    raise exception 'Viewer recorded a reply';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.outreach_approval_history
      (agency_id, message_id, decision, payload_snapshot, message_version, actor_id)
    values (agency_a, draft, 'approved', '{}', 1, owner_a);
    raise exception 'Ordinary role inserted approval history';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.outreach_approval_history where agency_id = agency_a and message_id = draft;
    raise exception 'Ordinary role deleted approval history';
  exception when insufficient_privilege then null; end;
  begin
    update public.outreach_messages set state = 'approved'
    where agency_id = agency_a and id = pending_for_viewer;
    raise exception 'Ordinary role forged an approved state';
  exception when insufficient_privilege then null; end;
  if exists (
    select 1 from public.operational_activity
    where agency_id = agency_a and entity_type in ('message', 'sequence', 'conversation') and actor_id <> owner_a
  ) then raise exception 'Outreach activity attribution does not match the authenticated actor'; end if;
  begin
    update public.outreach_approval_history set reason = 'Forged'
    where agency_id = agency_a and message_id = draft;
    raise exception 'Ordinary role rewrote approval history';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.operational_activity (agency_id, campaign_id, entity_type, entity_id, actor_id, action)
    values (agency_a, campaign_a, 'message', draft, owner_b, 'forged');
    raise exception 'Ordinary role forged an activity actor';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_b, 'role', 'authenticated')::text, true);
  if exists (select 1 from public.outreach_conversations where agency_id = agency_a)
    or exists (select 1 from public.outreach_sequences where agency_id = agency_a)
    or exists (select 1 from public.outreach_sequence_steps where agency_id = agency_a)
    or exists (select 1 from public.outreach_messages where agency_id = agency_a)
    or exists (select 1 from public.outreach_approval_history where agency_id = agency_a)
    or exists (select 1 from public.outreach_follow_up_queue where agency_id = agency_a) then
    raise exception 'Cross-tenant conversation read was allowed';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_a, 'role', 'authenticated')::text, true);
  insert into phase1c_outreach_ids
    (owner_a, owner_b, viewer_a, agency_a, agency_b, campaign_a, campaign_b, creator_a, creator_b,
      draft, rejected, sequence_key, sequence_message)
  values (owner_a, owner_b, viewer_a, agency_a, agency_b, campaign_a, campaign_b, creator_a, creator_b,
    draft, rejected, sequence_key, sequence_message);
end;
$$;

reset role;
do $$
declare
  state phase1c_outreach_ids%rowtype;
begin
  select * into state from phase1c_outreach_ids limit 1;
  begin
    insert into public.outreach_conversations (agency_id, campaign_id, creator_id, created_by)
    values (state.agency_a, state.campaign_a, state.creator_b, state.owner_a);
    raise exception 'Accepted cross-tenant creator composite reference';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.outreach_conversations (agency_id, campaign_id, creator_id, created_by)
    values (state.agency_a, state.campaign_b, state.creator_a, state.owner_a);
    raise exception 'Accepted cross-tenant campaign composite reference';
  exception when foreign_key_violation then null; end;
end;
$$;
set local session_replication_role = replica;
update public.outreach_messages message set sent_at = clock_timestamp() - interval '2 days'
from phase1c_outreach_ids state
where message.agency_id = state.agency_a and message.id = state.sequence_message;
set local session_replication_role = origin;
set local role authenticated;

do $$
declare
  state phase1c_outreach_ids%rowtype;
  follow_up uuid;
  sequence_key2 uuid;
  message_id uuid;
  message_version integer;
  action_count integer;
  creator_c uuid;
  creator_d uuid;
  recovery_sequence uuid;
  recovery_message uuid;
  recovery_version integer;
  recovery_history_count integer;
  lifecycle_campaign uuid;
  lifecycle_creator uuid;
  lifecycle_draft uuid;
  lifecycle_pending uuid;
  lifecycle_pending_version integer;
  lifecycle_approved uuid;
  lifecycle_approved_version integer;
  lifecycle_sequence uuid;
  lifecycle_sequence_message uuid;
  lifecycle_sequence_version integer;
  lifecycle_reply uuid;
  lifecycle_status_step public.campaign_stage;
begin
  select * into state from phase1c_outreach_ids limit 1;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', state.owner_a, 'role', 'authenticated')::text, true);
  if (select queue.timing from public.outreach_follow_up_queue queue
    where queue.agency_id = state.agency_a and queue.sequence_id = state.sequence_key) is distinct from 'due' then
    raise exception 'Persisted timestamp did not make the follow-up due';
  end if;
  follow_up := public.create_due_outreach_follow_up(state.agency_a, state.sequence_key);
  if public.create_due_outreach_follow_up(state.agency_a, state.sequence_key) <> follow_up then
    raise exception 'Repeated follow-up creation did not return the existing draft';
  end if;
  perform public.record_simulated_outreach_reply(
    state.agency_a,
    (select id from public.outreach_conversations
      where agency_id = state.agency_a and campaign_id = state.campaign_a and creator_id = state.creator_a),
    'Simulated reply from the creator.'
  );
  if (select status from public.outreach_sequences where agency_id = state.agency_a and id = state.sequence_key) <> 'stopped'
    or (select message.state from public.outreach_messages message
      where message.agency_id = state.agency_a and message.id = follow_up) <> 'cancelled'
    or exists (
      select 1 from public.outreach_follow_up_queue queue
      where queue.agency_id = state.agency_a and queue.sequence_id = state.sequence_key
    ) then
    raise exception 'Creator reply did not stop and cancel outstanding follow-ups';
  end if;
  if (select creator.status from public.creators creator
    where creator.agency_id = state.agency_a and creator.id = state.creator_a) <> 'responded' then
    raise exception 'Simulated reply did not apply the documented relationship-stage transition';
  end if;

  creator_c := public.create_creator_profile(state.agency_a, 'Phase 1C Creator C', 'Instagram', 'phase1c-c', '{}');
  insert into public.campaign_creators (agency_id, campaign_id, creator_id)
    values (state.agency_a, state.campaign_a, creator_c);
  sequence_key2 := public.create_outreach_sequence(state.agency_a, state.campaign_a, creator_c, jsonb_build_array(
    jsonb_build_object('subject', 'Pause flow', 'body', 'Initial', 'after_days', 0),
    jsonb_build_object('subject', 'Pause follow-up', 'body', 'Follow-up', 'after_days', 1)
  ));
  select message.id into message_id from public.outreach_messages message
  where message.agency_id = state.agency_a and message.sequence_id = sequence_key2 and message.state = 'draft';
  select message.version into message_version from public.outreach_messages message where message.id = message_id;
  perform public.request_outreach_approval(state.agency_a, message_id, message_version);
  select message.version into message_version from public.outreach_messages message where message.id = message_id;
  perform public.decide_outreach_message(state.agency_a, message_id, message_version, 'approved', null);
  select message.version into message_version from public.outreach_messages message where message.id = message_id;
  perform public.simulate_outreach_send(state.agency_a, message_id, message_version);
  perform public.manage_outreach_sequence(state.agency_a, sequence_key2, 'pause');
  perform public.manage_outreach_sequence(state.agency_a, sequence_key2, 'resume');
  perform public.manage_outreach_sequence(state.agency_a, sequence_key2, 'cancel');
  if (select sequence.status from public.outreach_sequences sequence
    where sequence.agency_id = state.agency_a and sequence.id = sequence_key2) <> 'cancelled' then
    raise exception 'Pause, resume, or cancellation did not persist';
  end if;

  creator_d := public.create_creator_profile(state.agency_a, 'Phase 1C Creator D', 'Instagram', 'phase1c-d', '{}');
  insert into public.campaign_creators (agency_id, campaign_id, creator_id)
    values (state.agency_a, state.campaign_a, creator_d);
  recovery_sequence := public.create_outreach_sequence(state.agency_a, state.campaign_a, creator_d, jsonb_build_array(
    jsonb_build_object('subject', 'Rejected sequence original', 'body', 'Rejected sequence body', 'after_days', 0)
  ));
  select message.id, message.version into recovery_message, recovery_version
  from public.outreach_messages message
  where message.agency_id = state.agency_a and message.sequence_id = recovery_sequence;
  perform public.request_outreach_approval(state.agency_a, recovery_message, recovery_version);
  select version into recovery_version from public.outreach_messages where agency_id = state.agency_a and id = recovery_message;
  perform public.decide_outreach_message(
    state.agency_a, recovery_message, recovery_version, 'rejected', 'Revise the original sequence copy.'
  );
  select version into recovery_version from public.outreach_messages where agency_id = state.agency_a and id = recovery_message;
  if (select sequence.status from public.outreach_sequences sequence
      where sequence.agency_id = state.agency_a and sequence.id = recovery_sequence) <> 'paused'
    or (select sequence.stop_reason from public.outreach_sequences sequence
      where sequence.agency_id = state.agency_a and sequence.id = recovery_sequence) <> 'message_rejected' then
    raise exception 'Sequence rejection did not pause the sequence with its rejection reason';
  end if;
  perform pg_temp.assert_workflow_blocked(format(
    'select public.simulate_outreach_send(%L,%L,%s)', state.agency_a, recovery_message, recovery_version
  ));
  perform public.edit_outreach_draft(
    state.agency_a, recovery_message, recovery_version, 'Revised sequence message', 'Fresh sequence copy.'
  );
  select version into recovery_version from public.outreach_messages where agency_id = state.agency_a and id = recovery_message;
  if (select message.state from public.outreach_messages message
      where message.agency_id = state.agency_a and message.id = recovery_message) <> 'draft'
    or (select sequence.status from public.outreach_sequences sequence
      where sequence.agency_id = state.agency_a and sequence.id = recovery_sequence) <> 'draft'
    or (select sequence.stop_reason from public.outreach_sequences sequence
      where sequence.agency_id = state.agency_a and sequence.id = recovery_sequence) is not null then
    raise exception 'Editing a rejected initial message did not reopen its sequence for a fresh review';
  end if;
  select count(*) into recovery_history_count from public.outreach_approval_history history
  where history.agency_id = state.agency_a and history.message_id = recovery_message;
  if recovery_history_count <> 1 or not exists (
    select 1 from public.outreach_approval_history history
    where history.agency_id = state.agency_a and history.message_id = recovery_message
      and history.decision = 'rejected' and history.payload_snapshot->>'body' = 'Rejected sequence body'
  ) then raise exception 'Sequence revision did not preserve the rejected payload snapshot'; end if;
  perform public.request_outreach_approval(state.agency_a, recovery_message, recovery_version);
  select version into recovery_version from public.outreach_messages where agency_id = state.agency_a and id = recovery_message;
  perform public.decide_outreach_message(state.agency_a, recovery_message, recovery_version, 'approved', null);
  select version into recovery_version from public.outreach_messages where agency_id = state.agency_a and id = recovery_message;
  perform public.simulate_outreach_send(state.agency_a, recovery_message, recovery_version);
  if (select sequence.status from public.outreach_sequences sequence
      where sequence.agency_id = state.agency_a and sequence.id = recovery_sequence) <> 'completed'
    or (select count(*) from public.outreach_approval_history history
      where history.agency_id = state.agency_a and history.message_id = recovery_message) <> 2
    or not exists (
      select 1 from public.outreach_approval_history history
      where history.agency_id = state.agency_a and history.message_id = recovery_message
        and history.decision = 'approved' and history.payload_snapshot->>'body' = 'Fresh sequence copy.'
    ) then raise exception 'Revised sequence content did not require a distinct fresh approval'; end if;

  insert into public.campaigns (agency_id, client_id, name)
  values (state.agency_a, (select client_id from public.campaigns where id = state.campaign_a), 'Phase 1C Lifecycle Campaign')
  returning id into lifecycle_campaign;
  lifecycle_creator := public.create_creator_profile(
    state.agency_a, 'Phase 1C Lifecycle Creator', 'Instagram', 'phase1c-lifecycle', '{}'
  );
  insert into public.campaign_creators (agency_id, campaign_id, creator_id)
    values (state.agency_a, lifecycle_campaign, lifecycle_creator);
  lifecycle_draft := public.create_outreach_draft(
    state.agency_a, lifecycle_campaign, lifecycle_creator, 'Lifecycle draft', 'Draft for lifecycle checks.'
  );
  lifecycle_pending := public.create_outreach_draft(
    state.agency_a, lifecycle_campaign, lifecycle_creator, 'Lifecycle pending', 'Pending for lifecycle checks.'
  );
  perform public.request_outreach_approval(state.agency_a, lifecycle_pending, 1);
  select version into lifecycle_pending_version from public.outreach_messages
  where agency_id = state.agency_a and id = lifecycle_pending;
  lifecycle_approved := public.create_outreach_draft(
    state.agency_a, lifecycle_campaign, lifecycle_creator, 'Lifecycle approved', 'Approved for lifecycle checks.'
  );
  perform public.request_outreach_approval(state.agency_a, lifecycle_approved, 1);
  select version into lifecycle_approved_version from public.outreach_messages
  where agency_id = state.agency_a and id = lifecycle_approved;
  perform public.decide_outreach_message(state.agency_a, lifecycle_approved, lifecycle_approved_version, 'approved', null);
  select version into lifecycle_approved_version from public.outreach_messages
  where agency_id = state.agency_a and id = lifecycle_approved;
  lifecycle_sequence := public.create_outreach_sequence(
    state.agency_a, lifecycle_campaign, lifecycle_creator, jsonb_build_array(
      jsonb_build_object('subject', 'Lifecycle sequence', 'body', 'Initial lifecycle message', 'after_days', 0),
      jsonb_build_object('subject', 'Lifecycle follow-up', 'body', 'Lifecycle follow-up text', 'after_days', 1)
    )
  );
  select message.id, message.version into lifecycle_sequence_message, lifecycle_sequence_version
  from public.outreach_messages message
  where message.agency_id = state.agency_a and message.sequence_id = lifecycle_sequence and message.state = 'draft';
  perform public.request_outreach_approval(state.agency_a, lifecycle_sequence_message, lifecycle_sequence_version);
  select version into lifecycle_sequence_version from public.outreach_messages
  where agency_id = state.agency_a and id = lifecycle_sequence_message;
  perform public.decide_outreach_message(state.agency_a, lifecycle_sequence_message, lifecycle_sequence_version, 'approved', null);
  select version into lifecycle_sequence_version from public.outreach_messages
  where agency_id = state.agency_a and id = lifecycle_sequence_message;
  perform public.simulate_outreach_send(state.agency_a, lifecycle_sequence_message, lifecycle_sequence_version);

  begin
    update public.campaign_creators set status = 'declined'
    where agency_id = state.agency_a and campaign_id = lifecycle_campaign and creator_id = lifecycle_creator;
    perform pg_temp.assert_workflow_blocked(format(
      'select public.decide_outreach_message(%L,%L,%s,''approved'',null)',
      state.agency_a, lifecycle_pending, lifecycle_pending_version
    ));
    perform pg_temp.assert_workflow_blocked(format(
      'select public.simulate_outreach_send(%L,%L,%s)', state.agency_a, lifecycle_approved, lifecycle_approved_version
    ));
    perform pg_temp.assert_workflow_blocked(format(
      'select public.edit_outreach_draft(%L,%L,1,''Edited'',''Denied'')',
      state.agency_a, lifecycle_draft
    ));
    perform pg_temp.assert_workflow_blocked(format(
      'select public.request_outreach_approval(%L,%L,1)', state.agency_a, lifecycle_draft
    ));
    perform public.manage_outreach_sequence(state.agency_a, lifecycle_sequence, 'pause');
    perform pg_temp.assert_workflow_blocked(format(
      'select public.create_due_outreach_follow_up(%L,%L)', state.agency_a, lifecycle_sequence
    ));
    perform pg_temp.assert_workflow_blocked(format(
      'select public.manage_outreach_sequence(%L,%L,''resume'')', state.agency_a, lifecycle_sequence
    ));
    raise exception 'rollback assignment lifecycle fixture' using errcode = 'P0001';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'rollback assignment lifecycle fixture' then raise; end if;
  end;

  begin
    update public.creators set status = 'archived'
    where agency_id = state.agency_a and id = lifecycle_creator;
    perform pg_temp.assert_workflow_blocked(format(
      'select public.decide_outreach_message(%L,%L,%s,''approved'',null)',
      state.agency_a, lifecycle_pending, lifecycle_pending_version
    ));
    perform pg_temp.assert_workflow_blocked(format(
      'select public.simulate_outreach_send(%L,%L,%s)', state.agency_a, lifecycle_approved, lifecycle_approved_version
    ));
    perform pg_temp.assert_workflow_blocked(format(
      'select public.edit_outreach_draft(%L,%L,1,''Edited'',''Denied'')',
      state.agency_a, lifecycle_draft
    ));
    perform pg_temp.assert_workflow_blocked(format(
      'select public.request_outreach_approval(%L,%L,1)', state.agency_a, lifecycle_draft
    ));
    perform public.manage_outreach_sequence(state.agency_a, lifecycle_sequence, 'pause');
    perform pg_temp.assert_workflow_blocked(format(
      'select public.create_due_outreach_follow_up(%L,%L)', state.agency_a, lifecycle_sequence
    ));
    perform pg_temp.assert_workflow_blocked(format(
      'select public.manage_outreach_sequence(%L,%L,''resume'')', state.agency_a, lifecycle_sequence
    ));
    lifecycle_reply := public.record_simulated_outreach_reply(
      state.agency_a,
      (select conversation.id from public.outreach_conversations conversation
        where conversation.agency_id = state.agency_a
          and conversation.campaign_id = lifecycle_campaign and conversation.creator_id = lifecycle_creator),
      'Historical reply after creator archival.'
    );
    if (select creator.status from public.creators creator
        where creator.agency_id = state.agency_a and creator.id = lifecycle_creator) <> 'archived'
      or not exists (
        select 1 from public.outreach_messages message
        where message.agency_id = state.agency_a and message.id = lifecycle_reply
          and message.direction = 'inbound' and message.state = 'received'
      ) then raise exception 'Historical reply failed after creator archival'; end if;
    raise exception 'rollback creator lifecycle fixture' using errcode = 'P0001';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'rollback creator lifecycle fixture' then raise; end if;
  end;

  begin
    foreach lifecycle_status_step in array array[
      'planning','sourcing','recruitment','production','review','publishing','reporting','completed'
    ]::public.campaign_stage[] loop
      update public.campaigns set status = lifecycle_status_step
      where agency_id = state.agency_a and id = lifecycle_campaign;
    end loop;
    perform pg_temp.assert_workflow_blocked(format(
      'select public.decide_outreach_message(%L,%L,%s,''approved'',null)',
      state.agency_a, lifecycle_pending, lifecycle_pending_version
    ));
    perform pg_temp.assert_workflow_blocked(format(
      'select public.simulate_outreach_send(%L,%L,%s)', state.agency_a, lifecycle_approved, lifecycle_approved_version
    ));
    perform pg_temp.assert_workflow_blocked(format(
      'select public.edit_outreach_draft(%L,%L,1,''Edited'',''Denied'')',
      state.agency_a, lifecycle_draft
    ));
    perform pg_temp.assert_workflow_blocked(format(
      'select public.request_outreach_approval(%L,%L,1)', state.agency_a, lifecycle_draft
    ));
    perform pg_temp.assert_workflow_blocked(format(
      'select public.create_due_outreach_follow_up(%L,%L)', state.agency_a, lifecycle_sequence
    ));
    if exists (select 1 from public.outreach_follow_up_queue queue
      where queue.agency_id = state.agency_a and queue.sequence_id = lifecycle_sequence) then
      raise exception 'Completed campaign still exposes actionable follow-up work';
    end if;
    update public.campaigns set status = 'archived'
    where agency_id = state.agency_a and id = lifecycle_campaign;
    perform pg_temp.assert_workflow_blocked(format(
      'select public.simulate_outreach_send(%L,%L,%s)', state.agency_a, lifecycle_approved, lifecycle_approved_version
    ));
    lifecycle_reply := public.record_simulated_outreach_reply(
      state.agency_a,
      (select conversation.id from public.outreach_conversations conversation
        where conversation.agency_id = state.agency_a
          and conversation.campaign_id = lifecycle_campaign and conversation.creator_id = lifecycle_creator),
      'Historical reply after campaign archival.'
    );
    if not exists (
      select 1 from public.outreach_messages message
      where message.agency_id = state.agency_a and message.id = lifecycle_reply
        and message.direction = 'inbound' and message.state = 'received'
    ) then raise exception 'Historical reply failed after campaign archival'; end if;
    raise exception 'rollback campaign lifecycle fixture' using errcode = 'P0001';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'rollback campaign lifecycle fixture' then raise; end if;
  end;

  select count(*) into action_count from public.operational_activity activity
  where activity.agency_id = state.agency_a
    and activity.action in ('draft_created', 'draft_edited', 'message_approved', 'message_rejected', 'simulated_sent',
      'simulated_reply_received', 'follow_up_created', 'follow_up_cancelled', 'sequence_paused', 'sequence_resumed', 'sequence_cancelled');
  if action_count < 12 then raise exception 'Outreach lifecycle activity is incomplete'; end if;
end;
$$;
rollback;

do $$
begin
  if exists (select 1 from auth.users where id in (
    'ac000000-0000-4000-8000-000000000001',
    'ac000000-0000-4000-8000-000000000002',
    'ac000000-0000-4000-8000-000000000003'
  )) or exists (select 1 from public.agencies where name in ('Phase 1C Agency A', 'Phase 1C Agency B')) then
    raise exception 'Phase 1C authorization fixtures were not rolled back';
  end if;
end;
$$;
