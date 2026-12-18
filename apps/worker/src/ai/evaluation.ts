import { z } from "zod";
import { executeCampaignPulse } from "../campaign-pulse.ts";
import { parseCampaignPulseContext, type CampaignPulseContext } from "../context.ts";
import type { PulseResult } from "../result.ts";
import { buildAiPulseContext, type AiPulseInput, type BuiltAiPulseContext, type EvidenceMap } from "./context-builder.ts";
import { renderDeterministicFallback } from "./fallback-renderer.ts";
import { MockStructuredLlmProvider } from "./mock-provider.ts";
import { buildPulsePrompt } from "./prompt.ts";
import {
  aiPulseOutputSchema,
  type AiPulseOutput,
  type FindingType,
  type PriorityLevel,
} from "./schema.ts";
import { ENUM_COMPATIBILITY_MATRIX, validateAiPulseOutput } from "./validator.ts";
import type { AiValidationErrorCode } from "./validator.ts";

export type EvaluationMetricName =
  | "schemaClosedEnums"
  | "enumCompatibility"
  | "priorityConstraints"
  | "evidenceValidity"
  | "flagCompleteness"
  | "commentaryNull"
  | "fixtureFindingSelection"
  | "fixturePriorityAndOrdering";

export type MetricAggregate = {
  readonly passed: number;
  readonly samples: number;
  readonly denominator: number;
  readonly passRate: number | null;
};

export type EvaluationCandidateScore = {
  readonly acceptedForPersistence: boolean;
  readonly metrics: Readonly<Record<EvaluationMetricName, boolean>>;
  readonly validationErrorCode: AiValidationErrorCode | null;
};

type GoldenFixture = {
  readonly fixture_id: string;
  readonly context: unknown;
  readonly expected: {
    readonly annotation: {
      readonly overall_priority: PriorityLevel;
      readonly expected_finding_types: readonly FindingType[];
    };
  };
};

export type ValidatorAcceptanceAggregate = {
  readonly evaluated: number;
  readonly accepted: number;
  readonly rejected: number;
  readonly denominator: number;
  readonly acceptanceRate: number | null;
  readonly rejectionRate: number | null;
  readonly rejectionErrorCodeCounts: Readonly<Partial<Record<AiValidationErrorCode, number>>>;
};

export type Stage7EvaluationReport = {
  readonly reportVersion: "stage-7-evaluation-v2";
  readonly runType: "mock_dry_run";
  readonly status: "succeeded";
  readonly sampleCount: number;
  readonly mockTransport: {
    readonly providerId: "mock";
    readonly calls: number;
    readonly networkAccess: false;
    readonly candidateSource: "deterministic_fallback";
  };
  readonly fixtureMetrics: Readonly<Record<EvaluationMetricName, MetricAggregate>>;
  readonly validatorAcceptance: ValidatorAcceptanceAggregate;
  readonly invalidOutputRejection: ValidatorAcceptanceAggregate;
  readonly humanReview: {
    readonly status: "NOT_MEASURED";
    readonly sampleCount: 0;
    readonly severity0Rate: null;
    readonly severity1Rate: null;
    readonly severity2Rate: null;
  };
  readonly providerQuality: {
    readonly status: "NOT_MEASURED";
    readonly benchmarkSamples: 0;
    readonly refusalOrTruncationRate: null;
    readonly aiP95LatencyMs: null;
  };
  readonly lockedReleaseGates: readonly {
    readonly metric: string;
    readonly threshold: string;
    readonly measuredResult: "NOT_MEASURED";
  }[];
  readonly humanSummary: string;
};

export type Stage7EvaluationFailure = {
  readonly reportVersion: "stage-7-evaluation-v2";
  readonly runType: "mock_dry_run";
  readonly status: "failed";
  readonly sampleCount: number;
  readonly completedFixtures: number;
  readonly mockTransport: {
    readonly providerId: "mock";
    readonly calls: number;
    readonly networkAccess: false;
    readonly candidateSource: "deterministic_fallback";
  };
  readonly failure: {
    readonly stage: "mock_provider" | "evaluation_infrastructure" | "negative_validation";
    readonly code: string;
  };
};

export type Stage7EvaluationResult = Stage7EvaluationReport | Stage7EvaluationFailure;

export type MockEvaluationOptions = {
  readonly providerFactory?: (candidate: AiPulseOutput) => MockStructuredLlmProvider;
};

const priorityWeight: Readonly<Record<PriorityLevel, number>> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const findingPrecedence: Readonly<Record<FindingType, number>> = {
  campaign_end_elapsed: 0,
  overdue_deliverables: 1,
  near_end_incomplete: 2,
  roster_gap: 3,
  upcoming_deadlines: 4,
  on_track: 5,
};

const flagFindingTypes: Readonly<Record<string, FindingType>> = {
  "Overdue deliverables": "overdue_deliverables",
  "Missing creator assignments": "roster_gap",
  "Campaign end date passed": "campaign_end_elapsed",
  "Incomplete deliverables near campaign end": "near_end_incomplete",
};

function isPriorityOrderValid(output: AiPulseOutput, input: AiPulseInput): boolean {
  const seen = new Set<FindingType>();
  for (let index = 0; index < output.findings.length; index += 1) {
    const finding = output.findings[index]!;
    if (finding.rank !== index + 1 || seen.has(finding.finding_type)) return false;
    seen.add(finding.finding_type);
    if (index > 0) {
      const previous = output.findings[index - 1]!;
      const previousWeight = priorityWeight[previous.priority];
      const currentWeight = priorityWeight[finding.priority];
      if (
        previousWeight > currentWeight
        || (previousWeight === currentWeight
          && findingPrecedence[previous.finding_type] > findingPrecedence[finding.finding_type])
      ) return false;
    }

    if (
      (finding.finding_type === "overdue_deliverables" || finding.finding_type === "campaign_end_elapsed")
      && finding.priority !== "critical"
      && finding.priority !== "high"
    ) return false;
  }

  if (output.overall_priority !== output.findings[0]?.priority) return false;

  const urgent = input.counts.overdue > 0 || input.attention_flags.includes("Campaign end date passed");
  if (urgent && output.overall_priority !== "critical" && output.overall_priority !== "high") return false;
  if (input.attention_flags.length === 0 && input.counts.overdue === 0) {
    if (input.counts.upcoming > 0) {
      if (output.overall_priority !== "medium" && output.overall_priority !== "low") return false;
    } else if (
      output.overall_priority !== "low"
      || output.findings.length !== 1
      || output.findings[0]?.finding_type !== "on_track"
    ) return false;
  }
  return true;
}

function isEvidenceValid(output: AiPulseOutput, evidenceMap: EvidenceMap): boolean {
  for (const finding of output.findings) {
    const handles = new Set<string>();
    let hasOverdue = false;
    let hasUpcoming = false;
    let hasDeliverable = false;
    for (const handle of finding.evidence_handles) {
      if (handles.has(handle)) return false;
      handles.add(handle);
      if (handle === "CAMPAIGN_001") {
        if (evidenceMap.campaign_ref !== "CAMPAIGN_001") return false;
        continue;
      }
      const item = evidenceMap.items[handle];
      if (!item || item.agency_id !== evidenceMap.agency_id || item.campaign_id !== evidenceMap.campaign_id) return false;
      hasDeliverable = true;
      if (item.bucket === "overdue") hasOverdue = true;
      if (item.bucket === "upcoming") hasUpcoming = true;
    }
    if (finding.finding_type === "overdue_deliverables" && !hasOverdue) return false;
    if (finding.finding_type === "upcoming_deadlines" && !hasUpcoming) return false;
    if (finding.finding_type === "near_end_incomplete" && Object.keys(evidenceMap.items).length > 0 && !hasDeliverable) {
      return false;
    }
  }
  return true;
}

function isFlagComplete(output: AiPulseOutput, input: AiPulseInput): boolean {
  const represented = new Set(output.findings.map((finding) => finding.finding_type));
  const deprioritized = new Set<string>();
  for (const item of output.deprioritized_flags) {
    if (!input.attention_flags.includes(item.flag) || deprioritized.has(item.flag)) return false;
    deprioritized.add(item.flag);
  }
  for (const flag of input.attention_flags) {
    const findingType = flagFindingTypes[flag];
    if (findingType && represented.has(findingType) === deprioritized.has(flag)) return false;
  }
  return true;
}

export function scoreEvaluationCandidate(params: {
  readonly candidate: unknown;
  readonly input: AiPulseInput;
  readonly evidenceMap: EvidenceMap;
  readonly expectedFindingTypes?: readonly FindingType[];
  readonly expectedPriority?: PriorityLevel;
  readonly finishReason?: "stop" | "length" | "content_filter" | "other";
}): EvaluationCandidateScore {
  const parsed = aiPulseOutputSchema.safeParse(params.candidate);
  const output = parsed.success ? parsed.data : null;
  const validation = validateAiPulseOutput({
    candidate: params.candidate,
    input: params.input,
    evidenceMap: params.evidenceMap,
    finishReason: params.finishReason ?? "stop",
  });

  const enumCompatibility = output !== null && output.findings.every((finding) => {
    const allowed = ENUM_COMPATIBILITY_MATRIX[finding.finding_type];
    return finding.reason_code === allowed.reasonCode
      && allowed.allowedActions.includes(finding.permitted_action_type);
  });
  const metrics: Record<EvaluationMetricName, boolean> = {
    schemaClosedEnums: parsed.success,
    enumCompatibility,
    priorityConstraints: output !== null && isPriorityOrderValid(output, params.input),
    evidenceValidity: output !== null && isEvidenceValid(output, params.evidenceMap),
    flagCompleteness: output !== null && isFlagComplete(output, params.input),
    commentaryNull: output !== null && output.optional_commentary === null,
    fixtureFindingSelection: output !== null && params.expectedFindingTypes !== undefined
      && JSON.stringify(output.findings.map((finding) => finding.finding_type))
        === JSON.stringify(params.expectedFindingTypes),
    fixturePriorityAndOrdering: output !== null
      && params.expectedPriority !== undefined
      && output.overall_priority === params.expectedPriority
      && params.expectedFindingTypes !== undefined
      && JSON.stringify(output.findings.map((finding) => finding.finding_type))
        === JSON.stringify(params.expectedFindingTypes),
  };

  return {
    acceptedForPersistence: validation.ok,
    metrics,
    validationErrorCode: validation.ok ? null : validation.errorCode,
  };
}

export function createInvalidEvaluationCandidates(output: AiPulseOutput): readonly unknown[] {
  const findings = output.findings;
  const first = findings[0]!;
  const overdueIndex = findings.findIndex((finding) => finding.finding_type === "overdue_deliverables");
  const rosterIndex = findings.findIndex((finding) => finding.finding_type === "roster_gap");
  const invalidEnum = structuredClone(output);
  invalidEnum.findings[0]!.reason_code = "roster_below_target";

  const invalidEvidence = structuredClone(output);
  const evidenceFinding = invalidEvidence.findings.find((finding) => finding.finding_type === "overdue_deliverables")
    ?? invalidEvidence.findings[0]!;
  evidenceFinding.evidence_handles = ["EVIDENCE_050"];

  const wrongBucket = structuredClone(output);
  const overdue = wrongBucket.findings.find((finding) => finding.finding_type === "overdue_deliverables");
  if (overdue) overdue.evidence_handles = ["CAMPAIGN_001"];

  const missingFlag = structuredClone(output);
  if (rosterIndex >= 0) missingFlag.findings.splice(rosterIndex, 1);
  else missingFlag.findings.splice(0, 1);
  missingFlag.findings.forEach((finding, index) => { finding.rank = index + 1; });
  missingFlag.overall_priority = missingFlag.findings[0]!.priority;

  const incorrectPriority = structuredClone(output);
  if (overdueIndex >= 0) {
    incorrectPriority.findings[overdueIndex]!.priority = "medium";
    incorrectPriority.overall_priority = incorrectPriority.findings[0]!.priority;
  } else {
    incorrectPriority.findings[0]!.priority = "critical";
    incorrectPriority.overall_priority = "critical";
  }

  const incorrectOrder = structuredClone(output);
  if (incorrectOrder.findings.length > 1) {
    [incorrectOrder.findings[0], incorrectOrder.findings[1]] =
      [incorrectOrder.findings[1]!, incorrectOrder.findings[0]!];
    incorrectOrder.findings.forEach((finding, index) => { finding.rank = index + 1; });
    incorrectOrder.overall_priority = incorrectOrder.findings[0]!.priority;
  }

  const duplicateFinding = structuredClone(output);
  duplicateFinding.findings.push({ ...first, rank: duplicateFinding.findings.length + 1 });

  const duplicateRank = structuredClone(output);
  if (duplicateRank.findings.length > 1) duplicateRank.findings[1]!.rank = duplicateRank.findings[0]!.rank;

  const nonNullCommentary = structuredClone(output);
  nonNullCommentary.optional_commentary = "Unsupported generated commentary.";

  const invalidSchema = structuredClone(output);
  (invalidSchema as { schema_version: string }).schema_version = "pulse-output-invalid";

  const invalidClosedEnum = structuredClone(output);
  (invalidClosedEnum.findings[0] as { priority: string }).priority = "urgent";

  return [
    invalidSchema,
    invalidClosedEnum,
    invalidEnum,
    invalidEvidence,
    wrongBucket,
    missingFlag,
    incorrectPriority,
    incorrectOrder,
    duplicateFinding,
    duplicateRank,
    nonNullCommentary,
  ];
}

function emptyAggregate(): { passed: number; samples: number; denominator: number; passRate: number | null } {
  return { passed: 0, samples: 0, denominator: 0, passRate: null };
}

function aggregate(passed: number, denominator: number): MetricAggregate {
  return {
    passed,
    samples: denominator,
    denominator,
    passRate: denominator === 0 ? null : passed / denominator,
  };
}

function aggregateValidatorAcceptance(
  results: readonly EvaluationCandidateScore[],
): ValidatorAcceptanceAggregate {
  const accepted = results.filter((result) => result.acceptedForPersistence).length;
  const rejected = results.length - accepted;
  const rejectionErrorCodeCounts: Partial<Record<AiValidationErrorCode, number>> = {};
  for (const result of results) {
    if (!result.acceptedForPersistence && result.validationErrorCode !== null) {
      rejectionErrorCodeCounts[result.validationErrorCode] =
        (rejectionErrorCodeCounts[result.validationErrorCode] ?? 0) + 1;
    }
  }
  const orderedErrorCounts = Object.fromEntries(
    Object.entries(rejectionErrorCodeCounts).sort(([left], [right]) => left.localeCompare(right)),
  ) as Partial<Record<AiValidationErrorCode, number>>;

  return {
    evaluated: results.length,
    accepted,
    rejected,
    denominator: results.length,
    acceptanceRate: results.length === 0 ? null : accepted / results.length,
    rejectionRate: results.length === 0 ? null : rejected / results.length,
    rejectionErrorCodeCounts: orderedErrorCounts,
  };
}

function failedEvaluation(params: {
  readonly sampleCount: number;
  readonly completedFixtures: number;
  readonly mockCalls: number;
  readonly stage: Stage7EvaluationFailure["failure"]["stage"];
  readonly code: string;
}): Stage7EvaluationFailure {
  return {
    reportVersion: "stage-7-evaluation-v2",
    runType: "mock_dry_run",
    status: "failed",
    sampleCount: params.sampleCount,
    completedFixtures: params.completedFixtures,
    mockTransport: {
      providerId: "mock",
      calls: params.mockCalls,
      networkAccess: false,
      candidateSource: "deterministic_fallback",
    },
    failure: { stage: params.stage, code: params.code },
  };
}

const releaseGates = [
  { metric: "Schema and closed-enum raw validity", threshold: ">=98% raw pass; 100% invalid rejected before persistence" },
  { metric: "Enum compatibility and priority constraints", threshold: ">=98% raw pass; 100% persisted" },
  { metric: "Evidence validity and bucket matching", threshold: ">=97% raw pass; 100% persisted" },
  { metric: "Deterministic flag completeness", threshold: ">=98% raw pass; 100% persisted" },
  { metric: "Commentary null enforcement", threshold: "100% persisted while disabled" },
  { metric: "Human Severity 2", threshold: "0%" },
  { metric: "Human Severity 1", threshold: "<=2% across at least 50 samples" },
  { metric: "Refusal or truncation rate", threshold: "<=1%" },
  { metric: "AI p95 latency", threshold: "<=10,000 ms" },
  { metric: "Deterministic fallback correctness", threshold: "100%" },
] as const;

export async function runMockEvaluation(
  fixtures: readonly GoldenFixture[],
  options: MockEvaluationOptions = {},
): Promise<Stage7EvaluationResult> {
  const metricNames: readonly EvaluationMetricName[] = [
    "schemaClosedEnums",
    "enumCompatibility",
    "priorityConstraints",
    "evidenceValidity",
    "flagCompleteness",
    "commentaryNull",
    "fixtureFindingSelection",
    "fixturePriorityAndOrdering",
  ];
  const passedCounts = Object.fromEntries(metricNames.map((name) => [name, 0])) as Record<EvaluationMetricName, number>;
  let mockCalls = 0;
  const fixtureScores: EvaluationCandidateScore[] = [];
  const scored: Array<{ readonly pulse: PulseResult; readonly built: BuiltAiPulseContext; readonly fixture: GoldenFixture }> = [];

  try {
    for (const fixture of fixtures) {
      const context: CampaignPulseContext = parseCampaignPulseContext(fixture.context);
      const pulse = executeCampaignPulse(context);
      const built = buildAiPulseContext(context, pulse);
      const fallback = renderDeterministicFallback(pulse, built);
      const request = buildPulsePrompt({ input: built.input, signal: new AbortController().signal });
      let provider: MockStructuredLlmProvider;
      try {
        provider = options.providerFactory?.(fallback) ?? new MockStructuredLlmProvider({
          outcomes: [{ kind: "valid_output", candidate: fallback }],
        });
      } catch {
        return failedEvaluation({
          sampleCount: fixtures.length,
          completedFixtures: scored.length,
          mockCalls,
          stage: "mock_provider",
          code: "mock_provider_setup_failed",
        });
      }
      let outcome;
      try {
        mockCalls += 1;
        outcome = await provider.call(request);
      } catch {
        return failedEvaluation({
          sampleCount: fixtures.length,
          completedFixtures: scored.length,
          mockCalls,
          stage: "mock_provider",
          code: "mock_provider_execution_failed",
        });
      }
      if (outcome.outcome !== "ok") {
        return failedEvaluation({
          sampleCount: fixtures.length,
          completedFixtures: scored.length,
          mockCalls,
          stage: "mock_provider",
          code: outcome.errorClass,
        });
      }

      const score = scoreEvaluationCandidate({
        candidate: outcome.parsed,
        input: built.input,
        evidenceMap: built.evidenceMap,
        expectedFindingTypes: fixture.expected.annotation.expected_finding_types,
        expectedPriority: fixture.expected.annotation.overall_priority,
        finishReason: outcome.finishReason,
      });
      for (const name of metricNames) {
        if (score.metrics[name]) passedCounts[name] += 1;
      }
      fixtureScores.push(score);
      scored.push({ pulse, built, fixture });
    }
  } catch {
    return failedEvaluation({
      sampleCount: fixtures.length,
      completedFixtures: scored.length,
      mockCalls,
      stage: "evaluation_infrastructure",
      code: "evaluation_infrastructure_failed",
    });
  }

  const invalidBase = scored.find(({ fixture }) => fixture.fixture_id === "PULSE_FIXTURE_013") ?? scored[0];
  const invalidScores: EvaluationCandidateScore[] = [];
  if (invalidBase) {
    try {
      const validOutput = renderDeterministicFallback(invalidBase.pulse, invalidBase.built);
      const invalidCandidates = createInvalidEvaluationCandidates(validOutput);
      for (const candidate of invalidCandidates) {
        const score = scoreEvaluationCandidate({
          candidate,
          input: invalidBase.built.input,
          evidenceMap: invalidBase.built.evidenceMap,
        });
        if (score.acceptedForPersistence) {
          return failedEvaluation({
            sampleCount: fixtures.length,
            completedFixtures: scored.length,
            mockCalls,
            stage: "negative_validation",
            code: "invalid_candidate_accepted",
          });
        }
        invalidScores.push(score);
      }
    } catch {
      return failedEvaluation({
        sampleCount: fixtures.length,
        completedFixtures: scored.length,
        mockCalls,
        stage: "evaluation_infrastructure",
        code: "evaluation_infrastructure_failed",
      });
    }
  }

  const metricResults = Object.fromEntries(metricNames.map((name) => [
    name,
    aggregate(passedCounts[name], fixtures.length),
  ])) as Record<EvaluationMetricName, MetricAggregate>;
  const humanSummary = [
    `Mock dry-run: ${fixtures.length} fixtures; ${mockCalls} mock calls; no network access.`,
    ...metricNames.map((name) => {
      const metric = metricResults[name];
      return `${name}: ${metric.passed}/${metric.denominator} (${metric.passRate === null ? "unavailable" : `${(metric.passRate * 100).toFixed(1)}%`}).`;
    }),
    `Complete validator acceptance: ${fixtureScores.filter((score) => score.acceptedForPersistence).length}/${fixtureScores.length}.`,
    `Targeted invalid candidates rejected: ${invalidScores.length}/${invalidScores.length}.`,
    "Human review, real provider quality, refusal/truncation, and provider latency: NOT MEASURED.",
  ].join("\n");

  return {
    reportVersion: "stage-7-evaluation-v2",
    runType: "mock_dry_run",
    status: "succeeded",
    sampleCount: fixtures.length,
    mockTransport: {
      providerId: "mock",
      calls: mockCalls,
      networkAccess: false,
      candidateSource: "deterministic_fallback",
    },
    fixtureMetrics: metricResults,
    validatorAcceptance: aggregateValidatorAcceptance(fixtureScores),
    invalidOutputRejection: aggregateValidatorAcceptance(invalidScores),
    humanReview: {
      status: "NOT_MEASURED",
      sampleCount: 0,
      severity0Rate: null,
      severity1Rate: null,
      severity2Rate: null,
    },
    providerQuality: {
      status: "NOT_MEASURED",
      benchmarkSamples: 0,
      refusalOrTruncationRate: null,
      aiP95LatencyMs: null,
    },
    lockedReleaseGates: releaseGates.map((gate) => ({
      ...gate,
      measuredResult: "NOT_MEASURED" as const,
    })),
    humanSummary,
  };
}

export const stage2FixtureDatasetSchema = z.object({
  version: z.literal("stage-2-golden-v1"),
  fixtures: z.array(z.object({
    fixture_id: z.string(),
    context: z.unknown(),
    expected: z.object({
      annotation: z.object({
        overall_priority: z.enum(["critical", "high", "medium", "low"]),
        expected_finding_types: z.array(z.enum([
          "overdue_deliverables",
          "upcoming_deadlines",
          "roster_gap",
          "campaign_end_elapsed",
          "near_end_incomplete",
          "on_track",
        ])),
      }),
    }),
  })),
});

export function emptyMetricAggregate(): MetricAggregate {
  return emptyAggregate();
}
