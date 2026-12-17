import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { promisify } from "node:util";

const exec = promisify(execFile);
const { PGHOST, PGDATABASE, PGSERVICE, PGHOSTADDR, PGUSER, ISHA_TEST_PSQL } = process.env;
if (PGHOST !== "127.0.0.1" || PGDATABASE !== "isha_phase0_test" || PGSERVICE || PGHOSTADDR) {
  throw new Error("Use a disposable isha_phase0_test database on loopback.");
}

const psql = ISHA_TEST_PSQL ?? "psql";
const workerPassword = randomBytes(32).toString("base64url");

async function sql(statement, options = {}) {
  const { stdout } = await exec(psql, [
    "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", PGHOST, "-d", PGDATABASE,
    ...(options.worker ? ["-U", "isha_agent_worker"] : PGUSER ? ["-U", PGUSER] : []),
    "-c", statement,
  ], {
    timeout: 15_000,
    env: {
      ...process.env,
      ...(options.worker ? { PGPASSWORD: workerPassword } : {}),
      PGAPPNAME: options.applicationName ?? (options.worker ? "isha-agent-worker-verify" : "isha-agent-admin-verify"),
      PGCONNECT_TIMEOUT: "3",
    },
  });
  return stdout.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? "";
}

function actor(user, statement, pause = false) {
  return "begin; set local role authenticated; select set_config('request.jwt.claims', '" +
    JSON.stringify({ sub: user, role: "authenticated" }) + "', true); " + statement + ";" +
    (pause ? " do $$ begin perform pg_sleep(1); end $$;" : "") + " commit;";
}

async function waitForSleep(applicationName) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (await sql("select exists (select 1 from pg_stat_activity where application_name = '" +
      applicationName + "' and wait_event = 'PgSleep')") === "t") return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The agent run creation transaction did not reach its lock hold.");
}

async function claim() {
  const output = await sql(
    "select row_to_json(claim)::text from public.claim_agent_run(30) as claim",
    { worker: true },
  );
  return output ? JSON.parse(output) : null;
}

const ownerA = randomUUID();
const ownerB = randomUUID();
const manager = randomUUID();
const viewer = randomUUID();
await sql(
  "insert into auth.users (id,email) values ('" + ownerA + "','" + ownerA + "@example.test')," +
  "('" + ownerB + "','" + ownerB + "@example.test'),('" + manager + "','" + manager + "@example.test')," +
  "('" + viewer + "','" + viewer + "@example.test')",
);
const parsedAgencyA = await sql(actor(ownerA, "select public.create_workspace('Agent execution A','" + randomUUID() + "')"));
const clientA = await sql(actor(ownerA, "insert into public.clients (agency_id,name) values ('" +
  parsedAgencyA + "','Agent fixture brand') returning id"));
const campaignA = await sql(actor(ownerA, "insert into public.campaigns " +
  "(agency_id,client_id,name) values ('" + parsedAgencyA + "','" + clientA +
  "','Agent fixture campaign') returning id"));
await sql(actor(ownerA, "update public.campaigns set status = 'planning' where id = '" + campaignA + "'"));
const agencyB = await sql(actor(ownerB, "select public.create_workspace('Agent execution B','" + randomUUID() + "')"));
const clientB = await sql(actor(ownerB, "insert into public.clients (agency_id,name) values ('" +
  agencyB + "','Other tenant brand') returning id"));
const campaignB = await sql(actor(ownerB, "insert into public.campaigns " +
  "(agency_id,client_id,name) values ('" + agencyB + "','" + clientB +
  "','Other tenant campaign') returning id"));
await sql(actor(ownerB, "update public.campaigns set status = 'planning' where id = '" + campaignB + "'"));
await assert.rejects(sql(actor(ownerA, "select public.create_agent_run('" +
  parsedAgencyA + "','" + campaignB + "','" + randomUUID() + "','Cross-tenant campaign')")),
  /Campaign is not available for Campaign Pulse/);
await sql(actor(ownerA, "select public.update_workspace_membership('" +
  parsedAgencyA + "','" + manager + "','manager',false)"));
await sql(actor(ownerA, "select public.update_workspace_membership('" +
  parsedAgencyA + "','" + viewer + "','viewer',false)"));

const creator = await sql(actor(ownerA, "select public.create_creator_profile('" +
  parsedAgencyA + "','Pulse creator','Instagram','pulse-creator','{}')"));
const assignment = await sql(actor(ownerA, "insert into public.campaign_creators " +
  "(agency_id,campaign_id,creator_id) values ('" + parsedAgencyA + "','" + campaignA + "','" + creator + "') returning id"));
const deliverable = await sql(actor(ownerA, "insert into public.deliverables " +
  "(agency_id,campaign_id,assignment_id,kind,platform,due_on) values ('" + parsedAgencyA + "','" + campaignA +
  "','" + assignment + "','Short video','Instagram',current_date) returning id"));
await sql(actor(ownerA, "insert into public.campaign_budgets (agency_id,campaign_id,amount,currency) " +
  "values ('" + parsedAgencyA + "','" + campaignA + "',987654,'USD')"));

const idempotency = randomUUID();
const revokedRun = await sql(actor(manager, "select public.create_agent_run('" +
  parsedAgencyA + "','" + campaignA + "','" + idempotency + "','What is overdue?')"));
const duplicateKey = randomUUID();
const duplicateRequest = "select public.create_agent_run('" + parsedAgencyA + "','" + campaignA +
  "','" + duplicateKey + "','Concurrent duplicate submission')";
const duplicateApplication = "isha-agent-create-" + randomUUID();
const firstDuplicate = sql(actor(ownerA, duplicateRequest, true), { applicationName: duplicateApplication });
await waitForSleep(duplicateApplication);
const secondDuplicate = sql(actor(ownerA, duplicateRequest));
const [firstDuplicateId, secondDuplicateId] = await Promise.all([firstDuplicate, secondDuplicate]);
assert.equal(firstDuplicateId, secondDuplicateId, "concurrent duplicate submissions must return one run");
const raceRun = firstDuplicateId;
await sql(actor(ownerA, "select public.update_workspace_membership('" +
  parsedAgencyA + "','" + manager + "',null,false)"));

await sql("alter role isha_agent_worker password '" + workerPassword + "'");
try {
  await assert.rejects(sql("select count(*) from public.campaigns", { worker: true }), /permission denied/);
  await assert.rejects(sql("select count(*) from public.agent_runs", { worker: true }), /permission denied/);
  await assert.rejects(sql("select public.create_workspace('Unauthorized','" + randomUUID() + "')", { worker: true }),
    /permission denied/);
  await assert.rejects(sql("set role service_role", { worker: true }), /permission denied|role .* does not exist/);

  const revokedClaim = await claim();
  assert.equal(revokedClaim.run_id, revokedRun);
  await assert.rejects(sql("select public.read_agent_run('" + revokedRun + "','" + revokedClaim.lease_token + "')",
    { worker: true }), /Initiating membership is no longer active/);
  await sql("select public.fail_agent_run('" + revokedRun + "','" + revokedClaim.lease_token +
    "','membership_revoked',false)", { worker: true });
  assert.equal(await sql("select status::text || ':' || failure_code::text from public.agent_runs where id = '" +
    revokedRun + "'"), "failed:membership_revoked");

  const claims = await Promise.all([claim(), claim()]);
  const acquired = claims.filter(Boolean);
  assert.equal(acquired.length, 1, "one queued run must be claimed by only one concurrent worker");
  assert.equal(acquired[0].run_id, raceRun);

  const firstClaim = acquired[0];
  const firstContext = JSON.parse(await sql("select public.read_agent_run('" + raceRun + "','" +
    firstClaim.lease_token + "')::text", { worker: true }));
  assert.equal(firstContext.agency_id, parsedAgencyA);
  assert.equal(firstContext.campaign_id, campaignA);
  assert.equal(firstContext.timezone, "UTC");
  assert.ok(firstContext.as_of);
  assert.equal(firstContext.deliverables[0].id, deliverable);
  assert.doesNotMatch(JSON.stringify(firstContext), /987654|budget|amount/i);

  await sql("update public.agent_runs set lease_expires_at = clock_timestamp() - interval '1 second' " +
    "where id = '" + raceRun + "'");
  await assert.rejects(sql("select public.read_agent_run('" + raceRun + "','" + firstClaim.lease_token + "')",
    { worker: true }), /Agent run lease is invalid or expired/);

  const recoveredClaim = await claim();
  assert.equal(recoveredClaim.run_id, raceRun);
  assert.equal(recoveredClaim.attempt_count, 2);
  assert.notEqual(recoveredClaim.lease_token, firstClaim.lease_token);
  const invalidResult = JSON.stringify({
    summary: "Overdue work needs attention.",
    finding_keys: ["overdue"],
    facts: { due_ids: [deliverable], reasoning: "must not be persisted" },
  });
  await assert.rejects(sql("select public.complete_agent_run('" + raceRun + "','" +
    recoveredClaim.lease_token + "','" + invalidResult + "'::jsonb,'test-provider','test-model','phase2a-v1')",
    { worker: true }), /Agent result does not match the permitted output schema/);

  const validResult = JSON.stringify({
    summary: "The overdue work is listed below.",
    finding_keys: ["overdue"],
    facts: { overdue_ids: [deliverable], timezone: "UTC" },
  });
  await assert.rejects(sql("select public.complete_agent_run('" + raceRun + "','" +
    firstClaim.lease_token + "','" + validResult + "'::jsonb,'test-provider','test-model','phase2a-v1')",
    { worker: true }), /Agent run lease is invalid or expired/);
  await sql("select public.complete_agent_run('" + raceRun + "','" +
    recoveredClaim.lease_token + "','" + validResult + "'::jsonb,'test-provider','test-model','phase2a-v1')",
    { worker: true });
  assert.equal(await sql("select status::text from public.agent_runs where id = '" + raceRun + "'"), "completed");
  assert.equal(await sql("select count(*) from public.agent_run_events where run_id = '" + raceRun +
    "' and event_type = 'run_recovered'"), "1");

  await assert.rejects(sql("update public.agent_runs set status = 'queued' where id = '" + raceRun + "'"),
    /Invalid agent run state transition/);
  console.log("Agent worker login isolation, membership recheck, concurrent claims, lease recovery, fencing, and completion passed.");
} finally {
  await sql("alter role isha_agent_worker password null");
  if (await sql("select rolpassword is null from pg_authid where rolname = 'isha_agent_worker'") !== "t") {
    throw new Error("The disposable worker password was not cleared.");
  }
}
