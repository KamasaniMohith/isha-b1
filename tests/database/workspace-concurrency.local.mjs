import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const runFile = promisify(execFile);
const host = process.env.PGHOST;
const database = process.env.PGDATABASE;
if (host !== "127.0.0.1" || database !== "isha_phase0_test" || process.env.PGSERVICE || process.env.PGHOSTADDR) {
  throw new Error("Use a disposable isha_phase0_test database on loopback.");
}

async function sql(statement, applicationName = "isha-phase0-verify") {
  const { stdout } = await runFile(process.env.ISHA_TEST_PSQL ?? "psql", [
    "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", host, "-d", database, "-c", statement,
  ], {
    timeout: 12_000,
    env: { ...process.env, PGAPPNAME: applicationName, PGCONNECT_TIMEOUT: "3" },
  });
  return stdout.trim().split(/\r?\n/).filter(Boolean).at(-1);
}

async function waitForSleep(applicationName) {
  for (let retry = 0; retry < 24; retry++) {
    const state = await sql(`
      select exists (select 1 from pg_stat_activity
        where application_name = '${applicationName}' and wait_event = 'PgSleep');
    `);
    if (state === "t") return;
    await delay(100);
  }
  throw new Error("Timed out waiting for the first transaction to hold its lock.");
}

function requestAs(user, operation, pause = false) {
  return `
    begin;
    set local role authenticated;
    do $$ begin
      perform set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true);
    end $$;
    ${operation};
    ${pause ? "do $$ begin perform pg_sleep(3); end $$;" : ""}
    commit;
  `;
}

const owner = randomUUID();
const admin = randomUUID();
const viewer = randomUUID();
const request = randomUUID();
await sql(`
  insert into auth.users (id, email)
  values ('${owner}', '${owner}@example.test'), ('${admin}', '${admin}@example.test'), ('${viewer}', '${viewer}@example.test');
`);

const create = `select public.create_workspace('Concurrent fixture', '${request}')`;
const createConnection = `isha-create-${request}`;
const original = sql(requestAs(owner, create, true), createConnection);
const [agency, duplicateAgency] = await Promise.all([
  original,
  (async () => {
    await waitForSleep(createConnection);
    return sql(requestAs(owner, create));
  })(),
]);
assert.match(agency ?? "", /^[a-f0-9-]{36}$/);
assert.equal(agency, duplicateAgency, "both calls return the same agency");
assert.equal(await sql(`
  select (select count(*) from public.memberships where agency_id = '${agency}' and role = 'owner' and finance_access)
    || ':' || (select count(*) from public.audit_events where agency_id = '${agency}' and action = 'workspace.created');
`), "1:1");

await sql(requestAs(owner, `select public.update_workspace_membership('${agency}', '${admin}', 'admin', false)`));
const revokeConnection = `isha-revoke-${request}`;
const revoke = sql(requestAs(owner, `
  select public.update_workspace_membership('${agency}', '${admin}', null, false)
`, true), revokeConnection);
await Promise.all([
  revoke,
  (async () => {
    await waitForSleep(revokeConnection);
    await assert.rejects(sql(requestAs(admin, `
      select public.update_workspace_membership('${agency}', '${viewer}', 'viewer', false)
    `)), /Membership change is not allowed/);
  })(),
]);
assert.equal(await sql(`select count(*) from public.memberships where agency_id = '${agency}' and user_id = '${viewer}';`), "0");
console.log("Concurrent workspace creation and authorization after concurrent revocation passed.");
