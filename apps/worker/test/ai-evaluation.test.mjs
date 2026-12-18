import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { executeCampaignPulse } from "../src/campaign-pulse.ts";
import { parseCampaignPulseContext } from "../src/context.ts";
import { buildAiPulseContext } from "../src/ai/context-builder.ts";
import { createInvalidEvaluationCandidates, runMockEvaluation, scoreEvaluationCandidate, stage2FixtureDatasetSchema } from "../src/ai/evaluation.ts";
import { renderDeterministicFallback } from "../src/ai/fallback-renderer.ts";
import { MockStructuredLlmProvider } from "../src/ai/mock-provider.ts";

const dataset = stage2FixtureDatasetSchema.parse(JSON.parse(
  readFileSync(new URL("./fixtures/campaign-pulse-golden.json", import.meta.url), "utf8"),
));

function setupBase() {
  const fixture = dataset.fixtures.find((item) => item.fixture_id === "PULSE_FIXTURE_013");
  assert.ok(fixture);
  const context = parseCampaignPulseContext(fixture.context);
  const pulse = executeCampaignPulse(context);
  const built = buildAiPulseContext(context, pulse);
  const output = renderDeterministicFallback(pulse, built);
  return { fixture, built, output };
}

test("valid golden fixtures score independently across all automated dimensions", async () => {
  const report = await runMockEvaluation(dataset.fixtures);
  assert.equal(report.status, "succeeded");
  assert.equal(report.sampleCount, 37);
  assert.equal(report.mockTransport.calls, 37);
  assert.equal(report.mockTransport.networkAccess, false);
  for (const metric of Object.values(report.fixtureMetrics)) {
    assert.equal(metric.passed, 37);
    assert.equal(metric.denominator, 37);
    assert.equal(metric.passRate, 1);
  }
  assert.deepEqual(report.validatorAcceptance, {
    evaluated: 37,
    accepted: 37,
    rejected: 0,
    denominator: 37,
    acceptanceRate: 1,
    rejectionRate: 0,
    rejectionErrorCodeCounts: {},
  });
  assert.equal(report.invalidOutputRejection.accepted, 0);
  assert.equal(report.invalidOutputRejection.rejected, 11);
  assert.equal(report.invalidOutputRejection.denominator, 11);
  assert.equal(report.invalidOutputRejection.acceptanceRate, 0);
  assert.equal(report.invalidOutputRejection.rejectionRate, 1);
  assert.deepEqual(report.invalidOutputRejection.rejectionErrorCodeCounts, {
    commentary_disabled: 1,
    duplicate_finding_type: 1,
    incompatible_enum_combination: 1,
    invalid_evidence_bucket: 1,
    invalid_rank_sequence: 1,
    invalid_schema: 2,
    invalid_tie_break_order: 1,
    mandatory_priority_violation: 1,
    omitted_attention_flag: 1,
    unknown_evidence_handle: 1,
  });
});

test("invalid schemas, enums, evidence, flags, priorities, ordering, duplicates, and commentary are rejected", () => {
  const { built, output } = setupBase();
  const invalidCases = createInvalidEvaluationCandidates(output);
  const expectedErrors = [
    "invalid_schema",
    "invalid_schema",
    "incompatible_enum_combination",
    "unknown_evidence_handle",
    "invalid_evidence_bucket",
    "omitted_attention_flag",
    "mandatory_priority_violation",
    "invalid_tie_break_order",
    "duplicate_finding_type",
    "invalid_rank_sequence",
    "commentary_disabled",
  ];

  assert.equal(invalidCases.length, expectedErrors.length);
  for (let index = 0; index < invalidCases.length; index += 1) {
    const result = scoreEvaluationCandidate({
      candidate: invalidCases[index],
      input: built.input,
      evidenceMap: built.evidenceMap,
    });
    assert.equal(result.acceptedForPersistence, false);
    assert.equal(result.validationErrorCode, expectedErrors[index]);
  }
});

test("empty fixture input has unavailable percentages rather than zero-percent scores", async () => {
  const report = await runMockEvaluation([]);
  assert.equal(report.status, "succeeded");
  assert.equal(report.sampleCount, 0);
  assert.equal(report.mockTransport.calls, 0);
  for (const metric of Object.values(report.fixtureMetrics)) {
    assert.equal(metric.denominator, 0);
    assert.equal(metric.passRate, null);
  }
  assert.equal(report.validatorAcceptance.evaluated, 0);
  assert.equal(report.validatorAcceptance.denominator, 0);
  assert.equal(report.validatorAcceptance.acceptanceRate, null);
  assert.equal(report.validatorAcceptance.rejectionRate, null);
  assert.equal(report.invalidOutputRejection.denominator, 0);
  assert.equal(report.invalidOutputRejection.acceptanceRate, null);
  assert.equal(report.invalidOutputRejection.rejectionRate, null);
});

test("mock dry-run is reproducible and separates automated checks from human/model quality", async () => {
  const first = await runMockEvaluation(dataset.fixtures);
  const second = await runMockEvaluation(dataset.fixtures);
  assert.deepEqual(second, first);
  assert.equal(first.status, "succeeded");
  assert.equal(first.runType, "mock_dry_run");
  assert.equal(first.humanReview.status, "NOT_MEASURED");
  assert.equal(first.humanReview.sampleCount, 0);
  assert.equal(first.humanReview.severity0Rate, null);
  assert.equal(first.humanReview.severity1Rate, null);
  assert.equal(first.humanReview.severity2Rate, null);
  assert.equal(first.providerQuality.status, "NOT_MEASURED");
  assert.equal(first.providerQuality.refusalOrTruncationRate, null);
  assert.equal(first.providerQuality.aiP95LatencyMs, null);
  assert.ok(first.lockedReleaseGates.every((gate) => gate.measuredResult === "NOT_MEASURED"));
});

test("mock-provider failures are explicit evaluation failures, not candidate rejections", async () => {
  const providerFailure = await runMockEvaluation(dataset.fixtures.slice(0, 1), {
    providerFactory: () => new MockStructuredLlmProvider({
      outcomes: [{ kind: "http_status", status: 503 }],
    }),
  });
  assert.equal(providerFailure.status, "failed");
  if (providerFailure.status === "failed") {
    assert.deepEqual(providerFailure.failure, {
      stage: "mock_provider",
      code: "transient_5xx",
    });
    assert.equal(providerFailure.completedFixtures, 0);
    assert.equal(providerFailure.mockTransport.calls, 1);
  }

  const executionFailure = await runMockEvaluation(dataset.fixtures.slice(0, 1), {
    providerFactory: () => {
      const provider = new MockStructuredLlmProvider();
      provider.call = async () => {
        throw new Error("simulated provider transport failure");
      };
      return provider;
    },
  });
  assert.equal(executionFailure.status, "failed");
  if (executionFailure.status === "failed") {
    assert.deepEqual(executionFailure.failure, {
      stage: "mock_provider",
      code: "mock_provider_execution_failed",
    });
    assert.equal(executionFailure.mockTransport.calls, 1);
  }
});
