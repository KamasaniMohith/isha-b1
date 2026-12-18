import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { executeCampaignPulse } from "../src/campaign-pulse.ts";
import { parseCampaignPulseContext } from "../src/context.ts";
import { buildAiPulseContext } from "../src/ai/context-builder.ts";
import { renderDeterministicFallback } from "../src/ai/fallback-renderer.ts";
import {
  createBlockedBenchmarkReport,
  getBenchmarkPreflight,
  runProviderBenchmark,
} from "../src/ai/benchmark.ts";
import {
  createGeminiBenchmarkProvider,
  createGroqBenchmarkProvider,
  createOllamaBenchmarkProvider,
} from "../src/ai/benchmark-providers.ts";
import { buildPulsePrompt, canonicalJson } from "../src/ai/prompt.ts";
import { stage2FixtureDatasetSchema } from "../src/ai/evaluation.ts";

const fixtureDatasetText = readFileSync(
  new URL("./fixtures/campaign-pulse-golden.json", import.meta.url),
  "utf8",
);
const dataset = stage2FixtureDatasetSchema.parse(JSON.parse(fixtureDatasetText));
const validatorText = readFileSync(new URL("../src/ai/validator.ts", import.meta.url), "utf8");
const promptText = readFileSync(new URL("../src/ai/prompt.ts", import.meta.url), "utf8");
const benchmarkEnvironment = {
  BENCHMARK_ZERO_COST: "true",
  BENCHMARK_GEMINI_MODEL: "benchmark-test-double",
  BENCHMARK_GEMINI_QUOTA_CONFIRMED_MODEL: "benchmark-test-double",
  BENCHMARK_GEMINI_QUOTA_EVIDENCE_REF: "test-only",
  BENCHMARK_GEMINI_BILLING_DISABLED: "true",
  GEMINI_API_KEY: "test-only",
};

class MemoryStateStore {
  value = null;
  loadedRunKeys = [];

  async load(runKey) {
    this.loadedRunKeys.push(runKey);
    if (this.value?.runKey !== runKey) return null;
    return structuredClone(this.value);
  }

  async save(checkpoint) {
    this.value = structuredClone(checkpoint);
  }
}

function makeCandidateMap(fixtures) {
  const candidates = new Map();
  for (const fixture of fixtures) {
    const context = parseCampaignPulseContext(fixture.context);
    const pulse = executeCampaignPulse(context);
    const built = buildAiPulseContext(context, pulse);
    const candidate = renderDeterministicFallback(pulse, built);
    candidates.set(canonicalJson(built.input), JSON.stringify(candidate));
  }
  return candidates;
}

function mockProvider(fixtures, overrides = {}) {
  const candidates = makeCandidateMap(fixtures);
  const provider = {
    providerId: "gemini",
    modelId: "benchmark-test-double",
    calls: 0,
    async call(request) {
      provider.calls += 1;
      if (overrides.call) return overrides.call(request);
      return {
        kind: "response",
        providerId: provider.providerId,
        modelId: provider.modelId,
        content: candidates.get(request.userPayload) ?? null,
        finishReason: "stop",
        refusal: false,
        inputTokens: null,
        outputTokens: null,
        latencyMs: 17,
      };
    },
  };
  return provider;
}

function promptFor(fixture, { signal = new AbortController().signal, timeoutMs = 100 } = {}) {
  const context = parseCampaignPulseContext(fixture.context);
  const pulse = executeCampaignPulse(context);
  const built = buildAiPulseContext(context, pulse);
  return buildPulsePrompt({ input: built.input, signal, timeoutMs });
}

test("benchmark preflight is fail-closed and does not infer a hosted free quota", () => {
  const blocked = createBlockedBenchmarkReport(["gemini", "groq", "ollama"], {
    BENCHMARK_ZERO_COST: "true",
  });
  assert.equal(blocked.status, "blocked");
  assert.equal(blocked.attempted, 0);
  assert.equal(blocked.networkAccess, false);
  assert.ok(blocked.providerAvailability.every((entry) =>
    entry.status === "BLOCKED_FREE_QUOTA_UNVERIFIED"
    || entry.status === "BLOCKED_LOCAL_RUNTIME_UNVERIFIED"));

  assert.equal(getBenchmarkPreflight("gemini", {
    BENCHMARK_ZERO_COST: "true",
    BENCHMARK_GEMINI_QUOTA_CONFIRMED_MODEL: "gemini-4-hydrogen",
    BENCHMARK_GEMINI_QUOTA_EVIDENCE_REF: "founder-confirmed-2026-12-18",
    BENCHMARK_GEMINI_BILLING_DISABLED: "true",
    GEMINI_API_KEY: "test-only",
  }).status, "READY");
  assert.equal(getBenchmarkPreflight("gemini", {
    BENCHMARK_ZERO_COST: "false",
    BENCHMARK_GEMINI_QUOTA_CONFIRMED_MODEL: "gemini-4-hydrogen",
    BENCHMARK_GEMINI_QUOTA_EVIDENCE_REF: "founder-confirmed",
    BENCHMARK_GEMINI_BILLING_DISABLED: "true",
    GEMINI_API_KEY: "test-only",
  }).status, "BLOCKED_ZERO_COST_MODE_DISABLED");
  const otherwiseReady = {
    BENCHMARK_GEMINI_QUOTA_CONFIRMED_MODEL: "gemini-4-hydrogen",
    BENCHMARK_GEMINI_QUOTA_EVIDENCE_REF: "founder-confirmed",
    BENCHMARK_GEMINI_BILLING_DISABLED: "true",
    GEMINI_API_KEY: "test-only",
  };
  assert.equal(getBenchmarkPreflight("gemini", otherwiseReady).status, "BLOCKED_ZERO_COST_MODE_DISABLED");
  for (const zeroCost of ["", "false", "yes"]) {
    assert.equal(getBenchmarkPreflight("gemini", {
      ...otherwiseReady,
      BENCHMARK_ZERO_COST: zeroCost,
    }).status, "BLOCKED_ZERO_COST_MODE_DISABLED");
  }
  assert.equal(getBenchmarkPreflight("gemini", {
    BENCHMARK_ZERO_COST: "true",
    BENCHMARK_GEMINI_QUOTA_CONFIRMED_MODEL: "another-model",
    BENCHMARK_GEMINI_QUOTA_EVIDENCE_REF: "founder-confirmed",
    BENCHMARK_GEMINI_BILLING_DISABLED: "true",
    GEMINI_API_KEY: "test-only",
  }).status, "BLOCKED_FREE_QUOTA_UNVERIFIED");
  assert.equal(getBenchmarkPreflight("gemini", {
    BENCHMARK_ZERO_COST: "true",
    BENCHMARK_GEMINI_QUOTA_CONFIRMED_MODEL: "gemini-4-hydrogen",
    BENCHMARK_GEMINI_QUOTA_EVIDENCE_REF: "founder-confirmed",
    GEMINI_API_KEY: "test-only",
  }).status, "BLOCKED_FREE_QUOTA_UNVERIFIED");

  assert.equal(getBenchmarkPreflight("ollama", {
    BENCHMARK_ZERO_COST: "true",
    BENCHMARK_OLLAMA_LOCAL_ONLY_CONFIRMED: "true",
    BENCHMARK_OLLAMA_LOCAL_ONLY_CONFIRMED_MODEL: "gpt-oss:20b",
    BENCHMARK_OLLAMA_LOCAL_ONLY_EVIDENCE_REF: "local-runtime-confirmed",
  }).modelId, "gpt-oss:20b");
  assert.equal(getBenchmarkPreflight("ollama", {
    BENCHMARK_ZERO_COST: "true",
    BENCHMARK_OLLAMA_LOCAL_ONLY_CONFIRMED: "true",
    BENCHMARK_OLLAMA_LOCAL_ONLY_CONFIRMED_MODEL: "gpt-oss:20b-cloud",
    BENCHMARK_OLLAMA_LOCAL_ONLY_EVIDENCE_REF: "local-runtime-confirmed",
  }).status, "BLOCKED_LOCAL_RUNTIME_UNVERIFIED");
});

test("benchmark CLI and runner block absent or invalid zero-cost settings before provider calls", async () => {
  const cliPath = fileURLToPath(new URL("../scripts/benchmark-provider.mjs", import.meta.url));
  const zeroCostValues = [undefined, "", "false", "yes"];
  for (const zeroCost of zeroCostValues) {
    const environment = {
      PATH: process.env.PATH ?? "",
      SystemRoot: process.env.SystemRoot ?? "",
      WINDIR: process.env.WINDIR ?? "",
      TEMP: process.env.TEMP ?? "",
      TMP: process.env.TMP ?? "",
      BENCHMARK_GEMINI_QUOTA_CONFIRMED_MODEL: "unconfirmed",
    };
    if (zeroCost !== undefined) environment.BENCHMARK_ZERO_COST = zeroCost;
    const cliResult = spawnSync(process.execPath, [
      "--experimental-strip-types",
      cliPath,
      "--provider=gemini",
    ], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: environment,
      timeout: 10_000,
    });
    assert.equal(cliResult.error, undefined);
    assert.equal(cliResult.status, 2);
    const cliReport = JSON.parse(cliResult.stdout);
    assert.equal(cliReport.status, "blocked");
    assert.equal(cliReport.attempted, 0);
    assert.equal(cliReport.networkAccess, false);
    assert.equal(cliReport.providerAvailability[0].status, "BLOCKED_ZERO_COST_MODE_DISABLED");

    const provider = mockProvider(dataset.fixtures.slice(0, 1));
    const runnerEnvironment = { ...benchmarkEnvironment };
    if (zeroCost === undefined) delete runnerEnvironment.BENCHMARK_ZERO_COST;
    else runnerEnvironment.BENCHMARK_ZERO_COST = zeroCost;
    await assert.rejects(runProviderBenchmark({
      provider,
      fixtures: dataset.fixtures.slice(0, 1),
      fixtureDatasetText,
      promptText,
      validatorText,
      evidenceReference: "test-only",
      environment: runnerEnvironment,
      stateStore: new MemoryStateStore(),
    }), /blocked by preflight/);
    assert.equal(provider.calls, 0);
  }
});

test("Gemini adapter uses the privacy-filtered prompt and normalizes a mocked response", async () => {
  const fixture = dataset.fixtures[0];
  const request = promptFor(fixture);
  let capturedUrl;
  let capturedOptions;
  const provider = createGeminiBenchmarkProvider({
    apiKey: "test-only",
    modelId: "test-model",
    now: () => 100,
    fetchImplementation: async (url, options) => {
      capturedUrl = String(url);
      capturedOptions = options;
      return new Response(JSON.stringify({
        candidates: [{
          content: { parts: [{ text: '{"schema_version":"pulse-output-v1"}' }] },
          finishReason: "STOP",
        }],
        usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 5 },
      }), { status: 200 });
    },
  });
  const outcome = await provider.call(request);

  assert.equal(outcome.kind, "response");
  assert.equal(outcome.finishReason, "stop");
  assert.equal(outcome.inputTokens, 20);
  assert.equal(outcome.outputTokens, 5);
  assert.match(capturedUrl, /test-model/);
  assert.ok(capturedOptions.signal instanceof AbortSignal);
  assert.equal(capturedOptions.headers["x-goog-api-key"], "test-only");
  const body = JSON.parse(capturedOptions.body);
  const userPayload = body.contents[0].parts[0].text;
  assert.equal(userPayload, request.userPayload);
  assert.doesNotMatch(userPayload, /agency_id|campaign_id|actor_id|request_text|run_id/);
  assert.doesNotMatch(userPayload, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);

  const refusalProvider = createGeminiBenchmarkProvider({
    apiKey: "test-only",
    fetchImplementation: async () => new Response(JSON.stringify({
      promptFeedback: { blockReason: "SAFETY" },
      candidates: [],
    }), { status: 200 }),
  });
  const refusal = await refusalProvider.call(request);
  assert.equal(refusal.kind, "response");
  assert.equal(refusal.refusal, true);
});

test("provider HTTP errors are categorized without retries or response logging", async () => {
  const request = promptFor(dataset.fixtures[0]);
  for (const [status, category] of [
    [401, "auth_config"],
    [403, "auth_config"],
    [429, "rate_limited"],
    [503, "server_error"],
  ]) {
    const provider = createGroqBenchmarkProvider({
      apiKey: "test-only",
      fetchImplementation: async () => new Response("private response body", {
        status,
        headers: { "retry-after": "4" },
      }),
    });
    const outcome = await provider.call(request);
    assert.equal(outcome.kind, "error");
    assert.equal(outcome.category, category);
    assert.equal(outcome.httpStatus, status);
    assert.equal(outcome.retryAfterMs, status === 429 ? 4000 : null);
    assert.equal(JSON.stringify(outcome).includes("private response body"), false);
  }
});

test("Groq and Ollama send the unchanged output schema through mocked transports", async () => {
  const request = promptFor(dataset.fixtures[0]);
  let groqBody;
  const groq = createGroqBenchmarkProvider({
    apiKey: "test-only",
    fetchImplementation: async (_url, options) => {
      groqBody = JSON.parse(options.body);
      return new Response(JSON.stringify({
        choices: [{
          message: { content: '{"schema_version":"pulse-output-v1"}', refusal: null },
          finish_reason: "stop",
        }],
        usage: { prompt_tokens: 9, completion_tokens: 4 },
      }), { status: 200 });
    },
  });
  const groqOutcome = await groq.call(request);
  assert.equal(groqOutcome.kind, "response");
  assert.equal(groqOutcome.inputTokens, 9);
  assert.equal(groqOutcome.outputTokens, 4);
  assert.deepEqual(groqBody.response_format.json_schema.schema, request.jsonSchema);
  assert.equal(groqBody.response_format.json_schema.strict, true);

  let ollamaUrl;
  let ollamaBody;
  const ollama = createOllamaBenchmarkProvider({
    modelId: "gpt-oss:20b",
    localOnlyConfirmed: true,
    fetchImplementation: async (url, options) => {
      ollamaUrl = String(url);
      ollamaBody = JSON.parse(options.body);
      return new Response(JSON.stringify({
        message: { content: '{"schema_version":"pulse-output-v1"}' },
        done_reason: "stop",
        prompt_eval_count: 7,
        eval_count: 3,
      }), { status: 200 });
    },
  });
  const ollamaOutcome = await ollama.call(request);
  assert.equal(ollamaOutcome.kind, "response");
  assert.equal(ollamaOutcome.inputTokens, 7);
  assert.equal(ollamaOutcome.outputTokens, 3);
  assert.equal(ollamaUrl, "http://127.0.0.1:11434/api/chat");
  assert.deepEqual(ollamaBody.format, request.jsonSchema);
  assert.throws(() => createOllamaBenchmarkProvider({
    modelId: "gpt-oss:20b-cloud",
    localOnlyConfirmed: true,
  }), /local-only/);
});

test("provider adapter forwards caller abort and cancels its operation on timeout", async () => {
  const caller = new AbortController();
  const callerRequest = promptFor(dataset.fixtures[0], { signal: caller.signal });
  let observedSignal;
  const hangingProvider = createGroqBenchmarkProvider({
    apiKey: "test-only",
    fetchImplementation: async (_url, options) => new Promise((_resolve, reject) => {
      observedSignal = options.signal;
      options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
    }),
  });
  const pending = hangingProvider.call(callerRequest);
  caller.abort(new DOMException("cancelled by caller", "AbortError"));
  const aborted = await pending;
  assert.equal(aborted.kind, "error");
  assert.equal(aborted.category, "timeout_or_abort");
  assert.equal(observedSignal.aborted, true);

  const timeoutRequest = promptFor(dataset.fixtures[0], { timeoutMs: 5 });
  const timeoutProvider = createGroqBenchmarkProvider({
    apiKey: "test-only",
    fetchImplementation: async (_url, options) => new Promise((_resolve, reject) => {
      observedSignal = options.signal;
      options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
    }),
  });
  const timedOut = await timeoutProvider.call(timeoutRequest);
  assert.equal(timedOut.kind, "error");
  assert.equal(timedOut.category, "timeout_or_abort");
  assert.equal(observedSignal.aborted, true);
});

test("provider adapter bounds malformed response bodies", async () => {
  const provider = createGroqBenchmarkProvider({
    apiKey: "test-only",
    fetchImplementation: async () => new Response(`{"oversized":"${"x".repeat(1_048_600)}"}`, {
      status: 200,
    }),
  });
  const outcome = await provider.call(promptFor(dataset.fixtures[0]));
  assert.equal(outcome.kind, "error");
  assert.equal(outcome.category, "malformed_json");
});

test("benchmark runs each fixture through context, fallback-compatible validation, and reports reproducibly", async () => {
  const provider = mockProvider(dataset.fixtures);
  const delays = [];
  const params = {
    provider,
    fixtures: dataset.fixtures,
    fixtureDatasetText,
    promptText,
    validatorText,
    evidenceReference: "test-only",
    environment: benchmarkEnvironment,
    stateStore: new MemoryStateStore(),
    now: () => Date.UTC(2026, 11, 18),
    sleep: async (milliseconds) => { delays.push(milliseconds); },
  };
  const first = await runProviderBenchmark(params);
  assert.equal(delays.length, 36);
  assert.ok(delays.every((milliseconds) => milliseconds === 8000));
  const second = await runProviderBenchmark({
    ...params,
    provider: mockProvider(dataset.fixtures),
    stateStore: new MemoryStateStore(),
  });

  assert.equal(provider.calls, 37);
  assert.equal(first.status, "completed");
  assert.equal(first.requests.fixtureCount, 37);
  assert.equal(first.requests.attempted, 37);
  assert.equal(first.validatorAcceptance.evaluated, 37);
  assert.equal(first.validatorAcceptance.accepted, 37);
  assert.equal(first.validatorAcceptance.rejected, 0);
  assert.equal(first.validatorAcceptance.acceptanceRate, 1);
  assert.ok(Object.values(first.metrics).every((metric) => metric.denominator === 37));
  assert.ok(Object.values(first.metrics).every((metric) => metric.passRate === 1));
  assert.equal(first.humanReview.status, "NOT_MEASURED");
  assert.equal(first.humanReview.severity1Rate, null);
  assert.ok(first.lockedReleaseGates.every((gate) => gate.measuredResult === "NOT_MEASURED"));
  assert.equal(first.latency.p95Ms, 17);
  assert.equal(first.refusalOrTruncation.denominator, 37);
  assert.equal(first.refusalOrTruncation.rate, 0);
  assert.equal(first.usage.costUsd, null);
  assert.equal(first.quota.billedCostUsd, null);
  assert.deepEqual(second, first);
});

test("validator changes generate a new checkpoint identity", async () => {
  const fixture = dataset.fixtures.slice(0, 1);
  const stateStore = new MemoryStateStore();
  const first = await runProviderBenchmark({
    provider: mockProvider(fixture),
    fixtures: fixture,
    fixtureDatasetText,
    promptText,
    validatorText,
    evidenceReference: "test-only",
    environment: benchmarkEnvironment,
    stateStore,
    now: () => Date.UTC(2026, 11, 18),
  });
  const updatedValidator = `${validatorText}\n// changed validator identity`;
  const second = await runProviderBenchmark({
    provider: mockProvider(fixture),
    fixtures: fixture,
    fixtureDatasetText,
    promptText,
    validatorText: updatedValidator,
    evidenceReference: "test-only",
    environment: benchmarkEnvironment,
    stateStore,
    now: () => Date.UTC(2026, 11, 18),
  });

  assert.notEqual(stateStore.loadedRunKeys[0], stateStore.loadedRunKeys[1]);
  assert.equal(first.requests.attempted, 1);
  assert.equal(second.requests.attempted, 1);
  assert.equal(second.requests.skippedFromCheckpoint, 0);
});

test("candidate parse and validator failures stay separate from provider execution failures", async () => {
  const provider = mockProvider(dataset.fixtures.slice(0, 2));
  provider.call = async (request) => ({
    kind: "response",
    providerId: provider.providerId,
    modelId: provider.modelId,
    content: request.userPayload === [...makeCandidateMap(dataset.fixtures.slice(0, 2)).keys()][0]
      ? "{"
      : JSON.stringify({ schema_version: "wrong-version" }),
    finishReason: "stop",
    refusal: false,
    inputTokens: null,
    outputTokens: null,
    latencyMs: 13,
  });
  const report = await runProviderBenchmark({
    provider,
    fixtures: dataset.fixtures.slice(0, 2),
    fixtureDatasetText,
    promptText,
    validatorText,
    evidenceReference: "test-only",
    environment: benchmarkEnvironment,
    stateStore: new MemoryStateStore(),
    now: () => Date.UTC(2026, 11, 18),
    sleep: async () => {},
  });

  assert.equal(report.status, "completed");
  assert.equal(report.outcomes.malformedJson, 1);
  assert.equal(report.validatorAcceptance.evaluated, 2);
  assert.equal(report.validatorAcceptance.accepted, 0);
  assert.equal(report.validatorAcceptance.rejected, 2);
  assert.deepEqual(report.validatorAcceptance.rejectionErrorCodeCounts, { invalid_schema: 2 });
  assert.equal(report.failures.length, 0);
});

test("refusal, truncation, and malformed candidates have explicit outcome measurements", async () => {
  const fixtures = dataset.fixtures.slice(0, 4);
  const candidates = makeCandidateMap(fixtures);
  let index = 0;
  const provider = mockProvider(fixtures);
  provider.call = async (request) => {
    const outcomeIndex = index;
    index += 1;
    return {
      kind: "response",
      providerId: provider.providerId,
      modelId: provider.modelId,
      content: outcomeIndex === 0
        ? "{"
        : outcomeIndex === 1
          ? JSON.stringify({ schema_version: "wrong-version" })
          : candidates.get(request.userPayload) ?? null,
      finishReason: outcomeIndex === 2 ? "content_filter" : outcomeIndex === 3 ? "length" : "stop",
      refusal: outcomeIndex === 2,
      inputTokens: null,
      outputTokens: null,
      latencyMs: 11,
    };
  };
  const report = await runProviderBenchmark({
    provider,
    fixtures,
    fixtureDatasetText,
    promptText,
    validatorText,
    evidenceReference: "test-only",
    environment: benchmarkEnvironment,
    stateStore: new MemoryStateStore(),
    now: () => Date.UTC(2026, 11, 18),
    sleep: async () => {},
  });

  assert.equal(report.outcomes.refusals, 1);
  assert.equal(report.outcomes.truncations, 1);
  assert.equal(report.outcomes.malformedJson, 1);
  assert.equal(report.refusalOrTruncation.numerator, 2);
  assert.equal(report.refusalOrTruncation.denominator, 4);
  assert.equal(report.refusalOrTruncation.rate, 0.5);
  assert.equal(report.validatorAcceptance.evaluated, 4);
  assert.equal(report.validatorAcceptance.accepted, 0);
  assert.equal(report.failures.length, 0);
});

test("mock provider execution failures are explicit infrastructure failures, not candidate rejections", async () => {
  const provider = mockProvider(dataset.fixtures.slice(0, 2), {
    call: async () => {
      throw new Error("transport failure with sensitive details");
    },
  });
  const report = await runProviderBenchmark({
    provider,
    fixtures: dataset.fixtures.slice(0, 2),
    fixtureDatasetText,
    promptText,
    validatorText,
    evidenceReference: "test-only",
    environment: benchmarkEnvironment,
    stateStore: new MemoryStateStore(),
    now: () => Date.UTC(2026, 11, 18),
  });

  assert.equal(report.status, "incomplete");
  assert.deepEqual(report.failures, [{
    attemptNumber: 1,
    fixtureId: dataset.fixtures[0].fixture_id,
    category: "provider_execution_failure",
    httpStatus: null,
    retryAfterMs: null,
  }]);
  assert.equal(report.validatorAcceptance.evaluated, 0);
  assert.equal(report.validatorAcceptance.rejected, 0);
  assert.equal(report.requests.unattempted, 1);
});

test("resume preserves historical provider failures without duplicating fixture scores", async () => {
  const fixtures = dataset.fixtures.slice(0, 1);
  const candidates = makeCandidateMap(fixtures);
  const stateStore = new MemoryStateStore();
  const provider = mockProvider(fixtures);
  let calls = 0;
  const priorFailures = [
    { category: "rate_limited", httpStatus: 429, retryAfterMs: 4000, latencyMs: 3 },
    { category: "timeout_or_abort", httpStatus: null, retryAfterMs: null, latencyMs: 5 },
    { category: "server_error", httpStatus: 503, retryAfterMs: null, latencyMs: 7 },
  ];
  provider.call = async (request) => {
    calls += 1;
    const failure = priorFailures[calls - 1];
    if (failure) {
      return {
        kind: "error",
        providerId: provider.providerId,
        modelId: provider.modelId,
        ...failure,
      };
    }
    return {
      kind: "response",
      providerId: provider.providerId,
      modelId: provider.modelId,
      content: candidates.get(request.userPayload),
      finishReason: "stop",
      refusal: false,
      inputTokens: null,
      outputTokens: null,
      latencyMs: 12,
    };
  };
  const common = {
    provider,
    fixtures,
    fixtureDatasetText,
    promptText,
    validatorText,
    evidenceReference: "test-only",
    environment: benchmarkEnvironment,
    stateStore,
    now: () => Date.UTC(2026, 11, 18),
    sleep: async () => {},
  };
  const reports = [];
  for (let attempt = 0; attempt < priorFailures.length + 1; attempt += 1) {
    reports.push(await runProviderBenchmark(common));
  }
  const completed = reports.at(-1);

  assert.ok(reports.slice(0, 3).every((report) => report.status === "incomplete"));
  assert.equal(completed.status, "completed");
  assert.equal(completed.requests.attempted, 4);
  assert.equal(completed.requests.successfulResponses, 1);
  assert.deepEqual(completed.failures.map((failure) => [
    failure.attemptNumber,
    failure.category,
    failure.httpStatus,
    failure.retryAfterMs,
  ]), [
    [1, "rate_limited", 429, 4000],
    [2, "timeout_or_abort", null, null],
    [3, "server_error", 503, null],
  ]);
  assert.equal(completed.outcomes.rateLimits, 1);
  assert.equal(completed.outcomes.timeouts, 1);
  assert.equal(completed.outcomes.otherProviderErrors, 1);
  assert.equal(completed.latency.sampleCount, 4);
  assert.equal(completed.validatorAcceptance.evaluated, 1);
  assert.equal(completed.metrics.schemaClosedEnums.denominator, 1);
  assert.equal(completed.humanReview.reviewedSamples, 0);
});

test("empty benchmark inputs report unavailable metrics rather than zero-percent scores", async () => {
  const report = await runProviderBenchmark({
    provider: mockProvider([]),
    fixtures: [],
    fixtureDatasetText: "empty dataset",
    promptText,
    validatorText,
    evidenceReference: "test-only",
    environment: benchmarkEnvironment,
    stateStore: new MemoryStateStore(),
    now: () => Date.UTC(2026, 11, 18),
  });
  assert.equal(report.status, "completed");
  assert.equal(report.requests.fixtureCount, 0);
  assert.equal(report.validatorAcceptance.denominator, 0);
  assert.equal(report.validatorAcceptance.acceptanceRate, null);
  assert.ok(Object.values(report.metrics).every((metric) => metric.denominator === 0 && metric.passRate === null));
  assert.equal(report.latency.medianMs, null);
  assert.equal(report.latency.p95Ms, null);
  assert.equal(report.outcomes.refusals, null);
});
