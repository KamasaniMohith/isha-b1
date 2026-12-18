-- Disposable PostgreSQL only. All fixtures are rolled back.
begin;
insert into auth.users (id, email) values
  ('ab000000-0000-4000-8000-000000000001', 'owner-a@phase1b.example.test'),
  ('ab000000-0000-4000-8000-000000000002', 'owner-b@phase1b.example.test'),
  ('ab000000-0000-4000-8000-000000000003', 'viewer@phase1b.example.test'),
  ('ab000000-0000-4000-8000-000000000004', 'manager@phase1b.example.test');

set local role authenticated;
do $$
declare
  owner_a uuid := 'ab000000-0000-4000-8000-000000000001';
  owner_b uuid := 'ab000000-0000-4000-8000-000000000002';
  viewer_a uuid := 'ab000000-0000-4000-8000-000000000003';
  manager_a uuid := 'ab000000-0000-4000-8000-000000000004';
  tenant_a uuid;
  tenant_b uuid;
  client_a uuid;
  client_b uuid;
  campaign_a uuid;
  second_campaign uuid;
  campaign_b uuid;
  creator_a uuid;
  creator_b uuid;
  assignment_a uuid;
  item uuid;
  cancelled_item uuid;
  campaign_step public.campaign_stage;
  empty_campaign uuid;
  rejection_detail text;
  engagement numeric;
  current_version integer;
  affected integer;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_b)::text, true);
  tenant_b := public.create_workspace('Synthetic Agency B', gen_random_uuid());
  insert into public.clients (agency_id,name) values (tenant_b,'Private B brand') returning id into client_b;
  insert into public.campaigns (agency_id,client_id,name) values (tenant_b,client_b,'Private B campaign') returning id into campaign_b;
  creator_b := public.create_creator_profile(tenant_b,'Private B creator','instagram','a-creator','{}');
  insert into public.campaign_budgets (agency_id,campaign_id,amount,currency) values (tenant_b,campaign_b,1199,'USD');

  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_a)::text, true);
  tenant_a := public.create_workspace('Synthetic Agency A', gen_random_uuid());
  perform public.update_workspace_membership(tenant_a, viewer_a, 'viewer', false);
  perform public.update_workspace_membership(tenant_a, manager_a, 'manager', false);
  insert into public.clients (agency_id,name) values (tenant_a,'Synthetic Brand') returning id into client_a;
  insert into public.campaigns (agency_id,client_id,name,manager_id,starts_on,ends_on)
    values (tenant_a,client_a,'Synthetic Campaign',manager_a,'2026-12-01','2026-12-31') returning id into campaign_a;
  insert into public.campaigns (agency_id,client_id,name) values (tenant_a,client_a,'Second Campaign') returning id into second_campaign;
  update public.campaigns set status = 'planning' where id = campaign_a;
  begin
    update public.campaigns set status = 'production' where id = campaign_a;
    raise exception 'Skipped a campaign lifecycle stage';
  exception when check_violation then null; end;
  begin
    update public.campaigns set ends_on = '2026-11-01' where id = campaign_a;
    raise exception 'Accepted reversed campaign dates';
  exception when check_violation then null; end;

  creator_a := public.create_creator_profile(tenant_a,'Synthetic Creator',' Instagram ','@A-Creator','{"followers":1000}');
  begin
    perform public.create_creator_profile(tenant_a,'Duplicate Profile','instagram','a-creator','{}');
    raise exception 'Accepted a duplicate normalized creator identity';
  exception when unique_violation then null; end;
  if exists (select 1 from public.creators where name = 'Duplicate Profile') then raise exception 'Creator creation was not atomic'; end if;
  foreach engagement in array array[0::numeric, 100, 12.34, null] loop
    update public.creators set engagement_percent = engagement where id = creator_a;
    if (select engagement_percent from public.creators where id = creator_a) is distinct from engagement then
      raise exception 'Valid engagement value was not stored: %', engagement;
    end if;
  end loop;
  begin
    update public.creators set engagement_percent = 'NaN'::numeric where id = creator_a;
    raise exception 'Accepted NaN engagement';
  exception when check_violation then null; end;
  foreach engagement in array array[-0.01::numeric, 100.01, 'Infinity'::numeric, '-Infinity'::numeric] loop
    begin
      update public.creators set engagement_percent = engagement where id = creator_a;
      raise exception 'Accepted invalid engagement: %', engagement;
    exception when check_violation or numeric_value_out_of_range then null; end;
  end loop;
  update public.creators set status = 'confirmed' where id = creator_a;
  insert into public.campaign_creators (agency_id,campaign_id,creator_id,requirements)
    values (tenant_a,campaign_a,creator_a,'One clip') returning id into assignment_a;
  insert into public.campaign_creators (agency_id,campaign_id,creator_id) values (tenant_a,second_campaign,creator_a);
  begin
    insert into public.campaign_creators (agency_id,campaign_id,creator_id) values (tenant_a,campaign_a,creator_a);
    raise exception 'Accepted duplicate assignment';
  exception when unique_violation then null; end;
  begin
    insert into public.campaign_creators (agency_id,campaign_id,creator_id) values (tenant_a,campaign_a,creator_b);
    raise exception 'Accepted cross-tenant creator reference';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.campaigns (agency_id,client_id,name) values (tenant_a,client_b,'Bad campaign');
    raise exception 'Accepted cross-tenant client reference';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.clients (agency_id,name) values (tenant_b,'Bad write');
    raise exception 'Accepted cross-tenant insert';
  exception when insufficient_privilege then null; end;
  update public.campaigns set name = 'Bad update' where id = campaign_b;
  if found then raise exception 'Accepted cross-tenant update'; end if;

  insert into public.deliverables (agency_id,campaign_id,assignment_id,kind,platform,due_on)
    values (tenant_a,campaign_a,assignment_a,'Short clip','Instagram','2026-12-30') returning id,version into item,current_version;
  begin
    update public.campaigns set status = 'archived' where id = campaign_a;
    raise exception 'Allowed campaign archival with pending work';
  exception when check_violation then
    get stacked diagnostics rejection_detail = PG_EXCEPTION_DETAIL;
    if rejection_detail is distinct from 'campaign_open_deliverables' then raise; end if;
  end;
  begin
    insert into public.deliverables (agency_id,campaign_id,assignment_id,kind,platform,due_on)
      values (tenant_a,second_campaign,assignment_a,'Bad deliverable','Instagram','2026-12-30');
    raise exception 'Accepted wrong-campaign assignment';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.deliverable_history (agency_id,campaign_id,deliverable_id,stage,expected_version)
      values (tenant_a,second_campaign,item,'approved',current_version);
    raise exception 'Accepted wrong-campaign review';
  exception when foreign_key_violation then null; end;
  begin
    update public.deliverables set status = 'approved' where id = item;
    raise exception 'Allowed direct status update';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.deliverable_history (agency_id,campaign_id,deliverable_id,stage,expected_version)
      values (tenant_a,campaign_a,item,'approved',current_version);
    raise exception 'Accepted approval before submission';
  exception when check_violation then null; end;
  begin
    update public.campaign_creators set status = 'archived' where id = assignment_a;
    raise exception 'Allowed archiving an assignment with unfinished work';
  exception when check_violation then null; end;

  insert into public.deliverable_history (agency_id,campaign_id,deliverable_id,stage,expected_version,url)
    values (tenant_a,campaign_a,item,'submitted',1,'https://example.test/one');
  insert into public.deliverable_history (agency_id,campaign_id,deliverable_id,stage,expected_version)
    values (tenant_a,campaign_a,item,'in_review',2);
  insert into public.deliverable_history (agency_id,campaign_id,deliverable_id,stage,expected_version,notes)
    values (tenant_a,campaign_a,item,'revision_requested',3,'Restore the caption.');
  begin
    insert into public.deliverable_history (agency_id,campaign_id,deliverable_id,stage,expected_version,url)
      values (tenant_a,campaign_a,item,'submitted',1,'https://example.test/stale');
    raise exception 'Accepted a stale submission';
  exception when serialization_failure then null; end;
  insert into public.deliverable_history (agency_id,campaign_id,deliverable_id,stage,expected_version,url)
    values (tenant_a,campaign_a,item,'submitted',4,'https://example.test/two');
  insert into public.deliverable_history (agency_id,campaign_id,deliverable_id,stage,expected_version,notes)
    values (tenant_a,campaign_a,item,'approved',5,'Accepted revision 2.');
  foreach campaign_step in array enum_range('sourcing'::public.campaign_stage, 'reporting'::public.campaign_stage) loop
    update public.campaigns set status = campaign_step where id = campaign_a;
  end loop;
  begin
    update public.campaigns set status = 'completed' where id = campaign_a;
    raise exception 'Allowed campaign completion with approved but unpublished work';
  exception when check_violation then
    get stacked diagnostics rejection_detail = PG_EXCEPTION_DETAIL;
    if rejection_detail is distinct from 'campaign_open_deliverables' then raise; end if;
  end;
  if (select status from public.campaigns where id = campaign_a) <> 'reporting' then
    raise exception 'Rejected close changed the campaign';
  end if;
  insert into public.deliverable_history (agency_id,campaign_id,deliverable_id,stage,expected_version,url,evidence_label)
    values (tenant_a,campaign_a,item,'published',6,'https://example.test/live','Manual publication reference');
  if (select status from public.deliverables where id = item) <> 'published'
    or (select count(*) from public.deliverable_history where deliverable_id = item and actor_id = owner_a) <> 6
    or (select array_agg(url order by revision) from public.deliverable_history where deliverable_id = item and stage = 'submitted')
      is distinct from array['https://example.test/one','https://example.test/two'] then
    raise exception 'Delivery state or immutable revision history is incorrect';
  end if;
  begin
    update public.deliverable_history set notes = 'Forged';
    raise exception 'Allowed rewriting review history';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.operational_activity (agency_id,entity_type,entity_id,actor_id,action)
      values (tenant_a,'campaign',campaign_a,owner_b,'forged');
    raise exception 'Allowed forging activity';
  exception when insufficient_privilege then null; end;
  insert into public.deliverables (agency_id,campaign_id,assignment_id,kind,platform,due_on)
    values (tenant_a,campaign_a,assignment_a,'Spare clip','Instagram','2026-12-30') returning id into cancelled_item;
  insert into public.deliverable_history (agency_id,campaign_id,deliverable_id,stage,expected_version)
    values (tenant_a,campaign_a,cancelled_item,'cancelled',1);
  update public.campaigns set status = 'completed' where id = campaign_a;
  if (select status from public.campaigns where id = campaign_a) <> 'completed' then
    raise exception 'Campaign with published and cancelled deliverables did not complete';
  end if;
  begin
    insert into public.deliverables (agency_id,campaign_id,assignment_id,kind,platform,due_on)
      values (tenant_a,campaign_a,assignment_a,'Late clip','Instagram','2026-12-30');
    raise exception 'Accepted new work after campaign completion';
  exception when check_violation then
    get stacked diagnostics rejection_detail = PG_EXCEPTION_DETAIL;
    if rejection_detail is distinct from 'campaign_deliverables_closed' then raise; end if;
  end;
  update public.campaign_creators set status = 'archived' where id = assignment_a;
  if not exists (select 1 from public.operational_activity where entity_id = assignment_a and action = 'archived' and actor_id = owner_a) then
    raise exception 'Missing archive activity';
  end if;

  insert into public.campaign_budgets (agency_id,campaign_id,amount,currency) values (tenant_a,campaign_a,900,'USD');
  insert into public.creator_rates (agency_id,creator_id,amount,currency) values (tenant_a,creator_a,200,'USD');
  insert into public.assignment_terms (agency_id,campaign_id,assignment_id,amount,currency,terms)
    values (tenant_a,second_campaign,(select id from public.campaign_creators where campaign_id = second_campaign),350,'USD','Private terms');
  if (select count(*) from public.campaign_budgets) <> 1
    or exists (select 1 from public.operational_activity where agency_id <> tenant_a) then raise exception 'Cross-tenant visibility'; end if;
  begin
    insert into public.assignment_terms (agency_id,campaign_id,assignment_id,amount,currency)
      values (tenant_a,second_campaign,assignment_a,1,'USD');
    raise exception 'Accepted wrong-campaign commercial terms';
  exception when foreign_key_violation then null; end;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', viewer_a)::text, true);
  if (select count(*) from public.campaigns) <> 2 or (select count(*) from public.deliverable_history) <> 7
    or (select count(*) from public.campaign_budgets) <> 0
    or (select count(*) from public.creator_rates) <> 0
    or (select count(*) from public.assignment_terms) <> 0 then raise exception 'Viewer scopes are incorrect'; end if;
  begin
    insert into public.clients (agency_id,name) values (tenant_a,'Bad write');
    raise exception 'Viewer write permitted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.update_workspace_membership(tenant_a, viewer_a, 'admin', true);
    raise exception 'Viewer role escalation permitted';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', manager_a)::text, true);
  update public.clients set industry = 'Media' where id = client_a;
  if not found then raise exception 'Manager ordinary write denied'; end if;
  update public.campaign_budgets set amount = 42 where campaign_id = campaign_a;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Manager without finance edited a budget'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_a)::text, true);
  perform public.update_workspace_membership(tenant_a, viewer_a, 'viewer', true);
  perform public.update_workspace_membership(tenant_a, manager_a, 'manager', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', manager_a)::text, true);
  update public.campaign_budgets set amount = 950 where campaign_id = campaign_a;
  if not found then raise exception 'Authorized manager finance write denied'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', viewer_a)::text, true);
  if (select sum(amount) from public.campaign_budgets) <> 950 or (select sum(amount) from public.creator_rates) <> 200
    or (select terms from public.assignment_terms) <> 'Private terms' then raise exception 'Authorized viewer finance read lost'; end if;
  update public.creator_rates set amount = 42 where creator_id = creator_a;
  if found then raise exception 'Viewer with finance edited a rate'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_a)::text, true);
  update public.campaigns set status = 'archived' where id in (campaign_a, second_campaign);
  if (select count(*) from public.campaigns where id in (campaign_a, second_campaign) and status = 'archived') <> 2 then
    raise exception 'Resolved and empty campaigns should allow archival';
  end if;
  insert into public.campaigns (agency_id,client_id,name,deliverable_target)
    values (tenant_a,client_a,'Campaign without scheduled work',1) returning id into empty_campaign;
  foreach campaign_step in array enum_range('planning'::public.campaign_stage, 'completed'::public.campaign_stage) loop
    update public.campaigns set status = campaign_step where id = empty_campaign;
  end loop;
  if (select status from public.campaigns where id = empty_campaign) <> 'completed' then
    raise exception 'An empty campaign can complete even with an unmet planning target';
  end if;
  perform public.update_workspace_membership(tenant_a, viewer_a, null, false);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', viewer_a)::text, true);
  if exists (select 1 from public.campaigns) or exists (select 1 from public.campaign_budgets)
    or exists (select 1 from public.operational_activity) then raise exception 'Revoked membership retains access'; end if;
end;
$$;

set local role anon;
do $$
begin
  perform 1 from public.campaigns;
  raise exception 'Anonymous campaign read permitted';
exception when insufficient_privilege then null;
end;
$$;
rollback;
select 'Phase 1B authorization, lifecycle, integrity, and immutable history passed.';
