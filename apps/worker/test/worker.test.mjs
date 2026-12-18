import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { loadWorkerConfig } from "../src/config.ts";
import { executeCampaignPulse, PermanentWorkflowError, dispatchWorkflow } from "../src/campaign-pulse.ts";
import { parseCampaignPulseContext } from "../src/context.ts";
import { assertWorkerDatabaseIdentity, DatabaseCallError, WorkerIdentityError } from "../src/database.ts";
import { processClaim, runWorker } from "../src/processor.ts";

const campaignId = "11111111-1111-4111-8111-111111111111";
const runId = "22222222-2222-4222-8222-222222222222";
const overdueId = "33333333-3333-4333-8333-333333333333";
const todayId = "44444444-4444-4444-8444-444444444444";
const sixDaysId = "55555555-5555-4555-8555-555555555555";
const sevenDaysId = "66666666-6666-4666-8666-666666666666";

function context(overrides = {}) {
  return {
    run_id: runId,
    agency_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    actor_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    campaign_id: campaignId,
    request_text: "What should I prioritize?",
    as_of: "2026-03-08T12:00:00.000Z",
    timezone: "America/New_York",
    campaign: {
      name: "Sensitive client name",
      status: "planning",
      ends_on: "2026-03-13",
      creator_target: 2,
      deliverable_target: 4,
    },
    assignment_statuses: ["confirmed", "declined"],
    deliverables: [
      { id: overdueId, kind: "video", platform: "private-platform", due_on: "2026-03-07", status: "pending" },
      { id: todayId, kind: "story", platform: "private-platform", due_on: "2026-03-08", status: "approved" },
      { id: sixDaysId, kind: "post", platform: "private-platform", due_on: "2026-03-14", status: "pending" },
      { id: sevenDaysId, kind: "post", platform: "private-platform", due_on: "2026-03-15", status: "pending" },
      { id: "99999999-9999-4999-8999-999999999998", kind: "post", platform: "private-platform", due_on: "2026-03-16", status: "pending" },
      { id: "77777777-7777-4777-8777-777777777777", kind: "post", platform: "private-platform", due_on: "2026-03-07", status: "published" },
      { id: "88888888-8888-4888-8888-888888888888", kind: "post", platform: "private-platform", due_on: "2026-03-07", status: "cancelled" },
    ],
    ...overrides,
  };
}

function claim(overrides = {}) {
  return {
    runId,
    leaseToken: "99999999-9999-4999-8999-999999999999",
    leaseExpiresAt: new Date("2026-03-08T12:02:00.000Z"),
    attemptCount: 1,
    ...overrides,
  };
}

function memoryStore(rawContext = context()) {
  const calls = [];
  return {
    calls,
    async claim() { calls.push(["claim"]); return null; },
    async read() { calls.push(["read"]); return rawContext; },
    async complete(...args) { calls.push(["complete", ...args]); },
    async fail(...args) { calls.push(["fail", ...args]); },
  };
}

const logger = {
  info() {},
  warn() {},
  error() {},
};

test("configuration requires the restricted login and secure remote transport", () => {
  const local = loadWorkerConfig({
    WORKER_DATABASE_URL: "postgresql://isha_agent_worker@127.0.0.1:54322/postgres?sslmode=disable&options=-csearch_path%3Dpublic",
    NODE_ENV: "development",
  });
  assert.equal(new URL(local.connectionString).username, "isha_agent_worker");
  assert.equal(new URL(local.connectionString).searchParams.has("options"), false);
  assert.equal(local.ssl, false);
  assert.equal(local.maxAttempts, 3);
  assert.equal(local.leaseSeconds, 140);

  assert.throws(() => loadWorkerConfig({
    WORKER_DATABASE_URL: "postgresql://postgres@127.0.0.1:54322/postgres",
    NODE_ENV: "development",
  }), /isha_agent_worker/);
  const remote = loadWorkerConfig({
    WORKER_DATABASE_URL: "postgresql://isha_agent_worker@db.example.test/postgres",
    NODE_ENV: "production",
  });
  assert.deepEqual(remote.ssl, { rejectUnauthorized: true });
});

test("identity mismatch is a distinct startup failure", () => {
  assert.throws(() => assertWorkerDatabaseIdentity("isha_agent_worker", "postgres"), WorkerIdentityError);
  assert.throws(() => assertWorkerDatabaseIdentity("postgres", "postgres"), WorkerIdentityError);
  assert.doesNotThrow(() => assertWorkerDatabaseIdentity("isha_agent_worker", "isha_agent_worker"));
});

test("Campaign Pulse uses existing local-date metrics and returns source IDs without free text", () => {
  const result = executeCampaignPulse(parseCampaignPulseContext(context()));
  assert.deepEqual(result.finding_keys, ["overdue", "upcoming", "attention"]);
  assert.equal(result.facts.local_date, "2026-03-08");
  assert.deepEqual(result.facts.counts, {
    roster: 1,
    confirmed: 1,
    deliverables: 6,
    complete: 1,
    overdue: 1,
    upcoming: 2,
  });
  assert.deepEqual(result.facts.evidence.overdue_deliverable_ids, [overdueId]);
  assert.deepEqual(result.facts.evidence.upcoming_deliverable_ids, [todayId, sixDaysId]);
  assert.equal(result.facts.evidence.upcoming_deliverable_ids.includes(sevenDaysId), false);
  assert.match(result.summary, /2 due in the next 7 calendar dates/);
  assert.equal(result.facts.calculation, "deterministic");
  assert.equal(result.facts.explanation_status, "not_generated");
  assert.doesNotMatch(JSON.stringify(result), /Sensitive client name|private-platform|What should I prioritize/);
});

test("Campaign Pulse rejects inaccessible lifecycle states and unknown workflows", () => {
  assert.throws(
    () => executeCampaignPulse(parseCampaignPulseContext(context({
      campaign: { ...context().campaign, status: "completed" },
    }))),
    PermanentWorkflowError,
  );
  assert.throws(() => dispatchWorkflow("arbitrary-sql", parseCampaignPulseContext(context())), /Unsupported workflow/);
  assert.throws(() => dispatchWorkflow("toString", parseCampaignPulseContext(context())), /Unsupported workflow/);
});

test("context schema rejects unexpected fields and malformed identifiers", () => {
  assert.throws(() => parseCampaignPulseContext({ ...context(), agency_secret: "hidden" }));
  assert.throws(() => parseCampaignPulseContext({ ...context(), campaign_id: "not-a-uuid" }));
});

test("a claimed run is read, calculated and completed exactly once", async () => {
  const store = memoryStore();
  const result = await processClaim(store, claim(), {
    processingTimeoutMs: 1_000,
    maxAttempts: 3,
    leaseSeconds: 140,
  }, logger);
  assert.equal(result, "completed");
  assert.deepEqual(store.calls.map(([name]) => name), ["read", "complete"]);
  assert.equal(store.calls[1][1], runId);
  assert.equal(store.calls[1][2], claim().leaseToken);
  assert.equal(store.calls[1][3].facts.calculation, "deterministic");
});

test("permanent workflow errors fail without retry", async () => {
  const store = memoryStore();
  const result = await processClaim(store, claim(), {
    processingTimeoutMs: 1_000,
    maxAttempts: 3,
    leaseSeconds: 140,
  }, logger, () => { throw new PermanentWorkflowError("Unsupported workflow"); });
  assert.equal(result, "failed");
  assert.deepEqual(store.calls.at(-1), ["fail", runId, claim().leaseToken, "worker_error", false]);
});

test("transient connection errors retry only below the configured attempt limit", async () => {
  const error = Object.assign(new Error("connection interrupted"), { code: "ECONNRESET" });
  const firstStore = memoryStore();
  firstStore.read = async () => { throw error; };
  assert.equal(await processClaim(firstStore, claim({ attemptCount: 1 }), {
    processingTimeoutMs: 1_000,
    maxAttempts: 2,
    leaseSeconds: 140,
  }, logger), "retry_scheduled");
  assert.deepEqual(firstStore.calls.at(-1), ["fail", runId, claim().leaseToken, "worker_error", true]);

  const exhaustedStore = memoryStore();
  exhaustedStore.read = async () => { throw error; };
  assert.equal(await processClaim(exhaustedStore, claim({ attemptCount: 2 }), {
    processingTimeoutMs: 1_000,
    maxAttempts: 2,
    leaseSeconds: 140,
  }, logger), "failed");
  assert.equal(exhaustedStore.calls.at(-1)[4], false);
});

test("processing timeout requests a bounded database retry", async () => {
  const store = memoryStore();
  store.read = () => new Promise(() => {});
  assert.equal(await processClaim(store, claim(), {
    processingTimeoutMs: 10,
    maxAttempts: 3,
    leaseSeconds: 21,
  }, logger), "retry_scheduled");
  assert.deepEqual(store.calls.at(-1), ["fail", runId, claim().leaseToken, "worker_error", true]);
});

test("processing timeout propagates AbortSignal to the actual executor", async () => {
  const store = memoryStore();
  let executorObservedAbort = false;
  const result = await processClaim(store, claim(), {
    processingTimeoutMs: 10,
    maxAttempts: 3,
    leaseSeconds: 21,
  }, logger, async (_context, signal) => {
    if (signal.aborted) {
      executorObservedAbort = true;
      throw signal.reason;
    }
    await new Promise((_, reject) => {
      signal.addEventListener("abort", () => {
        executorObservedAbort = true;
        reject(signal.reason);
      }, { once: true });
    });
  });
  assert.equal(result, "retry_scheduled");
  assert.equal(executorObservedAbort, true);
});

test("shutdown cancellation propagates AbortSignal to the actual executor", async () => {
  const store = memoryStore();
  const shutdown = new AbortController();
  let executorObservedAbort = false;
  let resolveExecutorStarted;
  const executorStarted = new Promise((resolve) => { resolveExecutorStarted = resolve; });
  const processing = processClaim(store, claim(), {
    processingTimeoutMs: 1_000,
    maxAttempts: 3,
    leaseSeconds: 140,
    shutdownSignal: shutdown.signal,
  }, logger, async (_context, signal) => {
    resolveExecutorStarted();
    if (signal.aborted) {
      executorObservedAbort = true;
      throw signal.reason;
    }
    await new Promise((_, reject) => {
      signal.addEventListener("abort", () => {
        executorObservedAbort = true;
        reject(signal.reason);
      }, { once: true });
    });
  });
  await executorStarted;
  shutdown.abort();
  assert.equal(await processing, "failed");
  assert.equal(executorObservedAbort, true);
});

test("stale fencing tokens do not complete or fail a run", async () => {
  const store = memoryStore();
  const stale = new DatabaseCallError(Object.assign(new Error("lease expired"), { code: "40001" }));
  store.read = async () => { throw stale; };
  assert.equal(await processClaim(store, claim(), {
    processingTimeoutMs: 1_000,
    maxAttempts: 3,
    leaseSeconds: 140,
  }, logger), "stale");
  assert.deepEqual(store.calls.map(([name]) => name), []);
});

test("polling recovers after a transient database interruption and stops on shutdown", async () => {
  const controller = new AbortController();
  let claims = 0;
  const store = {
    async claim() {
      claims += 1;
      if (claims === 1) throw Object.assign(new Error("connection interrupted"), { code: "ECONNRESET" });
      controller.abort();
      return null;
    },
    async read() { assert.fail("empty queue should not be read"); },
    async complete() { assert.fail("empty queue should not be completed"); },
    async fail() { assert.fail("empty queue should not be failed"); },
  };
  await runWorker(store, {
    pollIntervalMs: 1,
    processingTimeoutMs: 1_000,
    maxAttempts: 3,
    leaseSeconds: 140,
  }, logger, controller.signal);
  assert.equal(claims, 2);
});

test("non-retryable RPC errors stop polling instead of looping", async () => {
  const store = {
    async claim() { throw Object.assign(new Error("permission denied"), { code: "42501" }); },
    async read() { assert.fail("claim failure should prevent reads"); },
    async complete() { assert.fail("claim failure should prevent completion"); },
    async fail() { assert.fail("claim failure should prevent failure persistence"); },
  };
  await assert.rejects(runWorker(store, {
    pollIntervalMs: 1,
    processingTimeoutMs: 1_000,
    maxAttempts: 3,
    leaseSeconds: 21,
  }, logger, new AbortController().signal), { code: "42501" });
});

test("empty queue waits until graceful shutdown", async () => {
  const controller = new AbortController();
  let claims = 0;
  const store = {
    async claim() { claims += 1; return null; },
    async read() { assert.fail("empty queue should not be read"); },
    async complete() { assert.fail("empty queue should not be completed"); },
    async fail() { assert.fail("empty queue should not be failed"); },
  };
  const finished = once(controller.signal, "abort");
  const running = runWorker(store, {
    pollIntervalMs: 10_000,
    processingTimeoutMs: 1_000,
    maxAttempts: 3,
    leaseSeconds: 140,
  }, logger, controller.signal);
  await new Promise((resolve) => setTimeout(resolve, 10));
  controller.abort();
  await finished;
  await running;
  assert.equal(claims, 1);
});
