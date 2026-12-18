import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, relative, resolve, sep, join } from "node:path";
import { z } from "zod";
import { executeCampaignPulse } from "../campaign-pulse.ts";
import { parseCampaignPulseContext } from "../context.ts";
import {
  buildAiPulseContext,
  type AiPulseInput,
  type EvidenceMap,
} from "./context-builder.ts";
import {
  scoreEvaluationCandidate,
  stage2FixtureDatasetSchema,
  type EvaluationMetricName,
  type MetricAggregate,
  type ValidatorAcceptanceAggregate,
} from "./evaluation.ts";
import { buildPulsePrompt, canonicalJson, pulsePromptVersion } from "./prompt.ts";
import { aiPulseOutputSchema, pulseOutputSchemaVersion } from "./schema.ts";
import type { AiValidationErrorCode } from "./validator.ts";
import {
  createGeminiBenchmarkProvider,
  createGroqBenchmarkProvider,
  createOllamaBenchmarkProvider,
  type BenchmarkProvider,
  type BenchmarkProviderName,
  type BenchmarkProviderOutcome,
} from "./benchmark-providers.ts";

type GoldenFixture = z.infer<typeof stage2FixtureDatasetSchema>["fixtures"][number];
type MetricValues = Readonly<Record<EvaluationMetricName, boolean>>;

export type BenchmarkPreflightStatus =
  | "READY"
  | "BLOCKED_ZERO_COST_MODE_DISABLED"
  | "BLOCKED_FREE_QUOTA_UNVERIFIED"
  | "BLOCKED_CREDENTIAL_MISSING"
  | "BLOCKED_LOCAL_RUNTIME_UNVERIFIED";

export type BenchmarkPreflight = {
  readonly provider: BenchmarkProviderName;
  readonly modelId: string;
  readonly status: BenchmarkPreflightStatus;
  readonly quotaEvidence: string | null;
  readonly networkRoute: "hosted" | "localhost";
};
const MIN_REQUEST_INTERVAL_MS = 8_000;

type Environment = Readonly<Record<string, string | undefined>>;

const providerDefaults: Readonly<Record<BenchmarkProviderName, string>> = {
  gemini: "gemini-4-hydrogen",
  groq: "openai/gpt-oss-20b",
  ollama: "gpt-oss:20b",
};

function isOllamaCloudModel(modelId: string): boolean {
  return /(?:^|[:_-])cloud(?:$|[:_-])/i.test(modelId);
}

const providerEnvNames: Readonly<Record<Exclude<BenchmarkProviderName, "ollama">, {
  readonly apiKey: string;
  readonly model: string;
  readonly confirmedModel: string;
  readonly billingDisabled: string;
  readonly quotaEvidence: string;
}>> = {
  gemini: {
    apiKey: "GEMINI_API_KEY",
    model: "BENCHMARK_GEMINI_MODEL",
    confirmedModel: "BENCHMARK_GEMINI_QUOTA_CONFIRMED_MODEL",
    billingDisabled: "BENCHMARK_GEMINI_BILLING_DISABLED",
    quotaEvidence: "BENCHMARK_GEMINI_QUOTA_EVIDENCE_REF",
  },
  groq: {
    apiKey: "GROQ_API_KEY",
    model: "BENCHMARK_GROQ_MODEL",
    confirmedModel: "BENCHMARK_GROQ_QUOTA_CONFIRMED_MODEL",
    billingDisabled: "BENCHMARK_GROQ_BILLING_DISABLED",
    quotaEvidence: "BENCHMARK_GROQ_QUOTA_EVIDENCE_REF",
  },
};

function isWithin(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === "" || (!path.startsWith(`..${sep}`) && path !== ".." && !isAbsolute(path));
}

async function cancellableDelay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (milliseconds <= 0) return;
  if (signal?.aborted) throw signal.reason;
  await new Promise<void>((resolveDelay, rejectDelay) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolveDelay();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      rejectDelay(signal?.reason ?? new DOMException("Benchmark cancelled", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function modelFor(provider: BenchmarkProviderName, environment: Environment): string {
  if (provider === "ollama") {
    return environment.BENCHMARK_OLLAMA_MODEL?.trim() || providerDefaults.ollama;
  }
  const names = providerEnvNames[provider];
  return environment[names.model]?.trim() || providerDefaults[provider];
}

export function getBenchmarkPreflight(
  provider: BenchmarkProviderName,
  environment: Environment = process.env,
): BenchmarkPreflight {
  const modelId = modelFor(provider, environment);
  const networkRoute = provider === "ollama" ? "localhost" : "hosted";
  const rawEvidence = provider === "ollama"
    ? environment.BENCHMARK_OLLAMA_LOCAL_ONLY_EVIDENCE_REF?.trim()
    : environment[providerEnvNames[provider].quotaEvidence]?.trim();
  const quotaEvidence = rawEvidence && /^[A-Za-z0-9][A-Za-z0-9._:/#-]{0,119}$/.test(rawEvidence)
    ? rawEvidence
    : null;
  let status: BenchmarkPreflightStatus;

  if (environment.BENCHMARK_ZERO_COST !== "true") {
    status = "BLOCKED_ZERO_COST_MODE_DISABLED";
  } else if (provider === "ollama") {
    status = modelId !== ""
      && environment.BENCHMARK_OLLAMA_LOCAL_ONLY_CONFIRMED === "true"
      && environment.BENCHMARK_OLLAMA_LOCAL_ONLY_CONFIRMED_MODEL === modelId
      && quotaEvidence !== null
      && !isOllamaCloudModel(modelId)
      ? "READY"
      : "BLOCKED_LOCAL_RUNTIME_UNVERIFIED";
  } else {
    const names = providerEnvNames[provider];
    if (
      environment[names.confirmedModel] !== modelId
      || quotaEvidence === null
      || environment[names.billingDisabled] !== "true"
    ) {
      status = "BLOCKED_FREE_QUOTA_UNVERIFIED";
    } else if (!environment[names.apiKey]) {
      status = "BLOCKED_CREDENTIAL_MISSING";
    } else {
      status = "READY";
    }
  }

  return { provider, modelId, status, quotaEvidence, networkRoute };
}

export function createConfiguredBenchmarkProvider(
  preflight: BenchmarkPreflight,
  environment: Environment = process.env,
): BenchmarkProvider {
  const confirmedPreflight = getBenchmarkPreflight(preflight.provider, environment);
  if (
    preflight.status !== "READY"
    || confirmedPreflight.status !== "READY"
    || preflight.modelId !== confirmedPreflight.modelId
    || preflight.quotaEvidence !== confirmedPreflight.quotaEvidence
  ) {
    throw new Error("Benchmark provider is blocked by preflight");
  }
  if (preflight.provider === "gemini") {
    const apiKey = environment.GEMINI_API_KEY;
    if (!apiKey) throw new Error("Gemini credential is missing");
    return createGeminiBenchmarkProvider({
      apiKey,
      modelId: preflight.modelId,
    });
  }
  if (preflight.provider === "groq") {
    const apiKey = environment.GROQ_API_KEY;
    if (!apiKey) throw new Error("Groq credential is missing");
    return createGroqBenchmarkProvider({
      apiKey,
      modelId: preflight.modelId,
    });
  }
  return createOllamaBenchmarkProvider({
    modelId: preflight.modelId,
    localOnlyConfirmed: environment.BENCHMARK_OLLAMA_LOCAL_ONLY_CONFIRMED === "true"
      && environment.BENCHMARK_OLLAMA_LOCAL_ONLY_CONFIRMED_MODEL === preflight.modelId,
  });
}

export type BenchmarkFixtureResult = {
  readonly fixtureId: string;
  readonly attempt: "response" | "provider_error";
  readonly category: string | null;
  readonly httpStatus: number | null;
  readonly retryAfterMs: number | null;
  readonly latencyMs: number;
  readonly finishReason: string | null;
  readonly refusal: boolean | null;
  readonly malformedJson: boolean;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly metrics: MetricValues | null;
  readonly acceptedForPersistence: boolean | null;
  readonly validationErrorCode: AiValidationErrorCode | null;
};

type BenchmarkCheckpoint = {
  readonly checkpointVersion: "stage-8-benchmark-checkpoint-v2";
  readonly runKey: string;
  readonly totalAttempts: number;
  readonly lastAttemptAtMs: number | null;
  readonly results: readonly BenchmarkFixtureResult[];
  readonly failureHistory: readonly HistoricalProviderFailure[];
};

type HistoricalProviderFailure = {
  readonly attemptNumber: number;
  readonly result: BenchmarkFixtureResult;
};

export interface BenchmarkStateStore {
  load(runKey: string): Promise<BenchmarkCheckpoint | null>;
  save(checkpoint: BenchmarkCheckpoint): Promise<void>;
}

export class JsonFileBenchmarkStateStore implements BenchmarkStateStore {
  readonly directory: string;

  constructor(directory = join(homedir(), ".isha-b1", "benchmarks")) {
    const absoluteDirectory = resolve(directory);
    const repositoryRoot = resolve(process.cwd());
    if (isWithin(repositoryRoot, absoluteDirectory)) {
      throw new Error("Benchmark state must be stored outside the repository");
    }
    this.directory = absoluteDirectory;
  }

  async load(runKey: string): Promise<BenchmarkCheckpoint | null> {
    const statePath = join(this.directory, `${runKey}.json`);
    try {
      const text = await readFile(statePath, "utf8");
      const parsed: unknown = JSON.parse(text);
      if (
        parsed === null
        || typeof parsed !== "object"
        || (parsed as BenchmarkCheckpoint).checkpointVersion !== "stage-8-benchmark-checkpoint-v2"
        || (parsed as BenchmarkCheckpoint).runKey !== runKey
        || !Number.isSafeInteger((parsed as BenchmarkCheckpoint).totalAttempts)
        || (parsed as BenchmarkCheckpoint).totalAttempts < 0
        || !(
          (parsed as BenchmarkCheckpoint).lastAttemptAtMs === null
          || Number.isFinite((parsed as BenchmarkCheckpoint).lastAttemptAtMs)
        )
        || !Array.isArray((parsed as BenchmarkCheckpoint).results)
        || !Array.isArray((parsed as BenchmarkCheckpoint).failureHistory)
      ) {
        throw new Error("Invalid benchmark checkpoint");
      }
      return parsed as BenchmarkCheckpoint;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    }
  }

  async save(checkpoint: BenchmarkCheckpoint): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const statePath = join(this.directory, `${checkpoint.runKey}.json`);
    const temporaryPath = join(this.directory, `${checkpoint.runKey}.${process.pid}.tmp`);
    await writeFile(temporaryPath, `${JSON.stringify(checkpoint)}\n`, { flag: "wx" });
    await rename(temporaryPath, statePath);
  }
}

export type BenchmarkMetricReport = MetricAggregate;

export type ProviderBenchmarkReport = {
  readonly reportVersion: "stage-8-provider-benchmark-v1";
  readonly status: "completed" | "incomplete";
  readonly createdAt: string;
  readonly providerId: BenchmarkProviderName;
  readonly modelId: string;
  readonly datasetVersion: "stage-2-golden-v1";
  readonly fixtureDatasetSha256: string;
  readonly promptVersion: string;
  readonly promptSha256: string;
  readonly schemaVersion: string;
  readonly schemaSha256: string;
  readonly validatorSha256: string;
  readonly adapterVersion: "stage-8-rest-adapters-v1";
  readonly sampling: {
    readonly temperature: 0;
    readonly maxOutputTokens: number;
    readonly timeoutMs: number;
    readonly retryLimit: 0;
    readonly concurrency: 1;
    readonly minimumRequestIntervalMs: number;
  };
  readonly quota: {
    readonly status: "FOUNDER_CONFIRMED_FREE" | "LOCAL_ONLY_CONFIRMED";
    readonly evidenceReference: string;
    readonly billedCostUsd: null;
    readonly actualCostStatus: "NOT_RETURNED_BY_PROVIDER";
  };
  readonly requests: {
    readonly fixtureCount: number;
    readonly attempted: number;
    readonly successfulResponses: number;
    readonly unattempted: number;
    readonly skippedFromCheckpoint: number;
  };
  readonly outcomes: {
    readonly refusals: number | null;
    readonly truncations: number | null;
    readonly timeouts: number;
    readonly rateLimits: number;
    readonly malformedJson: number;
    readonly otherProviderErrors: number;
  };
  readonly refusalOrTruncation: {
    readonly numerator: number | null;
    readonly denominator: number;
    readonly measuredSamples: number;
    readonly rate: number | null;
  };
  readonly metrics: Readonly<Record<EvaluationMetricName, BenchmarkMetricReport>>;
  readonly validatorAcceptance: ValidatorAcceptanceAggregate;
  readonly latency: {
    readonly medianMs: number | null;
    readonly p95Ms: number | null;
    readonly p95MinimumSamples: 20;
    readonly sampleCount: number;
  };
  readonly usage: {
    readonly inputTokens: number | null;
    readonly inputTokenSamples: number;
    readonly outputTokens: number | null;
    readonly outputTokenSamples: number;
    readonly samplesWithKnownUsage: number;
    readonly costUsd: null;
  };
  readonly humanReview: {
    readonly status: "NOT_MEASURED";
    readonly reviewedSamples: 0;
    readonly minimumRequiredSamples: 50;
    readonly severity0Rate: null;
    readonly severity1Rate: null;
    readonly severity2Rate: null;
  };
  readonly lockedReleaseGates: readonly {
    readonly metric: string;
    readonly threshold: string;
    readonly measuredResult: "NOT_MEASURED";
  }[];
  readonly failures: readonly {
    readonly attemptNumber: number;
    readonly fixtureId: string;
    readonly category: string;
    readonly httpStatus: number | null;
    readonly retryAfterMs: number | null;
  }[];
};

export type BenchmarkBlockedReport = {
  readonly reportVersion: "stage-8-provider-benchmark-v1";
  readonly status: "blocked";
  readonly providerAvailability: readonly BenchmarkPreflight[];
  readonly attempted: 0;
  readonly networkAccess: false;
  readonly humanReviewStatus: "NOT_MEASURED";
  readonly releaseGates: "NOT_MEASURED";
};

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

const lockedReleaseGates = [
  { metric: "Structured schema and closed-enum validity", threshold: ">=98% raw pass; 100% invalid rejected before persistence" },
  { metric: "Enum compatibility and priority constraints", threshold: ">=98% raw pass; 100% persisted" },
  { metric: "Evidence validity and bucket matching", threshold: ">=97% raw pass; 100% persisted" },
  { metric: "Deterministic flag completeness", threshold: ">=98% raw pass; 100% persisted" },
  { metric: "Commentary null enforcement", threshold: "100% persisted while disabled" },
  { metric: "Human Severity 2", threshold: "0%" },
  { metric: "Human Severity 1", threshold: "<=2% across at least 50 samples" },
  { metric: "Refusal or truncation", threshold: "<=1%" },
  { metric: "AI p95 latency", threshold: "<=10,000 ms" },
  { metric: "Deterministic fallback correctness", threshold: "100% across injected failures" },
] as const;

function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function aggregateMetric(values: readonly boolean[]): MetricAggregate {
  const passed = values.filter(Boolean).length;
  return {
    passed,
    samples: values.length,
    denominator: values.length,
    passRate: values.length === 0 ? null : passed / values.length,
  };
}

function aggregateAcceptance(results: readonly BenchmarkFixtureResult[]): ValidatorAcceptanceAggregate {
  const scored = results.filter((result) => result.metrics !== null);
  const accepted = scored.filter((result) => result.acceptedForPersistence).length;
  const rejected = scored.length - accepted;
  const rejectionErrorCodeCounts: Partial<Record<AiValidationErrorCode, number>> = {};
  for (const result of scored) {
    if (result.validationErrorCode !== null) {
      rejectionErrorCodeCounts[result.validationErrorCode] =
        (rejectionErrorCodeCounts[result.validationErrorCode] ?? 0) + 1;
    }
  }
  const orderedCounts = Object.fromEntries(
    Object.entries(rejectionErrorCodeCounts).sort(([a], [b]) => a.localeCompare(b)),
  ) as Partial<Record<AiValidationErrorCode, number>>;
  return {
    evaluated: scored.length,
    accepted,
    rejected,
    denominator: scored.length,
    acceptanceRate: scored.length === 0 ? null : accepted / scored.length,
    rejectionRate: scored.length === 0 ? null : rejected / scored.length,
    rejectionErrorCodeCounts: orderedCounts,
  };
}

function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil(p * sorted.length) - 1;
  return sorted[Math.max(0, index)]!;
}

function makeRunKey(params: {
  readonly providerId: string;
  readonly modelId: string;
  readonly datasetHash: string;
  readonly promptHash: string;
  readonly schemaHash: string;
  readonly validatorHash: string;
}): string {
  return sha256([
    params.providerId,
    params.modelId,
    params.datasetHash,
    params.promptHash,
    params.schemaHash,
    params.validatorHash,
  ].join("\n"));
}

function makeProviderErrorResult(
  fixtureId: string,
  outcome: Extract<BenchmarkProviderOutcome, { kind: "error" }>,
): BenchmarkFixtureResult {
  return {
    fixtureId,
    attempt: "provider_error",
    category: outcome.category,
    httpStatus: outcome.httpStatus,
    retryAfterMs: outcome.retryAfterMs,
    latencyMs: outcome.latencyMs,
    finishReason: null,
    refusal: null,
    malformedJson: outcome.category === "malformed_json",
    inputTokens: null,
    outputTokens: null,
    metrics: null,
    acceptedForPersistence: null,
    validationErrorCode: null,
  };
}

function responseScore(params: {
  readonly fixture: GoldenFixture;
  readonly input: AiPulseInput;
  readonly evidenceMap: EvidenceMap;
  readonly outcome: Extract<BenchmarkProviderOutcome, { kind: "response" }>;
}): BenchmarkFixtureResult {
  let candidate: unknown = null;
  let malformedJson = false;
  if (params.outcome.refusal !== true) {
    try {
      if (params.outcome.content === null) throw new SyntaxError("Missing model output");
      candidate = JSON.parse(params.outcome.content) as unknown;
    } catch {
      malformedJson = true;
    }
  }

  const score = scoreEvaluationCandidate({
    candidate,
    input: params.input,
    evidenceMap: params.evidenceMap,
    expectedFindingTypes: params.fixture.expected.annotation.expected_finding_types,
    expectedPriority: params.fixture.expected.annotation.overall_priority,
    finishReason: params.outcome.refusal === true
      ? "content_filter"
      : params.outcome.finishReason ?? "other",
  });

  return {
    fixtureId: params.fixture.fixture_id,
    attempt: "response",
    category: null,
    httpStatus: null,
    retryAfterMs: null,
    latencyMs: params.outcome.latencyMs,
    finishReason: params.outcome.finishReason,
    refusal: params.outcome.refusal,
    malformedJson,
    inputTokens: params.outcome.inputTokens,
    outputTokens: params.outcome.outputTokens,
    metrics: score.metrics,
    acceptedForPersistence: score.acceptedForPersistence,
    validationErrorCode: score.validationErrorCode,
  };
}

function reportFromCheckpoint(params: {
  readonly provider: BenchmarkProvider;
  readonly fixtures: readonly GoldenFixture[];
  readonly totalAttempts: number;
  readonly results: readonly BenchmarkFixtureResult[];
  readonly failureHistory: readonly HistoricalProviderFailure[];
  readonly skippedFromCheckpoint: number;
  readonly fixtureDatasetSha256: string;
  readonly promptSha256: string;
  readonly schemaSha256: string;
  readonly validatorSha256: string;
  readonly evidenceReference: string;
  readonly localOnly: boolean;
  readonly now: () => number;
}): ProviderBenchmarkReport {
  const responses = params.results.filter((result) => result.attempt === "response");
  const scored = responses.filter((result) => result.metrics !== null);
  const metricReports = Object.fromEntries(metricNames.map((name) => [
    name,
    aggregateMetric(scored.map((result) => result.metrics![name])),
  ])) as Record<EvaluationMetricName, MetricAggregate>;
  const latencies = [
    ...params.results
      .filter((result) => result.attempt === "response")
      .map((result) => result.latencyMs),
    ...params.failureHistory.map((failure) => failure.result.latencyMs),
  ]
  const knownUsage = responses.filter((result) => result.inputTokens !== null || result.outputTokens !== null);
  const sumKnown = (key: "inputTokens" | "outputTokens") => {
    const values = knownUsage.map((result) => result[key]).filter((value): value is number => value !== null);
    return values.length === 0 ? null : values.reduce((total, value) => total + value, 0);
  };
  const failures = params.failureHistory
    .map(({ attemptNumber, result }) => ({
      attemptNumber,
      fixtureId: result.fixtureId,
      category: result.category ?? "unknown",
      httpStatus: result.httpStatus,
      retryAfterMs: result.retryAfterMs,
    }));
  const attempted = params.totalAttempts;
  const successfulResponses = responses.length;
  const refusalAndFinishKnown = responses.filter((result) =>
    result.refusal !== null && result.finishReason !== null);
  const refusalOrTruncationKnown = refusalAndFinishKnown.length === responses.length && responses.length > 0;
  const refusalOrTruncationCount = refusalOrTruncationKnown
    ? responses.filter((result) => result.refusal === true || result.finishReason === "length").length
    : null;
  const responseFixtureIds = new Set(responses.map((result) => result.fixtureId));
  const completedFixtureCount = params.fixtures.filter((fixture) =>
    responseFixtureIds.has(fixture.fixture_id)).length;
  const attemptedFixtureCount = new Set(
    params.results
      .filter((result) => result.category !== "evaluation_infrastructure")
      .map((result) => result.fixtureId),
  ).size;
  const status = completedFixtureCount === params.fixtures.length ? "completed" : "incomplete";

  return {
    reportVersion: "stage-8-provider-benchmark-v1",
    status,
    createdAt: new Date(params.now()).toISOString(),
    providerId: params.provider.providerId,
    modelId: params.provider.modelId,
    datasetVersion: "stage-2-golden-v1",
    fixtureDatasetSha256: params.fixtureDatasetSha256,
    promptVersion: pulsePromptVersion,
    promptSha256: params.promptSha256,
    schemaVersion: pulseOutputSchemaVersion,
    schemaSha256: params.schemaSha256,
    validatorSha256: params.validatorSha256,
    adapterVersion: "stage-8-rest-adapters-v1",
    sampling: {
      temperature: 0,
      maxOutputTokens: 500,
      timeoutMs: 20_000,
      retryLimit: 0,
      concurrency: 1,
      minimumRequestIntervalMs: MIN_REQUEST_INTERVAL_MS,
    },
    quota: {
      status: params.localOnly ? "LOCAL_ONLY_CONFIRMED" : "FOUNDER_CONFIRMED_FREE",
      evidenceReference: params.evidenceReference,
      billedCostUsd: null,
      actualCostStatus: "NOT_RETURNED_BY_PROVIDER",
    },
    requests: {
      fixtureCount: params.fixtures.length,
      attempted,
      successfulResponses,
      unattempted: Math.max(0, params.fixtures.length - attemptedFixtureCount),
      skippedFromCheckpoint: params.skippedFromCheckpoint,
    },
    outcomes: {
      refusals: responses.length === 0 || responses.some((result) => result.refusal === null)
        ? null
        : responses.filter((result) => result.refusal === true).length,
      truncations: responses.length === 0 || responses.some((result) => result.finishReason === null)
        ? null
        : responses.filter((result) => result.finishReason === "length").length,
      timeouts: failures.filter((result) => result.category === "timeout_or_abort").length,
      rateLimits: failures.filter((result) => result.category === "rate_limited").length,
      malformedJson: responses.filter((result) => result.malformedJson).length
        + failures.filter((result) => result.category === "malformed_json").length,
      otherProviderErrors: failures.filter((result) =>
        !["timeout_or_abort", "rate_limited", "malformed_json"].includes(result.category)).length,
    },
    refusalOrTruncation: {
      numerator: refusalOrTruncationCount,
      denominator: responses.length,
      measuredSamples: refusalAndFinishKnown.length,
      rate: refusalOrTruncationCount === null ? null : refusalOrTruncationCount / responses.length,
    },
    metrics: metricReports,
    validatorAcceptance: aggregateAcceptance(params.results),
    latency: {
      medianMs: percentile(latencies, 0.5),
      p95Ms: latencies.length >= 20 ? percentile(latencies, 0.95) : null,
      p95MinimumSamples: 20,
      sampleCount: latencies.length,
    },
    usage: {
      inputTokens: sumKnown("inputTokens"),
      inputTokenSamples: responses.filter((result) => result.inputTokens !== null).length,
      outputTokens: sumKnown("outputTokens"),
      outputTokenSamples: responses.filter((result) => result.outputTokens !== null).length,
      samplesWithKnownUsage: knownUsage.length,
      costUsd: null,
    },
    humanReview: {
      status: "NOT_MEASURED",
      reviewedSamples: 0,
      minimumRequiredSamples: 50,
      severity0Rate: null,
      severity1Rate: null,
      severity2Rate: null,
    },
    lockedReleaseGates: lockedReleaseGates.map((gate) => ({
      ...gate,
      measuredResult: "NOT_MEASURED" as const,
    })),
    failures,
  };
}

export async function runProviderBenchmark(params: {
  readonly provider: BenchmarkProvider;
  readonly fixtures: readonly GoldenFixture[];
  readonly fixtureDatasetText: string;
  readonly promptText: string;
  readonly validatorText: string;
  readonly evidenceReference: string;
  readonly environment?: Environment;
  readonly localOnly?: boolean;
  readonly stateStore?: BenchmarkStateStore;
  readonly signal?: AbortSignal;
  readonly now?: () => number;
  readonly sleep?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
}): Promise<ProviderBenchmarkReport> {
  const preflight = getBenchmarkPreflight(
    params.provider.providerId,
    params.environment ?? process.env,
  );
  if (
    preflight.status !== "READY"
    || preflight.modelId !== params.provider.modelId
    || preflight.quotaEvidence !== params.evidenceReference
    || (params.provider.providerId === "ollama") !== (params.localOnly === true)
  ) {
    throw new Error("Benchmark provider is blocked by preflight");
  }

  const now = params.now ?? Date.now;
  const sleep = params.sleep ?? cancellableDelay;
  const datasetHash = sha256(params.fixtureDatasetText);
  const promptHash = sha256(params.promptText);
  const schemaHash = sha256(canonicalJson(z.toJSONSchema(aiPulseOutputSchema)));
  const validatorHash = sha256(params.validatorText);
  const runKey = makeRunKey({
    providerId: params.provider.providerId,
    modelId: params.provider.modelId,
    datasetHash,
    promptHash,
    schemaHash,
    validatorHash,
  });
  const stateStore = params.stateStore ?? new JsonFileBenchmarkStateStore();
  const prior = await stateStore.load(runKey);
  const previousResults = prior?.results ?? [];
  const priorFailureHistory = prior?.failureHistory ?? [];
  const currentFailureHistory: HistoricalProviderFailure[] = [];
  const previousResponseIds = new Set(
    previousResults
      .filter((result) => result.attempt === "response")
      .map((result) => result.fixtureId),
  );
  const resultsByFixture = new Map(previousResults.map((result) => [result.fixtureId, result]));
  let totalAttempts = prior?.totalAttempts ?? 0;
  let lastAttemptAtMs = prior?.lastAttemptAtMs ?? null;
  let stopped = false;

  for (const fixture of params.fixtures) {
    if (resultsByFixture.get(fixture.fixture_id)?.attempt === "response" || stopped) continue;
    if (params.signal?.aborted) {
      stopped = true;
    } else {
      let built: ReturnType<typeof buildAiPulseContext> | null = null;
      let request: ReturnType<typeof buildPulsePrompt> | null = null;
      try {
        const context = parseCampaignPulseContext(fixture.context);
        const pulse = executeCampaignPulse(context);
        built = buildAiPulseContext(context, pulse);
        request = buildPulsePrompt({
          input: built.input,
          signal: params.signal ?? new AbortController().signal,
          maxOutputTokens: 500,
          timeoutMs: 20_000,
        });
      } catch {
        resultsByFixture.set(fixture.fixture_id, {
          fixtureId: fixture.fixture_id,
          attempt: "provider_error",
          category: "evaluation_infrastructure",
          httpStatus: null,
          retryAfterMs: null,
          latencyMs: 0,
          finishReason: null,
          refusal: null,
          malformedJson: false,
          inputTokens: null,
          outputTokens: null,
          metrics: null,
          acceptedForPersistence: null,
          validationErrorCode: null,
        });
        stopped = true;
      }

      if (!stopped && built !== null && request !== null) {
        const delayMs = lastAttemptAtMs === null
          ? 0
          : Math.max(0, MIN_REQUEST_INTERVAL_MS - (now() - lastAttemptAtMs));
        if (delayMs > 0) {
          try {
            await sleep(delayMs, params.signal);
          } catch {
            stopped = true;
          }
        }
      }

      if (!stopped && built !== null && request !== null) {
        lastAttemptAtMs = now();
        totalAttempts += 1;
        let outcome: BenchmarkProviderOutcome | null = null;
        try {
          outcome = await params.provider.call(request);
        } catch {
          const failure: BenchmarkFixtureResult = {
            fixtureId: fixture.fixture_id,
            attempt: "provider_error",
            category: "provider_execution_failure",
            httpStatus: null,
            retryAfterMs: null,
            latencyMs: 0,
            finishReason: null,
            refusal: null,
            malformedJson: false,
            inputTokens: null,
            outputTokens: null,
            metrics: null,
            acceptedForPersistence: null,
            validationErrorCode: null,
          };
          resultsByFixture.set(fixture.fixture_id, failure);
          currentFailureHistory.push({ attemptNumber: totalAttempts, result: failure });
          stopped = true;
        }

        if (outcome !== null) {
          if (outcome.providerId !== params.provider.providerId || outcome.modelId !== params.provider.modelId) {
            const failure: BenchmarkFixtureResult = {
              fixtureId: fixture.fixture_id,
              attempt: "provider_error",
              category: "provider_execution_failure",
              httpStatus: null,
              retryAfterMs: null,
              latencyMs: outcome.latencyMs,
              finishReason: null,
              refusal: null,
              malformedJson: false,
              inputTokens: null,
              outputTokens: null,
              metrics: null,
              acceptedForPersistence: null,
              validationErrorCode: null,
            };
            resultsByFixture.set(fixture.fixture_id, failure);
            currentFailureHistory.push({ attemptNumber: totalAttempts, result: failure });
            stopped = true;
          } else if (outcome.kind === "error") {
            const failure = makeProviderErrorResult(fixture.fixture_id, outcome);
            resultsByFixture.set(fixture.fixture_id, failure);
            currentFailureHistory.push({ attemptNumber: totalAttempts, result: failure });
            stopped = true;
          } else {
            try {
              resultsByFixture.set(fixture.fixture_id, responseScore({
                fixture,
                input: built.input,
                evidenceMap: built.evidenceMap,
                outcome,
              }));
            } catch {
              resultsByFixture.set(fixture.fixture_id, {
                fixtureId: fixture.fixture_id,
                attempt: "provider_error",
                category: "evaluation_infrastructure",
                httpStatus: null,
                retryAfterMs: null,
                latencyMs: outcome.latencyMs,
                finishReason: null,
                refusal: null,
                malformedJson: false,
                inputTokens: null,
                outputTokens: null,
                metrics: null,
                acceptedForPersistence: null,
                validationErrorCode: null,
              });
              stopped = true;
            }
          }
        }
      }
    }

    if (resultsByFixture.size > previousResults.length || totalAttempts > (prior?.totalAttempts ?? 0)) {
      await stateStore.save({
        checkpointVersion: "stage-8-benchmark-checkpoint-v2",
        runKey,
        totalAttempts,
        lastAttemptAtMs,
        results: [...resultsByFixture.values()],
        failureHistory: [...priorFailureHistory, ...currentFailureHistory],
      });
    }
  }

  const results = [...resultsByFixture.values()];
  return reportFromCheckpoint({
    provider: params.provider,
    fixtures: params.fixtures,
    totalAttempts,
    results,
    failureHistory: [...priorFailureHistory, ...currentFailureHistory],
    skippedFromCheckpoint: previousResponseIds.size,
    fixtureDatasetSha256: datasetHash,
    promptSha256: promptHash,
    schemaSha256: schemaHash,
    validatorSha256: validatorHash,
    evidenceReference: params.evidenceReference,
    localOnly: params.localOnly ?? false,
    now,
  });
}

export function createBlockedBenchmarkReport(
  providers: readonly BenchmarkProviderName[],
  environment: Environment = process.env,
): BenchmarkBlockedReport {
  return {
    reportVersion: "stage-8-provider-benchmark-v1",
    status: "blocked",
    providerAvailability: providers.map((provider) => getBenchmarkPreflight(provider, environment)),
    attempted: 0,
    networkAccess: false,
    humanReviewStatus: "NOT_MEASURED",
    releaseGates: "NOT_MEASURED",
  };
}

export const defaultBenchmarkStateDirectory = join(homedir(), ".isha-b1", "benchmarks");
