import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);
const { PGHOST, PGDATABASE, PGSERVICE, PGHOSTADDR, ISHA_TEST_PSQL } = process.env;
if (PGHOST !== "127.0.0.1" || PGDATABASE !== "isha_phase0_test" || PGSERVICE || PGHOSTADDR) {
  throw new Error("Use a disposable isha_phase0_test database on loopback.");
}

async function sql(statement, applicationName = "isha-phase1b-verify") {
  const { stdout } = await exec(ISHA_TEST_PSQL ?? "psql", ["-XqAt", "-v", "ON_ERROR_STOP=1", "-h", PGHOST, "-d", PGDATABASE, "-c", statement], {
    timeout: 15_000,
    env: { ...process.env, PGAPPNAME: applicationName, PGCONNECT_TIMEOUT: "3" },
  });
  return stdout.trim().split(/\r?\n/).filter(Boolean).at(-1);
}

async function waitForPause(applicationName) {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (await sql("select exists (select 1 from pg_stat_activity where application_name = '" + applicationName + "' and wait_event = 'PgSleep')") === "t") return;
    await delay(100);
  }
  throw new Error("The concurrent transaction did not reach the expected lock.");
}

function actor(user, statement, paused = false) {
  return "begin; set local role authenticated; select set_config('request.jwt.claims', '" +
    JSON.stringify({ sub: user, role: "authenticated" }) + "', true); " + statement +
    (paused ? " do $$ begin perform pg_sleep(3); end $$;" : "") + " commit;";
}

const owner = randomUUID();
const manager = randomUUID();
await sql("insert into auth.users (id,email) values ('" + owner + "','" + owner + "@example.test'),('" + manager + "','" + manager + "@example.test')");
const workspace = await sql(actor(owner, "select public.create_workspace('Concurrency fixture', '" + randomUUID() + "');"));
const client = await sql(actor(owner, "insert into public.clients (agency_id,name) values ('" + workspace + "','Fixture brand') returning id;"));
const campaign = await sql(actor(owner, "insert into public.campaigns (agency_id,client_id,name) values ('" + workspace + "','" + client + "','Fixture campaign') returning id;"));
const creator = await sql(actor(owner, "select public.create_creator_profile('" + workspace + "','Fixture creator','Instagram','fixture','{}');"));
const assignment = await sql(actor(owner, "insert into public.campaign_creators (agency_id,campaign_id,creator_id) values ('" + workspace + "','" + campaign + "','" + creator + "') returning id;"));
const deliverable = await sql(actor(owner, "insert into public.deliverables (agency_id,campaign_id,assignment_id,kind,platform,due_on) values ('" +
  workspace + "','" + campaign + "','" + assignment + "','Short clip','Instagram',current_date) returning id;"));

function submit(suffix) {
  return "insert into public.deliverable_history (agency_id,campaign_id,deliverable_id,stage,expected_version,url) values ('" +
    workspace + "','" + campaign + "','" + deliverable + "','submitted',1,'https://example.test/" + suffix + "');";
}

const submissionName = "isha-delivery-" + randomUUID();
await Promise.all([
  sql(actor(owner, submit("winning"), true), submissionName),
  (async () => {
    await waitForPause(submissionName);
    await assert.rejects(sql(actor(owner, submit("duplicate"))), /Deliverable changed/);
  })(),
]);
assert.equal(await sql("select count(*) from public.deliverable_history where deliverable_id = '" + deliverable + "'"), "1");

await sql(actor(owner, "select public.update_workspace_membership('" + workspace + "','" + manager + "','manager',true);"));
const revocationName = "isha-revocation-" + randomUUID();
await Promise.all([
  sql(actor(owner, "select public.update_workspace_membership('" + workspace + "','" + manager + "',null,false);", true), revocationName),
  (async () => {
    await waitForPause(revocationName);
    await assert.rejects(sql(actor(manager, "insert into public.campaign_budgets (agency_id,campaign_id,amount,currency) values ('" +
      workspace + "','" + campaign + "',32,'USD');")), /Operation not permitted|row-level security/);
  })(),
]);
assert.equal(await sql("select count(*) from public.campaign_budgets where campaign_id = '" + campaign + "'"), "0");
console.log("Phase 1B concurrent duplicate submission and finance write after revocation passed.");

function cancel(id, version) {
  return "insert into public.deliverable_history (agency_id,campaign_id,deliverable_id,stage,expected_version) values ('" +
    workspace + "','" + campaign + "','" + id + "','cancelled'," + version + ");";
}
const createDeliverable = "insert into public.deliverables (agency_id,campaign_id,assignment_id,kind,platform,due_on) values ('" +
  workspace + "','" + campaign + "','" + assignment + "','Extra clip','Instagram',current_date) returning id;";
const advance = (stage) => "update public.campaigns set status = '" + stage + "' where id = '" + campaign + "';";
await sql(actor(owner, cancel(deliverable, 2)));
await sql(actor(owner, ["planning", "sourcing", "recruitment", "production", "review", "publishing", "reporting"].map(advance).join(" ")));

const insertName = "isha-open-work-" + randomUUID();
const [extra] = await Promise.all([
  sql(actor(owner, createDeliverable, true), insertName),
  (async () => {
    await waitForPause(insertName);
    await assert.rejects(sql(actor(owner, advance("archived"))), /Publish or cancel all open deliverables/);
  })(),
]);
await sql(actor(owner, cancel(extra, 1)));

const completeName = "isha-complete-" + randomUUID();
await Promise.all([
  sql(actor(owner, advance("completed"), true), completeName),
  (async () => {
    await waitForPause(completeName);
    await assert.rejects(sql(actor(owner, createDeliverable)), /New deliverables cannot be added to a completed campaign/);
  })(),
]);
assert.equal(await sql("select status from public.campaigns where id = '" + campaign + "'"), "completed");
assert.equal(await sql("select count(*) from public.deliverables where campaign_id = '" + campaign + "' and status not in ('published','cancelled')"), "0");
console.log("Concurrent deliverable creation respected campaign archival and completion guards.");
