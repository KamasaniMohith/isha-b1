import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { loadWorkerConfig } from "../src/config.ts";
import { PermanentWorkflowError } from "../src/campaign-pulse.ts";
import {
  AgentRunDatabase,
  DatabaseCallError,
  isRetryableDatabaseError,
} from "../src/database.ts";
import { processClaim } from "../src/processor.ts";

const databaseName = process.env.PGDATABASE;
const host = process.env.PGHOST;
if (host !== "127.0.0.1" || databaseName !== "isha_phase0_test"
  || process.env.PGSERVICE || process.env.PGHOSTADDR) {
  throw new Error("Integration test requires PGHOST=127.0.0.1 and PGDATABASE=isha_phase0_test, without service overrides");
}

const admin = new Pool({
  host,
  port: Number(process.env.PGPORT ?? "5432"),
  database: databaseName,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  ssl: false,
  max: 2,
  connectionTimeoutMillis: 5_000,
});
const id = randomUUID();
const email = `worker-${id}@phase2a.example.test`;
const workerPassword = randomBytes(32).toString("base64url");
let agencyId;
let actorId;
let campaignId;
let workerConfig;
let workerOne;
let workerTwo;
let workerPasswordAssigned = false;

const logger = { info() {}, warn() {}, error() {} };
const processorOptions = { processingTimeoutMs: 30_000, maxAttempts: 3, leaseSeconds: 60 };

async function setWorkerPassword(password) {
  if (password === null) {
    await admin.query("alter role isha_agent_worker password null");
    return;
  }
  const { rows } = await admin.query(
    "select format('alter role isha_agent_worker password %L', $1::text) as statement",
    [password],
  );
  await admin.query(rows[0].statement);
}

async function createRun(requestText) {
  const client = await admin.connect();
  try {
    await client.query("begin");
    await client.query(
      "select set_config('request.jwt.claims', $1, true)",
      [JSON.stringify({ sub: actorId, role: "authenticated" })],
    );
    await client.query("set local role authenticated");
    const { rows } = await client.query(
      "select public.create_agent_run($1::uuid, $2::uuid, $3::uuid, $4::text) as run_id",
      [agencyId, campaignId, randomUUID(), requestText],
    );
    await client.query("commit");
    return rows[0].run_id;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

async function readRun(runId) {
  const { rows } = await admin.query(
    "select status::text, attempt_count, failure_code::text, result_json, provider_id, model_id, prompt_version from public.agent_runs where id = $1::uuid",
    [runId],
  );
  assert.equal(rows.length, 1);
  return rows[0];
}

async function createFixtures() {
  const client = await admin.connect();
  try {
    await client.query("begin");
    await client.query("insert into auth.users (id, email) values ($1::uuid, $2::text)", [id, email]);
    await client.query(
      "select set_config('request.jwt.claims', $1, true)",
      [JSON.stringify({ sub: id, role: "authenticated" })],
    );
    await client.query("set local role authenticated");
    const workspace = await client.query(
      "select public.create_workspace($1::text, $2::uuid) as agency_id",
      [`Worker integration ${id.slice(0, 8)}`, randomUUID()],
    );
    agencyId = workspace.rows[0].agency_id;
    actorId = id;
    const clientRow = await client.query(
      "insert into public.clients (agency_id, name) values ($1::uuid, $2::text) returning id",
      [agencyId, "Local Worker Integration"],
    );
    const campaign = await client.query(
      "insert into public.campaigns (agency_id, client_id, name) values ($1::uuid, $2::uuid, $3::text) returning id",
      [agencyId, clientRow.rows[0].id, "Local Campaign Pulse"],
    );
    campaignId = campaign.rows[0].id;
    await client.query("update public.campaigns set status = 'planning' where id = $1::uuid", [campaignId]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

async function assertDirectTableAccessDenied() {
  const probe = new Pool({
    connectionString: workerConfig.connectionString,
    ssl: workerConfig.ssl,
    max: 1,
    connectionTimeoutMillis: workerConfig.connectionTimeoutMs,
  });
  try {
    const tableGrants = await probe.query(`
      select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
        and (
          has_table_privilege(current_user, c.oid, 'SELECT')
          or has_table_privilege(current_user, c.oid, 'INSERT')
          or has_table_privilege(current_user, c.oid, 'UPDATE')
          or has_table_privilege(current_user, c.oid, 'DELETE')
        )
    `);
    assert.deepEqual(tableGrants.rows, [], "worker must have no direct privileges on public tables");
    const sequenceGrants = await probe.query(`
      select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind = 'S'
        and (
          has_sequence_privilege(current_user, c.oid, 'USAGE')
          or has_sequence_privilege(current_user, c.oid, 'SELECT')
          or has_sequence_privilege(current_user, c.oid, 'UPDATE')
        )
    `);
    assert.deepEqual(sequenceGrants.rows, [], "worker must have no direct privileges on public sequences");
    const { rows } = await probe.query(
      "select has_table_privilege(current_user, 'public.campaigns', 'SELECT') as can_select, has_table_privilege(current_user, 'public.campaigns', 'UPDATE') as can_update",
    );
    assert.deepEqual(rows[0], { can_select: false, can_update: false });
    await assert.rejects(probe.query("select id from public.campaigns limit 1"), { code: "42501" });
    await assert.rejects(
      probe.query("update public.campaigns set name = name where false"),
      { code: "42501" },
    );
  } finally {
    await probe.end();
  }
}

async function main() {
  const identity = await admin.query(
    "select current_database() as database_name, r.rolsuper, w.rolpassword is null as worker_has_no_password from pg_roles r cross join pg_authid w where r.rolname = current_user and w.rolname = 'isha_agent_worker'",
  );
  assert.equal(identity.rows[0]?.database_name, "isha_phase0_test");
  assert.equal(identity.rows[0]?.rolsuper, true, "local fixture setup must use a disposable database administrator");
  assert.equal(identity.rows[0]?.worker_has_no_password, true, "integration test will not overwrite a pre-existing worker password");

  await setWorkerPassword(workerPassword);
  workerPasswordAssigned = true;
  const workerUrl = new URL("postgresql://isha_agent_worker@127.0.0.1:5432/isha_phase0_test");
  workerUrl.port = String(process.env.PGPORT ?? "5432");
  workerUrl.password = workerPassword;
  workerConfig = loadWorkerConfig({
    WORKER_DATABASE_URL: workerUrl.toString(),
    NODE_ENV: "development",
    WORKER_PROCESSING_TIMEOUT_MS: "30000",
    WORKER_MAX_ATTEMPTS: "3",
  });
  workerOne = new AgentRunDatabase(workerConfig);
  workerTwo = new AgentRunDatabase(workerConfig);

  await createFixtures();
  await workerOne.verifyIdentity();
  await assertDirectTableAccessDenied();

  const firstRun = await createRun("What is overdue?");
  const secondRun = await createRun("What needs attention?");
  const [firstClaim, secondClaim] = await Promise.all([
    workerOne.claim(60),
    workerTwo.claim(60),
  ]);
  assert.ok(firstClaim && secondClaim);
  assert.notEqual(firstClaim.runId, secondClaim.runId, "concurrent worker claims must not duplicate a run");
  assert.deepEqual(new Set([firstClaim.runId, secondClaim.runId]), new Set([firstRun, secondRun]));

  const successClaim = firstClaim.runId === firstRun ? firstClaim : secondClaim;
  const permanentClaim = firstClaim.runId === secondRun ? firstClaim : secondClaim;
  const successWorker = successClaim === firstClaim ? workerOne : workerTwo;
  const permanentWorker = permanentClaim === firstClaim ? workerOne : workerTwo;

  assert.equal(await processClaim(successWorker, successClaim, processorOptions, logger), "completed");
  const completed = await readRun(successClaim.runId);
  assert.equal(completed.status, "completed");
  assert.equal(completed.result_json.facts.calculation, "deterministic");
  assert.equal(completed.result_json.facts.explanation_status, "not_generated");
  assert.equal(completed.provider_id, "deterministic");
  assert.equal(completed.model_id, "none");

  assert.equal(await processClaim(
    permanentWorker,
    permanentClaim,
    processorOptions,
    logger,
    () => { throw new PermanentWorkflowError("Unsupported workflow"); },
  ), "failed");
  assert.equal((await readRun(permanentClaim.runId)).status, "failed");

  const retryRun = await createRun("Retry integration");
  const retryClaim = await workerOne.claim(60);
  assert.equal(retryClaim?.runId, retryRun);
  const retryingStore = {
    claim: workerOne.claim.bind(workerOne),
    read: async () => { throw Object.assign(new Error("connection interrupted"), { code: "ECONNRESET" }); },
    complete: workerOne.complete.bind(workerOne),
    fail: workerOne.fail.bind(workerOne),
  };
  assert.equal(await processClaim(retryingStore, retryClaim, {
    ...processorOptions,
    maxAttempts: 2,
  }, logger), "retry_scheduled");
  assert.equal((await readRun(retryRun)).status, "queued");
  await new Promise((resolve) => setTimeout(resolve, 5_100));
  const secondAttempt = await workerTwo.claim(60);
  assert.equal(secondAttempt?.runId, retryRun);
  assert.equal(secondAttempt.attemptCount, 2);
  assert.equal(await processClaim(retryingStore, secondAttempt, {
    ...processorOptions,
    maxAttempts: 2,
  }, logger), "failed");
  assert.equal((await readRun(retryRun)).failure_code, "worker_error");

  const recoverRun = await createRun("Lease recovery integration");
  const expiredClaim = await workerOne.claim(60);
  assert.equal(expiredClaim?.runId, recoverRun);
  await admin.query(
    "update public.agent_runs set lease_expires_at = clock_timestamp() - interval '1 second' where id = $1::uuid",
    [recoverRun],
  );
  assert.equal(await processClaim(workerOne, expiredClaim, processorOptions, logger), "stale");
  const recoveredClaim = await workerTwo.claim(60);
  assert.equal(recoveredClaim?.runId, recoverRun);
  assert.equal(recoveredClaim.attemptCount, 2);
  assert.notEqual(recoveredClaim.leaseToken, expiredClaim.leaseToken);
  await assert.rejects(
    workerOne.complete(recoverRun, expiredClaim.leaseToken, {}),
    (error) => error instanceof DatabaseCallError && error.sqlState === "40001",
  );
  await workerTwo.fail(recoverRun, recoveredClaim.leaseToken, "worker_error", false);

  const empty = await workerOne.claim(60);
  assert.equal(empty, null, "empty queue returns no claimed run");

  const recoveringUrl = new URL(workerConfig.connectionString);
  recoveringUrl.searchParams.set("application_name", "isha-worker-recovery-test");
  const recoveringWorker = new AgentRunDatabase({
    ...workerConfig,
    connectionString: recoveringUrl.toString(),
  });
  await recoveringWorker.verifyIdentity();
  await recoveringWorker.claim(60);
  const backend = await admin.query(
    "select pid from pg_stat_activity where datname = current_database() and usename = 'isha_agent_worker' and application_name = 'isha-worker-recovery-test'",
  );
  assert.equal(backend.rows.length, 1, "restricted worker connection should be visible for interruption testing");
  const interruptedPid = backend.rows[0].pid;
  await admin.query("select pg_terminate_backend($1::integer)", [interruptedPid]);

  let reconnected = false;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      assert.equal(await recoveringWorker.claim(60), null);
      reconnected = true;
      break;
    } catch (error) {
      assert.ok(isRetryableDatabaseError(error), "interrupted worker database connections must be classified as retryable");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  assert.ok(reconnected, "worker database pool should reconnect after a terminated local connection");
  const recoveredBackend = await admin.query(
    "select pid from pg_stat_activity where datname = current_database() and usename = 'isha_agent_worker' and application_name = 'isha-worker-recovery-test'",
  );
  assert.equal(recoveredBackend.rows.length, 1);
  assert.notEqual(recoveredBackend.rows[0].pid, interruptedPid, "worker should establish a new restricted database session");
  await recoveringWorker.close();
}

let failure;
try {
  await main();
} catch (error) {
  failure = error;
} finally {
  if (workerOne) await workerOne.close().catch((error) => { failure ??= error; });
  if (workerTwo) await workerTwo.close().catch((error) => { failure ??= error; });
  if (workerPasswordAssigned) await setWorkerPassword(null).catch((error) => { failure ??= error; });
  await admin.end().catch((error) => { failure ??= error; });
}

if (failure) throw failure;
console.log("Worker integration passed: restricted identity, RPC-only access, concurrent claims, deterministic completion, failures, bounded retries, lease recovery, fencing, empty queue, and database connection recovery. Test records remain in the disposable database.");
