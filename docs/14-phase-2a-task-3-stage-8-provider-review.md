# ISHA-B1 Stage 8 — Provider Review and Benchmark Readiness

**Reviewed:** 2026-12-18
**Status:** Public documentation reviewed; account quota and local runtime unverified; no real benchmark run.

## Decision summary

The Stage 8 benchmark harness is implemented, but Stage 8 is **not accepted**. No real provider/model request was made. Do not send customer or production data through these routes. The approved sample plan is one pass over the 37 synthetic Stage 2 fixtures; the locked human-review gate requires at least 50 reviewed samples and remains incomplete.

Public documentation below was checked on the date shown. Provider pricing, terms, quotas, model access, and retention can change. Public documentation does not establish this project's account-specific balance, billing configuration, remaining free allowance, or legal agreement.

## Candidate review

| Candidate | Exact model ID | Public capability / cost facts | Account and runtime status |
| --- | --- | --- | --- |
| Google Gemini API | `gemini-4-hydrogen` | The current model catalog lists the model. The pricing page lists free input/output tokens on the Free tier and Standard paid rates of $1.50/M input and $7.50/M output tokens. JSON Schema structured output is documented for the API. | **BLOCKED_FREE_QUOTA_UNVERIFIED.** Free-tier availability is documented, but this account's model access, quota remaining, and billing state were not inspected. Paid fallback is prohibited. |
| Groq API | `openai/gpt-oss-20b` | Strict JSON Schema is documented for this model. The model page currently lists $0.17/M input and $0.36/M output tokens and Developer Plan limits of 1,000 RPM / 250K TPM. No free allowance for this account/model was established. | **BLOCKED_FREE_QUOTA_UNVERIFIED.** A free grant or allowance and disabled billing must be explicitly confirmed before any request. |
| Ollama local | `gpt-oss:20b` | The official library lists this local model at approximately 14 GB and 128K context. Ollama documents local JSON Schema output. Cloud variants are separate and do not support structured outputs. Local inference has hardware/electricity costs even if there is no hosted API charge. | **BLOCKED_LOCAL_RUNTIME_UNVERIFIED.** The Ollama CLI was not available during the prior environment check; hardware, installation, and model availability are unverified. The adapter only targets `127.0.0.1` and rejects cloud model identifiers. |
| OpenAI API | Not selected | The official API pricing page lists paid per-token rates. No account-specific free API allowance was verified. | **Deferred.** No adapter, key, or API request is included in Stage 8. |

### Structured-output and response coverage

- Gemini documents JSON Schema structured output, `promptFeedback` / candidate finish reasons, and usage metadata. The REST adapter maps candidate content, refusal/block status, finish reason, and token counts.
- Groq documents strict structured output for `openai/gpt-oss-20b`; the documented strict mode requires all fields and `additionalProperties: false`. The adapter maps `message.refusal`, `finish_reason`, and prompt/completion token usage.
- Ollama documents JSON Schema in the local `/api/chat` `format` field and returns `done_reason`, `prompt_eval_count`, and `eval_count`. There is no normalized refusal signal, so refusal rate remains unavailable when the response does not provide one.
- Provider schema compatibility has **not** been confirmed by live endpoint calls. The existing `pulse-output-v1` JSON Schema is sent unchanged; the existing schema and complete validator remain authoritative. No provider-specific weakening or alternate output schema was added.
- Mocked HTTP tests cover request construction and response normalization only. They are not evidence that a provider accepts the exact schema or meets model-quality thresholds.

### Privacy, retention, and residency

- **Gemini unpaid service:** Google's current additional terms say unpaid Gemini API content and generated responses may be used to improve/develop Google products and machine-learning technologies, and human reviewers may process inputs/outputs. The terms say not to submit sensitive, confidential, or personal information. No exact retention duration or region pin was established from the reviewed unpaid-service terms. This is acceptable only for the existing synthetic fixtures.
- **Groq Cloud:** The current Services Agreement and DPA are published. The DPA allows processing in the United States and other countries where Groq or subprocessors operate. It states retention for the period needed for processing; on termination, deletion may take up to 180 days, with legal and backup exceptions. Account-specific acceptance, service plan, and any regional configuration were not verified. Do not infer ZDR or a region guarantee.
- **Ollama local:** Ollama's local FAQ says prompts/data are not sent to Ollama when running locally. The benchmark URL is fixed to loopback. Cloud use is prohibited; the cloud FAQ is not a basis for treating cloud models as local.
- None of these reviews authorizes production/customer data. No provider DPA, ZDR, retention, or regional guarantee is inferred beyond the cited documentation.

## Zero-cost gates

`BENCHMARK_ZERO_COST` must be exactly `true`; missing, empty, false, or any other value blocks execution in both the CLI and runner. A hosted route additionally requires:

- The API key to be provided through the process environment only.
- An exact model ID in `BENCHMARK_<PROVIDER>_QUOTA_CONFIRMED_MODEL`.
- `BENCHMARK_<PROVIDER>_BILLING_DISABLED=true`.
- A non-secret evidence reference in `BENCHMARK_<PROVIDER>_QUOTA_EVIDENCE_REF`.

The benchmark does not inspect provider account balances. These environment fields represent an explicit operator/founder confirmation, not automated proof. An HTTP success is not recorded as proof of free usage. A `429` or any provider error stops the run; there is no retry or paid-model fallback.

The local route requires `BENCHMARK_OLLAMA_LOCAL_ONLY_CONFIRMED=true`, an exact `BENCHMARK_OLLAMA_LOCAL_ONLY_CONFIRMED_MODEL`, and a local-only evidence reference. `gpt-oss:20b-cloud` and other cloud-marked names are rejected.

## Benchmark protocol

- Input is only `campaign-pulse-golden.json` (`stage-2-golden-v1`, 37 synthetic fixtures).
- Each request is built through `buildAiPulseContext` and `buildPulsePrompt`; the prompt is versioned `pulse-prompt-v1`. The adapter sends the existing `pulse-output-v1` JSON Schema. `scoreEvaluationCandidate` uses the full existing validator before reporting persistence eligibility.
- Requests are sequential (concurrency 1), separated by at least 8 seconds, capped at 20 seconds, and make zero automatic retries. A provider error stops the run.
- A response is checkpointed after each fixture. Checkpoints and JSON reports are written under `~/.isha-b1/benchmarks` by default, outside the repository. Checkpoint identity includes the validator hash, so validator changes cannot reuse earlier results. Checkpoints contain fixture IDs, aggregate candidate scores, response metadata, hashes, and attempt-level failure history only—never raw prompts, provider responses, API keys, or raw provider errors. A failed fixture may be retried on resume; a successful fixture is skipped. Failed-attempt history is retained in reports after a later success, while fixture scores remain one latest result per fixture and do not inflate human-review sample counts.
- The report includes dataset/prompt/schema/validator SHA-256 values, provider/model, adapter version, sampling settings, attempts, attempt-numbered errors, token use if returned (with separate input/output token sample counts), latency samples and denominators, and quota evidence reference. Cost is `null` because the provider response does not establish actual billed cost.
- Metric percentages use their evaluated samples as denominator. Missing measurements are `null`; p95 latency is `null` below 20 response samples. Human Severity 0/1/2 results and the locked release-gate results remain `NOT_MEASURED` until actual model responses and real human reviews exist.

## Implementation verification

The Stage 8 harness and mocked adapter tests are implemented. The final local verification run produced:

- `npm run lint` — exit 0.
- `npm run typecheck` — exit 0 (web and worker).
- `npm run test -w @isha/worker` — exit 0, 68/68 tests passed.
- `npm run build` — exit 0 (web production build).
- `npm run evaluate -w @isha/worker` — exit 0; 37/37 deterministic mock candidates accepted by the complete validator and 11/11 targeted negative mutations rejected.
- `npm run benchmark -w @isha/worker` — exit 0 in preflight-only mode; report status `blocked`, 0 attempts, and no network access.

These results verify local code paths and mock transport behavior only. They are not real model quality, latency, refusal, quota, or billing measurements.
The benchmark runner independently revalidates the current zero-cost, model, quota-evidence, and billing/local-only gates before invoking an injected provider; its regression test confirms a failed gate produces zero provider calls.

### Human-review record format

No human review scores have been created. For later genuine reviews, preserve one record per fixture/reviewer/dimension with:

```json
{
  "fixtureId": "PULSE_FIXTURE_001",
  "providerId": "provider-id",
  "modelId": "exact-model-id",
  "reviewerId": "approved-reviewer-id",
  "dimension": "finding_selection",
  "severity": 0,
  "reason": "Written rationale grounded in the fixture's deterministic source facts.",
  "adjudication": null
}
```

Use the locked Stage 7 dimensions and severity definitions. Keep independent reviewer entries; if reviewers disagree, preserve both and add adjudication with the final severity and rationale rather than averaging scores. The example is a shape only, not a score.

## Actual Stage 8 status

- Real provider requests: **0**.
- Benchmark CLI attempted provider requests: **0**; latest preflight result was **blocked**.
- Account free quota / billing confirmation: **NOT VERIFIED**.
- Local Ollama execution: **NOT VERIFIED**.
- Human-reviewed samples: **0 / 50 required**.
- Model-quality release gates: **NOT MEASURED**.
- Stage 8 acceptance and provider selection: **NOT COMPLETE**.
- Stage 9 worker integration, budget persistence, shadow mode, and Stage 10 database/UI integration remain deferred.

## Official sources checked 2026-12-18

### Google

- [Gemini models](https://ai.google.dev/gemini-api/docs/models)
- [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output)
- [Gemini GenerateContent API reference](https://ai.google.dev/api/generate-content)
- [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing)
- [Gemini rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)
- [Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms)

### Groq

- [Groq supported models and pricing](https://console.groq.com/docs/models)
- [GPT-OSS 20B model page](https://console.groq.com/docs/model/openai/gpt-oss-20b)
- [Structured Outputs](https://console.groq.com/docs/structured-outputs)
- [Rate limits](https://console.groq.com/docs/rate-limits)
- [Services Agreement](https://console.groq.com/docs/legal/services-agreement)
- [Customer Data Processing Addendum](https://console.groq.com/docs/legal/customer-data-processing-addendum)
- [Privacy Policy](https://groq.com/privacy-policy)

### Ollama and OpenAI

- [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs)
- [Ollama local FAQ](https://docs.ollama.com/faq)
- [Ollama cloud FAQ](https://docs.ollama.com/cloud/faq)
- [Ollama cloud models](https://docs.ollama.com/cloud/models)
- [Ollama `gpt-oss` model library](https://ollama.com/library/gpt-oss)
- [OpenAI API pricing](https://platform.openai.com/docs/pricing)
