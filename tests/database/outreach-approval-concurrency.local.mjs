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

async function sql(statement, applicationName = "isha-outreach-approval-verify") {
  const { stdout } = await exec(ISHA_TEST_PSQL ?? "psql", [
    "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", PGHOST, "-d", PGDATABASE, "-c", statement,
  ], {
    timeout: 15_000,
    env: { ...process.env, PGAPPNAME: applicationName, PGCONNECT_TIMEOUT: "3" },
  });
  return stdout.trim().split(/\r?\n/).filter(Boolean).at(-1);
}

async function waitForPause(applicationName) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await sql("select exists (select 1 from pg_stat_activity where application_name = '" + applicationName +
      "' and wait_event = 'PgSleep')") === "t") return;
    await delay(100);
  }
  throw new Error("The approval transaction did not reach the expected lock.");
}

function actor(user, statement, pause = false) {
  return "begin; set local role authenticated; select set_config('request.jwt.claims', '" +
    JSON.stringify({ sub: user, role: "authenticated" }) + "', true); " + statement +
    (pause ? " do $$ begin perform pg_sleep(3); end $$;" : "") + " commit;";
}

const owner = randomUUID();
await sql("insert into auth.users (id,email) values ('" + owner + "','" + owner + "@example.test')");
const agency = await sql(actor(owner, "select public.create_workspace('Concurrent outreach fixture','" + randomUUID() + "');"));
const client = await sql(actor(owner, "insert into public.clients (agency_id,name) values ('" + agency + "','Concurrent brand') returning id;"));
const campaign = await sql(actor(owner, "insert into public.campaigns (agency_id,client_id,name) values ('" +
  agency + "','" + client + "','Concurrent campaign') returning id;"));
const creator = await sql(actor(owner, "select public.create_creator_profile('" + agency + "','Concurrent creator','Instagram','concurrent','{}');"));
await sql(actor(owner, "insert into public.campaign_creators (agency_id,campaign_id,creator_id) values ('" +
  agency + "','" + campaign + "','" + creator + "');"));
const message = await sql(actor(owner, "select public.create_outreach_draft('" + agency + "','" + campaign + "','" +
  creator + "','Concurrent approval','Manual copy');"));
await sql(actor(owner, "select public.request_outreach_approval('" + agency + "','" + message + "',1);"));

const transactionName = "isha-approval-" + randomUUID();
const decision = "select public.decide_outreach_message('" + agency + "','" + message + "',2,'approved',null);";
await Promise.all([
  sql(actor(owner, decision, true), transactionName),
  (async () => {
    await waitForPause(transactionName);
    await assert.rejects(sql(actor(owner, decision)), /Message changed\. Reload before deciding|40001/);
  })(),
]);
assert.equal(await sql("select count(*) from public.outreach_approval_history where agency_id = '" + agency +
  "' and message_id = '" + message + "'"), "1");
assert.equal(await sql("select state from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + message + "'"), "approved");
assert.equal(await sql("select sent_at is null from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + message + "'"), "t");

const raceMessage = await sql(actor(owner, "select public.create_outreach_draft('" + agency + "','" + campaign + "','" +
  creator + "','Approval-send race','Manual copy');"));
await sql(actor(owner, "select public.request_outreach_approval('" + agency + "','" + raceMessage + "',1);"));
const approvalTransactionName = "isha-approval-send-" + randomUUID();
const approveRace = "select public.decide_outreach_message('" + agency + "','" + raceMessage + "',2,'approved',null);";
const prematureSend = "select public.simulate_outreach_send('" + agency + "','" + raceMessage + "',2);";
await Promise.all([
  sql(actor(owner, approveRace, true), approvalTransactionName),
  (async () => {
    await waitForPause(approvalTransactionName);
    await assert.rejects(sql(actor(owner, prematureSend)), /Message changed\. Reload before simulating send|40001/);
  })(),
]);
assert.equal(await sql("select state from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + raceMessage + "'"), "approved");
assert.equal(await sql("select sent_at is null from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + raceMessage + "'"), "t");
assert.equal(await sql("select count(*) from public.outreach_approval_history where agency_id = '" + agency +
  "' and message_id = '" + raceMessage + "'"), "1");

const sendVersion = await sql("select version from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + raceMessage + "'");
const sendTransactionName = "isha-send-" + randomUUID();
const simulatedSend = "select public.simulate_outreach_send('" + agency + "','" + raceMessage + "'," + sendVersion + ");";
await Promise.all([
  sql(actor(owner, simulatedSend, true), sendTransactionName),
  (async () => {
    await waitForPause(sendTransactionName);
    await assert.rejects(sql(actor(owner, simulatedSend)), /Message changed\. Reload before simulating send|40001/);
  })(),
]);
assert.equal(await sql("select state from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + raceMessage + "'"), "simulated_sent");
assert.equal(await sql("select count(*) from public.operational_activity where agency_id = '" + agency +
  "' and entity_id = '" + raceMessage + "' and action = 'simulated_sent'"), "1");

const rejectedMessage = await sql(actor(owner, "select public.create_outreach_draft('" + agency + "','" + campaign + "','" +
  creator + "','Rejected revision race','Original rejected copy');"));
await sql(actor(owner, "select public.request_outreach_approval('" + agency + "','" + rejectedMessage + "',1);"));
await sql(actor(owner, "select public.decide_outreach_message('" + agency + "','" + rejectedMessage +
  "',2,'rejected','Revise before approval');"));
const rejectedVersion = await sql("select version from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + rejectedMessage + "'");
const revisionTransactionName = "isha-revision-" + randomUUID();
const reviseRejected = "select public.edit_outreach_draft('" + agency + "','" + rejectedMessage + "'," +
  rejectedVersion + ",'Revised approved copy','Revised body');";
await Promise.all([
  sql(actor(owner, reviseRejected, true), revisionTransactionName),
  (async () => {
    await waitForPause(revisionTransactionName);
    await assert.rejects(sql(actor(owner, reviseRejected)), /Draft changed\. Reload before editing|40001/);
  })(),
]);
assert.equal(await sql("select state from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + rejectedMessage + "'"), "draft");
assert.equal(await sql("select count(*) from public.outreach_approval_history where agency_id = '" + agency +
  "' and message_id = '" + rejectedMessage + "' and decision = 'rejected'"), "1");
assert.equal(await sql("select payload_snapshot->>'body' from public.outreach_approval_history where agency_id = '" +
  agency + "' and message_id = '" + rejectedMessage + "' and decision = 'rejected'"), "Original rejected copy");
const revisedVersion = await sql("select version from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + rejectedMessage + "'");
await sql(actor(owner, "select public.request_outreach_approval('" + agency + "','" + rejectedMessage +
  "'," + revisedVersion + ");"));
const revisedPendingVersion = await sql("select version from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + rejectedMessage + "'");
const revisedApprovalTransactionName = "isha-revised-approval-" + randomUUID();
const approveRevision = "select public.decide_outreach_message('" + agency + "','" + rejectedMessage + "'," +
  revisedPendingVersion + ",'approved',null);";
const prematureRevisedSend = "select public.simulate_outreach_send('" + agency + "','" + rejectedMessage + "'," +
  revisedPendingVersion + ");";
await Promise.all([
  sql(actor(owner, approveRevision, true), revisedApprovalTransactionName),
  (async () => {
    await waitForPause(revisedApprovalTransactionName);
    await assert.rejects(sql(actor(owner, prematureRevisedSend)), /Message changed\. Reload before simulating send|40001/);
  })(),
]);
assert.equal(await sql("select count(*) from public.outreach_approval_history where agency_id = '" + agency +
  "' and message_id = '" + rejectedMessage + "'"), "2");
assert.equal(await sql("select sent_at is null from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + rejectedMessage + "'"), "t");

const archivePending = await sql(actor(owner, "select public.create_outreach_draft('" + agency + "','" + campaign + "','" +
  creator + "','Archive approval race','Pending');"));
await sql(actor(owner, "select public.request_outreach_approval('" + agency + "','" + archivePending + "',1);"));
const archivePendingVersion = await sql("select version from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + archivePending + "'");
const archiveApproved = await sql(actor(owner, "select public.create_outreach_draft('" + agency + "','" + campaign + "','" +
  creator + "','Archive send race','Approved');"));
await sql(actor(owner, "select public.request_outreach_approval('" + agency + "','" + archiveApproved + "',1);"));
await sql(actor(owner, "select public.decide_outreach_message('" + agency + "','" + archiveApproved +
  "',2,'approved',null);"));
const archiveApprovedVersion = await sql("select version from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + archiveApproved + "'");
const archiveTransactionName = "isha-campaign-archive-" + randomUUID();
const archiveCampaign = "update public.campaigns set status = 'archived' where agency_id = '" + agency +
  "' and id = '" + campaign + "';";
await Promise.all([
  sql(actor(owner, archiveCampaign, true), archiveTransactionName),
  (async () => {
    await waitForPause(archiveTransactionName);
    const approvalAfterArchive = "select public.decide_outreach_message('" + agency + "','" + archivePending +
      "'," + archivePendingVersion + ",'approved',null);";
    const sendAfterArchive = "select public.simulate_outreach_send('" + agency + "','" + archiveApproved +
      "'," + archiveApprovedVersion + ");";
    await Promise.all([
      assert.rejects(sql(actor(owner, approvalAfterArchive)), /no longer available for outreach|23514/),
      assert.rejects(sql(actor(owner, sendAfterArchive)), /no longer available for outreach|23514/),
    ]);
  })(),
]);
assert.equal(await sql("select status from public.campaigns where agency_id = '" + agency +
  "' and id = '" + campaign + "'"), "archived");
assert.equal(await sql("select state from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + archivePending + "'"), "pending_approval");
assert.equal(await sql("select count(*) from public.outreach_approval_history where agency_id = '" + agency +
  "' and message_id = '" + archivePending + "'"), "0");
assert.equal(await sql("select state from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + archiveApproved + "'"), "approved");
assert.equal(await sql("select sent_at is null from public.outreach_messages where agency_id = '" + agency +
  "' and id = '" + archiveApproved + "'"), "t");
console.log("Approval/send races, concurrent rejection revisions, and campaign-archive races preserve lifecycle and version guards.");
