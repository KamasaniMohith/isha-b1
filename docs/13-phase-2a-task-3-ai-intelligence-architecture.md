# ISHA-B1 | Phase 2A Task 3: Campaign Pulse AI Intelligence Architecture

18 December 2026 · Revised Architecture Design & Repository Verification Baseline

> **Document status:** Stages 1–7 are complete. **Stage 8 benchmark infrastructure is implemented; real-provider benchmarking and Stage 8 acceptance remain incomplete.** Stages 9–10 are not started.
>
> **Status labels used throughout this document:**
> - **[Verified Existing]** — Directly observed in repository files, migrations, tests, and schemas on branch `phase-1b-agency-operations`.
> - **[Proposed Design]** — Planned Task 3 architecture; not yet implemented.
> - **[Unverified Assumption]** — External dependency, pricing, capability, legal/backup policy, or vendor claim requiring verification before implementation.
> - **[Founder Approval Required]** — Unresolved product, privacy, budget, retention, or release-gate decision requiring explicit founder sign-off.

---

## 1. Executive summary

ISHA-B1 currently has a deterministic, tenant-isolated Campaign Pulse execution foundation in `supabase/migrations/20261217093631_agent_execution_foundation.sql` and `apps/worker/` (**[Verified Existing]**). That worker claims queued `agent_runs` under a least-privilege PostgreSQL role (`isha_agent_worker`), computes deterministic campaign progress and evidence IDs via `@isha/agency-domain`, and persists a strict JSON result with `provider_id = "deterministic"`, `model_id = "none"`, and `explanation_status = "not_generated"`. The web Command Center is not yet wired to `create_agent_run`, and its `Delegate` action remains disabled (**[Verified Existing]**).

This revised document defines the architecture for **Phase 2A Task 3: Campaign Pulse Intelligence** (**[Proposed Design]**), incorporating consolidated architecture-review decisions:

1. **Deterministic metrics and rendering remain the single source of truth.** AI never calculates counts, dates, or flags. All numbers, dates, and operational facts displayed to users are rendered deterministically from `@isha/agency-domain` source data.
2. **Structured, evidence-bound AI contract (no regex truth claims).** AI outputs closed enums (`finding_type`, `priority`, `reason_code`, `deprioritized_reason_code`, `permitted_action_type`) validated against an explicit compatibility matrix and bound to valid evidence handles (`EVIDENCE_XXX` / `CAMPAIGN_001`). Every deterministic attention flag must be represented or explicitly deprioritized using an approved code. The `pulse-output-v1` schema retains an extensible `optional_commentary` field, **disabled by default (`null`) in the initial release** so operators see structured findings and deterministic rendering without generated free-text commentary.
3. **Privacy-by-construction context boundary.** A dedicated AI Context Builder strips all raw database UUIDs, user/creator PII, finance/contract records, `campaign.name`, `request_text`, and raw `deliverable.kind`/`platform` strings, mapping records to opaque handles (`EVIDENCE_001..N`) maintained solely inside ISHA-B1.
4. **Decoupled, idempotent persistence & atomic budget accounting.** Budget reservations use unique `(run_id, attempt_no)` identity, separate `not_sent` / `settled_known` / `settled_unknown` / `reconciled_known` outcomes (never auto-refunding unknown outcomes), support once-only late reconciliation against the original agency usage window, and allow post-lease settlement by valid `reservation_id`. Assessment recording (`record_agent_ai_assessment`) and `complete_agent_run` remain separate idempotent operations so AI persistence failures never block deterministic completion, and retries reuse already-recorded validated assessments.
5. **Immutable metadata separated from purgeable payloads.** Operational, audit, and cost metadata live in an immutable table (`agent_ai_assessment_metadata`), while purgeable content payloads (`agent_ai_assessment_payloads`) can be removed only by a dedicated privileged retention role (`isha_retention_admin`) respecting legal holds and writing an immutable purge audit trail. Agency offboarding erasure and metadata de-identification (removing all directly identifying foreign keys via a separate de-identified cost ledger, without falsely claiming mathematical anonymity) are handled as explicit privileged operations rather than mutating ordinary metadata.
6. **Strict shadow-mode database isolation.** Unvalidated AI output is never persisted to any payload or customer-readable table. Ordinary `authenticated` workspace roles have zero `SELECT` access to shadow tables; internal review uses an explicitly restricted database role.
7. **Simple, fail-safe runtime controls.** One primary provider after fixed-threshold benchmarking, one bounded workflow, a process-local provider-level circuit breaker (separating `429` rate limits and `401`/`403` config hard stops from `5xx`/timeouts and excluding validation failures), kill switch, and deterministic fallback everywhere.

---

## 2. Scope and non-goals

### 2.1 In scope (Task 3) **[Proposed Design]**

- Advisory AI prioritization for a single bounded workflow (`campaign-pulse`) using a single production provider selected after benchmarking.
- Minimal AI Context Builder with strict field allow-listing and opaque handle mapping (`EVIDENCE_XXX`, `CAMPAIGN_001`).
- Versioned structured output schema with closed enums, compatibility-matrix validation, evidence-handle binding, deterministic flag coverage/deprioritization, and an extensible `optional_commentary` field disabled (`null`) by default in the first release.
- Deterministic fallback renderer and deterministic rendering of all source numbers, dates, and operational facts.
- Thin provider adapter inside the Node.js worker with mock provider, `AbortSignal` cancellation, bounded retries, process-local circuit breaker, and kill switch.
- Atomic per-agency budget reservation and idempotent post-lease-safe accounting/settlement.
- Separate immutable assessment metadata, purgeable payload storage, retention purge role/audit trail, legal-hold enforcement, and shadow-mode DB isolation.
- Locked evaluation rubric, golden fixtures, benchmark harness, and shadow-mode validation before any customer-facing UI integration.

### 2.2 Explicit non-goals (deferred beyond Task 3)

- **No autonomous operations:** AI never creates, modifies, or deletes campaigns, deliverables, tasks, exceptions, or approvals.
- **No live outreach or external communication:** Phase 1C remains strictly manual and simulated; Task 3 introduces no AI-generated outreach copy or external message delivery.
- **No finance or contract exposure:** `campaign_budgets`, `creator_rates`, `assignment_terms`, and contract documents remain excluded from the worker and LLM context.
- **No multi-agent orchestration, RAG, persistent memory, tool calling, or conversation history.**
- **No distributed/database circuit-breaker infrastructure:** Process-local provider-level breaker only until deployment scale justifies distributed state.
- **No document/PDF/CSV parsing** and **no arbitrary natural-language workflow routing** from `request_text`.

---

## 3. Verified current architecture

All items in this section were independently verified against repository files on branch `phase-1b-agency-operations`.

### 3.1 Command Center & web UI **[Verified Existing]**

- `apps/web/src/app/workspaces/[agencyId]/command-center/page.tsx`: Server component loads workspace membership (`getWorkspace`), workspace list (`getWorkspaces`), and non-archived campaigns (`getCampaignContext`), passing `contexts` to `<CommandCenter />`. No query or RPC touches `agent_runs`, `agent_run_events`, or `create_agent_run`.
- `apps/web/src/modules/operations/command-center.tsx`: Renders `<Composer />`, an empty state (`"No executions yet. Findings, deliverables and evidence will appear here when execution is connected."`), Context panel, and History tab (`runs` defaults to `[]`). Retry and approval action buttons in `ExecutionPresentation` are `disabled`.
- `apps/web/src/modules/operations/composer.tsx`: Both `Delegate` and `Attach` buttons are hardcoded `disabled`. Displays `"Live AI execution and attachments are not connected yet."` (or `"Sample interface. Execution and attachments are unavailable."` in preview mode). `<Composer compact />` is also rendered on Operations HQ (`apps/web/src/modules/operations/overview.tsx`) with the same disabled controls.
- Repository-wide search confirms `create_agent_run` appears only in `supabase/migrations/20261217093631_agent_execution_foundation.sql` and `apps/worker/test/integration.local.mjs`, with **zero references in `apps/web/`**.

**Implications for future UI integration:**
1. `getCampaignContext` (`apps/web/src/modules/agency/queries.ts`) filters only `.neq("status", "archived")`, returning `draft` and `completed` campaigns that `create_agent_run` rejects (`23503`).
2. `CommandCenter` defaults `context` to `"all"`, whereas `create_agent_run` requires a single `p_campaign_id uuid`.
3. `CommandCenterPage` permits workspace `viewer` members, whereas `create_agent_run` enforces `isha_private.lock_operations_access(p_agency_id)` (`owner`, `admin`, `manager` only).

### 3.2 Worker & database execution foundation **[Verified Existing]**

- **Migration (`supabase/migrations/20261217093631_agent_execution_foundation.sql`):**
  - Creates login role `isha_agent_worker` (`NOINHERIT`, `NOBYPASSRLS`, no superuser/createdb/createrole/replication, no password in SQL, `REVOKE ALL` on all public tables, sequences, and functions).
  - Grants `EXECUTE` on only four `SECURITY DEFINER` RPCs (pinned `search_path = ''`, verified by `isha_private.require_agent_worker()` checking `session_user <> 'isha_agent_worker'`): `claim_agent_run(integer)`, `read_agent_run(uuid, uuid)`, `complete_agent_run(uuid, uuid, jsonb, text, text, text)`, and `fail_agent_run(uuid, uuid, public.agent_run_failure_code, boolean)`.
  - Grants `EXECUTE` on `public.create_agent_run(uuid, uuid, uuid, text)` only to `authenticated`.
  - Grants `SELECT` on `public.agent_runs` and `public.agent_run_events` to `authenticated` with RLS `isha_private.workspace_role(agency_id) is not null` (readable by all active members, including `viewer`).
  - `claim_agent_run` enforces `p_lease_seconds between 1 and 300`; no lease-renewal RPC exists; no cancellation state exists (`queued | running | completed | failed`).
  - `complete_agent_run` validates top-level keys (`summary`, `finding_keys`, `facts`), `finding_keys` (`overdue`, `upcoming`, `attention`), size `<= 65536` bytes, and `isha_private.contains_agent_reasoning(p_result)` rejecting nested keys named `reasoning`, `chain_of_thought`, or `analysis`.
  - `fail_agent_run` permits `p_retry = true` only for `provider_unavailable` and `worker_error` when `attempt_count < 3` (DB backoff `least(30, attempt_count * 5)` seconds). `invalid_provider_output` is non-retryable in SQL.
- **Node.js worker (`apps/worker/src/`):**
  - `config.ts`: Enforces `isha_agent_worker` username, requires verified TLS outside loopback development, bounds `WORKER_PROCESSING_TIMEOUT_MS` (`1_000..240_000`, default `120_000`), `WORKER_MAX_ATTEMPTS` (`1..3`, default `3`), and derives `leaseSeconds = Math.ceil(processingTimeoutMs / 1_000) + 20` (default `140`, max `260`).
  - `database.ts`: Verifies `current_user === "isha_agent_worker" && session_user === "isha_agent_worker"` at startup; `statement_timeout = 10_000`.
  - `processor.ts`: Polls one run at a time; `withTimeout` uses `Promise.race` **without** passing an `AbortSignal` into `executor`, and `main.ts` `shutdown.signal` stops only the polling loop.
  - `claim_agent_run` does not check `lock_agent_run_context` at claim time; membership revocation or campaign closure while queued is detected in `read_agent_run` (`42501`) and mapped to `membership_revoked` / `campaign_unavailable`.

### 3.3 Deterministic Campaign Pulse & documentation consistency **[Verified Existing]**

- `packages/agency-domain/src/index.ts` defines `localDate`, `isActiveCampaign`, `isRosterMember`, `campaignProgress`, `campaignProgressWithEvidence`, and `workspaceMetrics`. Re-exported by `apps/web/src/modules/agency/metrics.ts`; consumed by `apps/worker/src/campaign-pulse.ts`.
- **Upcoming boundary:** `datePlusDays(today, 6)` with `due_on >= today && due_on <= soon` includes **today through today + 6 calendar days (7 calendar dates total); today + 7 is excluded**. Campaign-end attention uses the same window. Verified by `apps/web/src/modules/agency/metrics.test.ts` and `apps/worker/test/worker.test.mjs`.
- **Documentation inconsistency (preserved untouched):** `docs/10-phase-1b-agency-operations.md` (line 50) states *"today through today plus seven calendar days, inclusive"*, whereas `docs/12-phase-2a-agent-execution.md` (line 67) and `@isha/agency-domain` implement today through today + 6 calendar days. Historical Phase 1B documentation is left unmodified.

### 3.4 Current worker context, privacy, outreach & provider status **[Verified Existing]**

- `read_agent_run` returns `run_id`, `agency_id`, `actor_id`, `campaign_id`, `request_text` (SQL check `1..2000` chars; `apps/worker/src/context.ts` accepts `1..4000`), `as_of`, `timezone`, `campaign` (`name`, `status`, `ends_on`, `creator_target`, `deliverable_target`), `assignment_statuses` (status strings only), and `deliverables` (`id`, `kind`, `platform`, `due_on`, `status`).
- Excluded from worker context: all finance tables (`campaign_budgets`, `creator_rates`, `assignment_terms`), `clients`, `creators`, `creator_handles`, `campaigns.brief`, `campaigns.objectives`, `deliverables.description`, and `outreach_*` tables.
- `executeCampaignPulse` currently ignores `request_text`, `campaign.name`, `deliverable.kind`, and `deliverable.platform` (`apps/worker/test/worker.test.mjs`).
- **Outreach (Phase 1C):** `supabase/migrations/20261216103247_outreach_operations.sql` and `apps/web/src/modules/outreach/actions.ts` enforce strictly manual drafts, separate `decide_outreach_message` and `simulate_outreach_send` actions, zero external network delivery, and zero `isha_agent_worker` grants.
- **LLM provider:** Zero LLM SDKs, credentials, or adapters exist in the repository.

---

## 4. Current execution and data flow

```mermaid
flowchart LR
  subgraph Web["apps/web (Not Connected)"]
    UI["Command Center Composer\n(Delegate button disabled)"]
  end

  subgraph DB["Supabase PostgreSQL"]
    CreateRPC["create_agent_run\n(authenticated only)"]
    Runs[("agent_runs\nRLS: all members SELECT")]
    Events[("agent_run_events\nappend-only")]
    WorkerRPCs["claim / read / complete / fail\n(isha_agent_worker only)"]
  end

  subgraph Worker["apps/worker (@isha/worker)"]
    Loop["runWorker poll loop\n(1 claim at a time)"]
    Pulse["executeCampaignPulse\n(@isha/agency-domain)"]
  end

  UI -. "Not wired" .-> CreateRPC
  CreateRPC --> Runs
  CreateRPC --> Events
  Loop -->|"claim_agent_run / read_agent_run"| WorkerRPCs
  WorkerRPCs --> Runs
  WorkerRPCs --> Pulse
  Pulse -->|"complete_agent_run\n(deterministic, model='none')"| WorkerRPCs
```

**[Verified Existing]** `agent_runs` are created only by `authenticated` non-viewer members via `create_agent_run` (currently exercised only in DB/integration tests). The worker claims one run at a time, loads scoped context via `read_agent_run`, computes deterministic metrics and deliverable IDs, and completes `agent_runs` with `provider_id = "deterministic"`.

---

## 5. Proposed AI architecture

**[Proposed Design]** Task 3 inserts a strictly gated, fail-safe advisory pipeline between deterministic computation and `complete_agent_run`. Assessment persistence, budget settlement, and run completion are decoupled so deterministic Pulse execution always succeeds when the campaign and membership are valid.

```mermaid
flowchart TD
  Claim["1. Claim & read context\n(claim_agent_run + read_agent_run)"]
  Det["2. Deterministic Pulse Engine\n(@isha/agency-domain facts & evidence IDs)"]
  Reuse{"3. Retry reuse check\nValid succeeded assessment\nfor (run_id, context_hash)?"}
  Gate{"4. Operational Guards\nKill switch? Circuit open?\nRemaining lease >= min?"}
  Reserve["5. Atomic Budget Reserve\nreserve_agency_ai_budget\nkey: (run_id, attempt_no)"]
  Ctx["6. AI Context Builder\nStrict allow-list, no raw IDs,\nEVIDENCE_001..N + CAMPAIGN_001"]
  LLM["7. Provider Adapter\nSingle structured JSON call\nAbortSignal.any + 429 Retry-After"]
  Val["8. Evidence & Completeness Validators\nClosed enums + handles + flags covered\n+ optional commentary hygiene"]
  Settle["9. Idempotent Budget Settlement\nsettle_agency_ai_budget\n(not_sent | settled_known | settled_unknown | reconciled_known)"]
  Record["10. Fenced Assessment Record\nrecord_agent_ai_assessment\n(valid metadata + payload or metadata-only failure)"]
  Fallback["11. Deterministic Fallback Renderer\nRender deterministic facts/priorities"]
  Complete["12. Independent Run Completion\ncomplete_agent_run (fenced by lease_token)"]

  Claim --> Det --> Reuse
  Reuse -->|"Existing succeeded assessment"| Complete
  Reuse -->|"None"| Gate
  Gate -->|"Bypass / Blocked"| Fallback --> Complete
  Gate -->|"Allowed"| Ctx --> Reserve
  Reserve -->|"Over budget"| Fallback --> Complete
  Reserve -->|"Reserved"| LLM
  LLM -->|"Provider/Timeout/401/403/429"| Settle --> Record --> Fallback --> Complete
  LLM -->|"JSON candidate"| Val
  Val -->|"Valid"| Settle --> Record --> Complete
  Val -->|"Invalid (prose discarded)"| Settle --> Record --> Fallback --> Complete
```

### Key architectural invariants

1. **Deterministic first, always:** `Det` runs before any AI guard or budget reservation. Invalid membership, closed campaign, or invalid timezone fails deterministically with zero LLM spend.
2. **Deterministic source rendering:** All numbers, dates, status counts, and deliverable links shown in any UI or report are rendered deterministically from `PulseResult.facts` and `EvidenceMap`—never copied from unverified AI prose.
3. **Decoupled assessment recording and run completion:** Assessment persistence (`record_agent_ai_assessment`) and `complete_agent_run` are separate idempotent RPCs. If recording fails (non-fencing error), `complete_agent_run` still completes deterministically. If recording succeeds and `complete_agent_run` fails transiently, a retry reuses the recorded assessment via `(run_id, context_hash)` without a second LLM call.
4. **Budget reservation before external call, settlement even after lease expiry:** External HTTP dispatch occurs only after atomic DB reservation (`(run_id, attempt_no)`), and settlement (`settle_agency_ai_budget`) remains idempotent and callable after lease expiry by valid `reservation_id`.

---

## 6. Component responsibilities

| Component | Proposed Module | Responsibility | Authority / Limits |
| --- | --- | --- | --- |
| **Deterministic Pulse Engine** | `packages/agency-domain` + `apps/worker/src/campaign-pulse.ts` | Computes `localDate`, `counts`, `attention` flags, overdue & upcoming deliverable IDs | Single source of truth for all numbers, dates, and statuses |
| **AI Context Builder** | `apps/worker/src/ai/context-builder.ts` **[Proposed Design]** | Produces `AiPulseInput` (`pulse-input-v1`) and internal `EvidenceMap` | Strips UUIDs, PII, `campaign.name`, `request_text`, raw `kind`/`platform`, finance |
| **Structured Output & Validators** | `apps/worker/src/ai/schema.ts` & `validator.ts` **[Proposed Design]** | Validates closed enums, handle references, flag coverage/deprioritization, and commentary hygiene | Rejects ungrounded handles or omitted flags; never claims regex proves semantic truth |
| **Deterministic Fallback Renderer** | `apps/worker/src/ai/fallback-renderer.ts` **[Verified Existing]** | Renders deterministic `PulseResult` summary + deterministic action templates from `@isha/agency-domain` | Guarantees 100% availability when AI is disabled, blocked, or invalid |
| **Operational Guard & Circuit Breaker** | `apps/worker/src/ai/guard.ts` & `circuit-breaker.ts` **[Proposed Design]** | Checks kill switch, process-local provider circuit breaker, concurrency cap, and lease budget | Skips LLM call before reservation when disabled or breaker open |
| **Provider Adapter** | `apps/worker/src/ai/provider.ts` + `providers/*` **[Proposed Design]** | Thin structured JSON interface, mock provider, `AbortSignal`, `429` bounded retry, `401`/`403` hard stop | Secrets in worker env only; never logs prompts or responses |
| **Fenced DB Persistence Client** | `apps/worker/src/database.ts` + DB RPCs **[Proposed Design]** | Calls `reserve_agency_ai_budget`, `settle_agency_ai_budget`, `find_valid_ai_assessment`, `record_agent_ai_assessment` | Enforces `isha_agent_worker` identity and fencing rules |
| **Evaluation Harness** | `apps/worker/eval/` or `tests/ai-eval/` **[Proposed Design]** | Benchmarks 30–50 golden anonymized fixtures against locked rubric & thresholds | Offline CI/local only; never touches production customer data |

---

## 7. Context schema and privacy boundaries

### 7.1 Privacy risks in current `read_agent_run` context **[Verified Existing]**

Even though finance tables and creator PII are excluded from `read_agent_run`, four elements in `CampaignPulseContext` carry privacy or untrusted-input risk if sent externally:
1. Raw database UUIDs (`agency_id`, `actor_id`, `run_id`, `campaign_id`, `deliverables[].id`).
2. `campaign.name` (free text, often contains brand/client names).
3. `request_text` (untrusted user input up to 2,000 chars; could contain pasted PII, fees, or prompt injection).
4. `deliverables[].kind` and `deliverables[].platform` (free-text columns `2..80` and `2..40` chars, not enums).

### 7.2 Information boundary: External LLM vs. Internal ISHA-B1

| Data Element | In `read_agent_run`? | Sent to External LLM? | Kept Inside ISHA-B1 Only? | Rationale |
| --- | --- | --- | --- | --- |
| `agency_id`, `actor_id`, `run_id`, `campaign_id` | Yes | **No** (`"CAMPAIGN_001"` only) | **Yes** | Prevents tenant, user, and record ID leakage |
| `deliverables[].id` (UUID) | Yes | **No** (`EVIDENCE_001..N` only) | **Yes** (in `EvidenceMap`) | Prevents raw DB ID leakage while preserving handle resolution |
| `campaign.name` | Yes | **No** | **Yes** | Avoids leaking client/brand identity externally |
| `request_text` | Yes | **No** (Task 3 default) | **Yes** | Eliminates untrusted prompt-injection & pasted-PII risk |
| `deliverables[].kind`, `platform` | Yes | **No** | **Yes** | Free-text columns could carry sensitive names/tags |
| `local_date`, `timezone` | Derived / Yes | **Yes** | Also stored | Needed to contextualize deadlines in agency timezone |
| `campaign.status`, `ends_on`, `creator_target`, `deliverable_target` | Yes | **Yes** (+ derived `days_until_end`) | Also stored | Core non-PII operational campaign parameters |
| `assignment_statuses` | Yes (raw array) | **Yes** (status histogram only) | Raw array internal | Minimum necessary roster counts |
| Deterministic `counts` & `attention` flags | Computed in worker | **Yes** | Source of truth | Pre-computed by `@isha/agency-domain`; AI never recalculates |
| Deliverable items (max 50) | Yes | **Yes, anonymized** (`handle`, `bucket`, `status`, `due_on`, `days_delta`) | Mapped to `deliverable.id` | Evidence-bound prioritization without PII or UUIDs |
| Finance, contracts, creator PII, outreach | No | **No** | Not loaded by worker | Enforced by `isha_agent_worker` RPC boundary |

### 7.3 Strict AI Context Builder schema (`aiPulseInputSchema`) **[Proposed Design — Detailed in Stage 1 Contract]**

See [Stage 1 Context Allow-list and Privacy Contract](14-phase-2a-task-3-stage-1-privacy-contract.md) for the complete field-by-field allow-list, repository exclusion inventory, `EvidenceMap` invariants, security controls, and privacy verification tests.

Constructed **only** after `read_agent_run` verifies active membership/campaign and `@isha/agency-domain` computes `PulseResult`. Deliverables (open non-published, non-cancelled items only) are sorted deterministically by `(bucket_priority, due_on, id)` and assigned `EVIDENCE_001..EVIDENCE_050` (with `evidence_truncated` and `omitted_evidence_count` if `> 50`).

```typescript
// [Proposed Design] pulse-input-v1: strict allow-list, zero raw DB IDs or free text
const aiPulseInputSchema = z.object({
  schema_version: z.literal("pulse-input-v1"),
  campaign_ref: z.literal("CAMPAIGN_001"),
  local_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timezone: z.string().min(1).max(100),
  campaign: z.object({
    status: z.enum(["planning", "sourcing", "recruitment", "production", "review", "publishing", "reporting"]),
    ends_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    days_until_end: z.number().int().nullable(),
    creator_target: z.number().int().nonnegative(),
    deliverable_target: z.number().int().nonnegative(),
  }).strict(),
  counts: z.object({
    roster: z.number().int().nonnegative(),
    confirmed: z.number().int().nonnegative(),
    deliverables: z.number().int().nonnegative(),
    complete: z.number().int().nonnegative(),
    overdue: z.number().int().nonnegative(),
    upcoming: z.number().int().nonnegative(),
  }).strict(),
  assignment_status_counts: z.object({
    shortlisted: z.number().int().nonnegative(),
    invited: z.number().int().nonnegative(),
    confirmed: z.number().int().nonnegative(),
    active: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
    declined: z.number().int().nonnegative(),
    archived: z.number().int().nonnegative(),
  }).strict(),
  deliverable_status_counts: z.object({
    pending: z.number().int().nonnegative(),
    submitted: z.number().int().nonnegative(),
    in_review: z.number().int().nonnegative(),
    revision_requested: z.number().int().nonnegative(),
    approved: z.number().int().nonnegative(),
    published: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
  }).strict(),
  attention_flags: z.array(z.enum([
    "Overdue deliverables",
    "Missing creator assignments",
    "Campaign end date passed",
    "Incomplete deliverables near campaign end",
  ])),
  evidence_items: z.array(z.object({
    handle: z.string().regex(/^EVIDENCE_\d{3}$/),
    bucket: z.enum(["overdue", "upcoming", "open_other"]),
    status: z.enum(["pending", "submitted", "in_review", "revision_requested", "approved"]),
    due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    days_delta: z.number().int(),
  }).strict()).max(50),
  evidence_truncated: z.boolean(),
  omitted_evidence_count: z.number().int().nonnegative(),
}).strict();
```

Internal `EvidenceMap` (stored inside ISHA-B1 only):
`{ campaign_ref: { entity_type: "campaign", entity_id: campaign_id }, items: Record<Handle, { entity_type: "deliverable", entity_id: string, bucket: "overdue" | "upcoming" | "open_other" }> }`.

---

## 8. Provider adapter and selection strategy

### 8.1 Thin provider-independent interface **[Proposed Design]**

Placed initially in `apps/worker/src/ai/` with a deterministic `MockStructuredLlmProvider` for unit and integration tests (keeping `apps/web` free of LLM packages and API keys):

```typescript
export interface StructuredLlmRequest<TOutput> {
  workflowId: "campaign-pulse";
  promptVersion: string;
  schemaVersion: string;
  systemPrompt: string;
  userPayload: string; // canonical JSON of AiPulseInput
  jsonSchema: Record<string, unknown>;
  outputSchema: z.ZodType<TOutput>;
  maxOutputTokens: number; // e.g. 500
  temperature: 0;
  timeoutMs: number;
  signal: AbortSignal;
}

export type ProviderCallOutcome<TOutput> =
  | {
      outcome: "ok";
      providerId: string;
      modelId: string;
      parsed: TOutput;
      finishReason: "stop" | "length" | "content_filter" | "other";
      usage: { inputTokens: number; outputTokens: number };
      latencyMs: number;
    }
  | {
      outcome: "provider_error";
      providerId: string;
      modelId: string;
      errorClass: "rate_limited" | "auth_config" | "transient_5xx" | "timeout_or_abort" | "invalid_json";
      httpStatus?: number;
      retryAfterMs?: number;
      latencyMs: number;
      usageKnown: boolean; // false for timeout/abort/network drop -> triggers settled_unknown
      usage?: { inputTokens: number; outputTokens: number };
    };
```

### 8.2 Provider selection & unverified vendor dependencies **[Proposed Design / Unverified Assumption]**

- **Single primary production provider initially:** Select **one** primary provider and pinned model ID only after completing Stage 8 benchmarking on the locked Stage 7 rubric and 30–50 fixture set. No runtime multi-provider fallback is included in Task 3.
- **Unverified assumptions requiring vendor verification in Stage 8:** Current provider API pricing, strict JSON Schema enforcement fidelity, regional data residency, zero-data-retention (ZDR) / no-training contractual guarantees, and DPA compliance are **not verified** in this document and must be verified against current vendor legal/API documentation before sending any non-synthetic data.

### 8.3 Request classification & retry discipline

- **Timeout / network error / persistent `5xx` (`500`/`502`/`503`/`504`):** Count toward the process-local circuit breaker. No automatic multi-attempt job re-queue once deterministic Pulse facts exist; fall back deterministically (and mark `usageKnown: false` -> `settled_unknown` if the HTTP request was already dispatched and outcome is unknown).
- **HTTP `429` (Rate Limit):** Handled **separately** from outage circuit tripping. Perform at most **1 bounded retry** within the remaining AI stage budget, respecting `Retry-After` only if `retryAfterMs <= remainingAiBudgetMs - MIN_CALL_MS`; otherwise skip retry and fall back deterministically.
- **HTTP `401` / `403` / invalid model configuration:** Treated as **hard-stop configuration errors**—never retry, emit an urgent operational `error` log/alert, disable/bypass AI calls for the process (or trip config hard-stop flag until redeployed/fixed), and fall back deterministically.
- **Malformed JSON / schema / validator rejection:** Do **not** count toward provider outage circuit breaking; discard invalid prose and fall back deterministically.

---

## 9. Structured output and claim validation

### 9.1 Structured, evidence-bound output contract (`aiPulseOutputSchema`) **[Proposed Design]**

Instead of generating prose containing numbers and dates and trying to verify them with regex, **all operational facts, counts, dates, and action labels are rendered deterministically from `@isha/agency-domain` source data and closed enums**:

```typescript
const findingTypeSchema = z.enum([
  "overdue_deliverables",
  "upcoming_deadlines",
  "roster_gap",
  "campaign_end_elapsed",
  "near_end_incomplete",
  "on_track",
]);

const priorityLevelSchema = z.enum(["critical", "high", "medium", "low"]);

const reasonCodeSchema = z.enum([
  "past_due_open_work",
  "due_within_7_calendar_days",
  "roster_below_target",
  "campaign_end_date_passed",
  "incomplete_work_near_campaign_end",
  "all_tracked_metrics_healthy",
]);

const deprioritizedReasonCodeSchema = z.enum([
  "superseded_by_higher_severity_risk",
  "single_low_urgency_item",
  "already_pending_final_publication",
]);

const permittedActionTypeSchema = z.enum([
  "review_overdue_deliverables",
  "follow_up_creator_manually",
  "complete_pending_reviews",
  "assign_missing_creators",
  "monitor_upcoming_deadlines",
  "escalate_campaign_timeline",
  "maintain_current_cadence",
]);

const deterministicAttentionFlagSchema = z.enum([
  "Overdue deliverables",
  "Missing creator assignments",
  "Campaign end date passed",
  "Incomplete deliverables near campaign end",
]);

export const aiPulseOutputSchema = z.object({
  schema_version: z.literal("pulse-output-v1"),
  overall_priority: priorityLevelSchema,
  findings: z.array(z.object({
    rank: z.number().int().min(1).max(5),
    finding_type: findingTypeSchema,
    priority: priorityLevelSchema,
    reason_code: reasonCodeSchema,
    permitted_action_type: permittedActionTypeSchema,
    evidence_handles: z.array(
      z.string().regex(/^(CAMPAIGN_001|EVIDENCE_(00[1-9]|0[1-4][0-9]|050))$/),
    ).min(1).max(10),
  }).strict()).min(1).max(5),
  deprioritized_flags: z.array(z.object({
    flag: deterministicAttentionFlagSchema,
    deprioritized_reason_code: deprioritizedReasonCodeSchema,
  }).strict()).max(4),
  optional_commentary: z.string().min(1).max(240).nullable(),
}).strict();
```

### 9.2 Deterministic rendering & commentary default (`optional_commentary` disabled in first release)

- **First-release default (`optional_commentary = null`):**
  - The initial Task 3 release **disables generated free-text commentary**. Prompts instruct the model to return `optional_commentary: null`, and the validator rejects any non-null `optional_commentary` while the commentary feature flag is disabled (`false` by default).
  - `optional_commentary` remains in `aiPulseOutputSchema` as a nullable extensible slot (`z.string().min(1).max(240).nullable()`) so future releases can evaluate enabling it without breaking schema compatibility.
- **Deterministic rendering (`PulseResult` / future UI):**
  - Numbers (`overdue`, `upcoming`, `roster`, `confirmed`, `complete`, `deliverables`, `days_delta`), dates (`local_date`, `due_on`, `ends_on`), and clickable deliverable links are rendered **solely** from `@isha/agency-domain` facts and internal `EvidenceMap` resolution—never from AI text.
  - Finding titles and action buttons are mapped deterministically from `(finding_type, reason_code, permitted_action_type)` via a fixed UI/renderer dictionary.
  - Per `charles-design-laws` (Cognitive load, Law of Prägnanz, One primary action) and `charles-design-principles`: operators see ranked structured priorities with deterministic counts and resolved deliverable names/links rather than opaque handles or unverified prose.
- **Constraints retained if commentary is ever enabled in a future release:**
  - Any future activation of `optional_commentary` must render it in a visually separate block explicitly labelled **"Unverified AI commentary"** and must first pass the retained human evaluation rubric and misleading-commentary release gate (Section 14.3).
  - **Explicit caveat:** Lightweight automated hygiene checks (max 240 chars, no control chars, no raw UUIDs, URLs, emails, or currency markers `$`/`USD`/`EUR`, and recursive rejection of `reasoning`/`chain_of_thought`/`analysis` keys) are **sanitization guards only**. **Neither regex checks nor prompt instructions can guarantee semantic truth** of free-text commentary.

### 9.3 Enum compatibility matrix & deterministic validators **[Proposed Design]**

An AI candidate passes validation **only if all 6 deterministic checks succeed**:
1. **Schema, commentary-default & forbidden-key check:** Passes `aiPulseOutputSchema.parse(...)`, total JSON size `<= 16 KB`, `finishReason === "stop"`, recursive forbidden-key check (`reasoning`, `chain_of_thought`, `analysis`), and `optional_commentary === null` (while commentary is disabled in first-release config).
2. **Enum compatibility matrix (`finding_type` -> `reason_code` -> `permitted_action_type`):** Each finding must satisfy **both** compatibility mappings below; individually valid enum values in an incompatible combination are rejected deterministically before persistence:

| `finding_type` | Allowed `reason_code` | Allowed `permitted_action_type` |
| --- | --- | --- |
| `overdue_deliverables` | `past_due_open_work` | `review_overdue_deliverables`, `follow_up_creator_manually`, `complete_pending_reviews` |
| `upcoming_deadlines` | `due_within_7_calendar_days` | `monitor_upcoming_deadlines`, `follow_up_creator_manually`, `complete_pending_reviews` |
| `roster_gap` | `roster_below_target` | `assign_missing_creators` |
| `campaign_end_elapsed` | `campaign_end_date_passed` | `escalate_campaign_timeline`, `review_overdue_deliverables`, `complete_pending_reviews` |
| `near_end_incomplete` | `incomplete_work_near_campaign_end` | `escalate_campaign_timeline`, `follow_up_creator_manually`, `complete_pending_reviews` |
| `on_track` | `all_tracked_metrics_healthy` | `maintain_current_cadence` |

3. **Evidence handle integrity:** Every handle in `findings[].evidence_handles` exists in `EvidenceMap` (no duplicates within a finding). Deliverable-scoped finding types (`overdue_deliverables`, `upcoming_deadlines`, `near_end_incomplete` when open deliverables exist) must cite at least one valid `EVIDENCE_XXX` handle from the corresponding bucket (`overdue` / `upcoming` / open). `roster_gap`, `campaign_end_elapsed`, and `on_track` may cite `CAMPAIGN_001`.
4. **Source consistency, deterministic priority ordering & tie-breaking:**
   - `overdue_deliverables` is valid only when `counts.overdue > 0`.
   - `upcoming_deadlines` is valid only when `counts.upcoming > 0`.
   - `roster_gap` is valid only when `attention_flags` includes `"Missing creator assignments"`.
   - `campaign_end_elapsed` is valid only when `attention_flags` includes `"Campaign end date passed"`.
   - `near_end_incomplete` is valid only when `attention_flags` includes `"Incomplete deliverables near campaign end"`.
   - `on_track` is valid only when `attention_flags.length === 0 && counts.overdue === 0 && counts.upcoming === 0`, and **cannot** coexist with any other `finding_type` in `findings[]`.
   - **Deterministic priority ordering & tie-breaking (the model must not choose an arbitrary final order):**
     - `findings[].rank` must be strictly sequential `1, 2, ..., findings.length` with zero duplicate ranks and zero duplicate `finding_type` entries.
     - Fixed priority weight: `critical (0) < high (1) < medium (2) < low (3)` (`critical` before `high`, `high` before `medium`, `medium` before `low`).
     - Fixed deterministic `finding_type` tie-break precedence when two findings share the same `priority`:
       `campaign_end_elapsed (0) < overdue_deliverables (1) < near_end_incomplete (2) < roster_gap (3) < upcoming_deadlines (4) < on_track (5)`.
     - For every consecutive pair `(findings[i], findings[i + 1])`, the validator enforces:
       `priorityWeight(findings[i].priority) < priorityWeight(findings[i + 1].priority)` OR (`priorityWeight` equal AND `findingTypePrecedence(findings[i].finding_type) < findingTypePrecedence(findings[i + 1].finding_type)`). Any violation is rejected before persistence.
     - `overall_priority` must equal `findings[0].priority` (top-ranked finding's priority).
   - **Mandatory priority constraints:**
     - When `counts.overdue > 0` or `attention_flags` includes `"Campaign end date passed"`, `overall_priority` **must** be `"critical"` or `"high"` (never `"medium"` or `"low"`), and any `overdue_deliverables` / `campaign_end_elapsed` finding must have `priority` in `["critical", "high"]`.
     - When `attention_flags.length === 0 && counts.overdue === 0 && counts.upcoming > 0`, `overall_priority` **must** be `"medium"` or `"low"` (never `"critical"`).
     - When `attention_flags.length === 0 && counts.overdue === 0 && counts.upcoming === 0`, `overall_priority` **must** be `"low"`, and `findings` must contain only `on_track` with `priority: "low"`.
5. **Critical deterministic flag completeness:** Every flag in `AiPulseInput.attention_flags` must either be represented by its matching `finding_type` in `findings[]` **or** appear in `deprioritized_flags[]` with an approved `deprioritized_reason_code` (and no flag may appear in both or be invented when absent from `attention_flags`).
6. **Commentary hygiene guard (only if commentary is explicitly enabled in a future release and `optional_commentary !== null`):** Length `<= 240`, single-paragraph printable text, no raw UUIDs, URLs, email addresses, or currency symbols/codes.

If **any** check fails, the candidate output is **discarded immediately** (never persisted to any payload or customer-readable table) and the worker falls back deterministically.

---

## 10. AI result persistence, retention and shadow isolation

### 10.1 Separation of immutable metadata and purgeable payloads **[Proposed Design]**

To satisfy **both** genuine audit/cost immutability and enforceable privacy retention/deletion without logical contradiction, assessment persistence is split into three distinct structures in a future Stage 10 migration:

1. **`public.agent_ai_assessment_metadata` (Immutable operational, audit & cost ledger):**
   - `id uuid primary key default gen_random_uuid()`
   - `agency_id uuid not null` (derived strictly from `agent_runs`, never caller-supplied; FK `references public.agencies(id) on delete restrict`)
   - `run_id uuid not null`, `campaign_id uuid not null` (composite FKs `(agency_id, run_id) -> agent_runs(agency_id, id) on delete restrict` and `(agency_id, campaign_id) -> campaigns(agency_id, id) on delete restrict`)
   - `attempt_count integer not null check (attempt_count between 1 and 3)`
   - `reservation_id uuid` (FK `(agency_id, reservation_id) -> agent_ai_budget_reservations(agency_id, id)`)
   - `lease_token uuid not null`
   - `execution_mode text not null check (execution_mode in ('shadow', 'advisory'))`
   - `status text not null check (status in ('succeeded', 'validation_failed', 'provider_error', 'timed_out', 'aborted', 'budget_exceeded', 'circuit_open', 'kill_switch_off', 'config_hard_stop'))`
   - `context_hash text not null check (context_hash ~ '^[0-9a-f]{64}$')`
   - `prompt_version text not null`, `schema_version text not null`
   - `provider_id text not null`, `model_id text not null`
   - `validation_error_code text` (closed error code only, `null` when `status = 'succeeded'`)
   - `input_tokens integer not null default 0`, `output_tokens integer not null default 0`, `latency_ms integer not null default 0`, `estimated_cost_usd numeric(12,6) not null default 0`
   - `fallback_used boolean not null`
   - `retention_policy_version text not null` (e.g. `'ai-retention-v1'`)
   - `payload_expires_at timestamptz not null`
   - `created_at timestamptz not null default clock_timestamp()`
   - Constraints: `unique (agency_id, id)`, `unique (agency_id, run_id, attempt_count)`, and partial unique index **`unique (agency_id, run_id, context_hash) where status = 'succeeded'`** (enables idempotent retry reuse).
   - **Strictly immutable:** `BEFORE UPDATE OR DELETE` trigger unconditionally raises `42501` for **all** ordinary and worker roles. `DELETE` is blocked unless executed inside the dedicated offboarding erasure RPC under `isha_retention_admin` (Section 10.2); `UPDATE` is **never** permitted for any role, preserving ordinary metadata immutability.

2. **`public.agent_ai_assessment_payloads` (Purgeable validated payloads ONLY):**
   - `assessment_id uuid primary key`, `agency_id uuid not null`
   - Composite FK `(agency_id, assessment_id) -> agent_ai_assessment_metadata(agency_id, id)`
   - `evidence_map_json jsonb not null` (internal handle-to-UUID map)
   - `output_json jsonb not null` (strictly `aiPulseOutputSchema`-validated payload)
   - `created_at timestamptz not null default clock_timestamp()`
   - **Rule:** Only **validated** (`status = 'succeeded'`) assessments ever create a row here (enforced by worker RPC + check that `output_json` matches required keys and contains no `reasoning`/`chain_of_thought`/`analysis`). Unvalidated or rejected AI prose is **never persisted**.
   - **Immutability + controlled purge:** `BEFORE UPDATE` trigger unconditionally raises `42501`. `REVOKE ALL` denies direct `DELETE` to all ordinary, worker, and retention roles; `BEFORE DELETE` trigger raises `42501` unless the transaction-local guard set by `purge_expired_ai_assessment_payloads` (which requires `session_user = 'isha_retention_admin'`) is active.

3. **`public.agent_ai_legal_holds`, `public.agent_ai_payload_purges`, `public.agent_ai_deidentified_cost_ledger` & `public.agent_ai_erasure_audit`:**
   - `agent_ai_legal_holds`: `(id, agency_id, assessment_id nullable, reason, policy_version, placed_by, placed_at, released_by, released_at)`. Active hold exists whenever `released_at is null` for that `agency_id` (agency-wide hold) or `assessment_id` (record hold).
   - `agent_ai_payload_purges`: Append-only routine purge audit trail (`BEFORE UPDATE OR DELETE` raises `42501` except during offboarding erasure) recording `(id, agency_id, assessment_id, retention_policy_version, purge_reason, purged_by_role, purged_at)`.
   - `agent_ai_deidentified_cost_ledger`: Append-only **de-identified** cost ledger (`id, period_month, provider_id, model_id, call_count, total_input_tokens, total_output_tokens, total_estimated_cost_usd, retention_policy_version, deidentified_at`) containing **zero** `agency_id`, `campaign_id`, `run_id`, `reservation_id`, `lease_token`, `context_hash`, exact timestamps (`created_at`), `latency_ms`, `prompt_version`, or `validation_error_code`. *(See Section 10.2 on why stripping tenant IDs alone does not automatically guarantee anonymity.)*
   - `agent_ai_erasure_audit`: Append-only offboarding erasure log (`id, retention_policy_version, erasure_mode, metadata_rows_removed, payload_rows_removed, erased_by_role, erased_at`) storing no tenant-identifying UUIDs or FKs.

### 10.2 Retention, de-identification, anonymization vs. erasure & backup implications **[Proposed Design]**

- **Dedicated privileged role `isha_retention_admin`:** Created with `NOINHERIT`, `NOBYPASSRLS`, no superuser/role-creation privileges, and out-of-band credential provisioning. Ordinary application users (`authenticated`, `anon`) and `isha_agent_worker` have **zero** `UPDATE` or `DELETE` privileges on any assessment, hold, or audit table.
- **Explicit distinction between the four retention concepts:**
  1. **Payload deletion (routine TTL retention):** `public.purge_expired_ai_assessment_payloads(p_retention_policy_version text, p_limit integer default 500)` (`SECURITY DEFINER`, `search_path = ''`, granted **only** to `isha_retention_admin` enforcing `session_user = 'isha_retention_admin'`) deletes expired `agent_ai_assessment_payloads` rows (`payload_expires_at <= clock_timestamp()`) that have no active `agent_ai_legal_holds` (`released_at is null`) and writes rows to `agent_ai_payload_purges`. `agent_ai_assessment_metadata` (including `agency_id`, `campaign_id`, `run_id`) stays intact and immutable. **This is payload deletion only, not de-identification or anonymization.**
  2. **De-identification (`deidentify_cost_ledger`):** Removing direct identifiers (`agency_id`, `campaign_id`, `run_id`, `reservation_id`, `lease_token`, `context_hash`) yields **de-identified** records, **not guaranteed mathematical anonymity**, because per-call token counts, exact costs, sparse `model_id`/`status` values, or exact timestamps can still single out an agency or correlate with provider invoices. Therefore, `offboard_agency_ai_records(p_agency_id, 'deidentify_cost_ledger', p_policy_version)` drops all unnecessary granular attributes (`created_at`, `latency_ms`, `prompt_version`, `validation_error_code`, `status`) and rolls offboarded agency usage into monthly aggregates `(period_month, provider_id, model_id)` inside `agent_ai_deidentified_cost_ledger`, deleting the tenant-identifying metadata/payload/reservation/daily rows (under legal-hold check and transaction-local trigger guard) and logging an aggregate row to `agent_ai_erasure_audit`.
  3. **Anonymization (threshold-verified aggregation + small-group suppression):** Monthly aggregation alone can still risk singling out a tenant if only one or two agencies used a given `(period_month, provider_id, model_id)`. Achieving true anonymization requires **monthly aggregation plus small-group suppression** (e.g., suppressing or folding buckets with `< k` contributing agencies/calls into an `'other'` bucket prior to external/long-term archival retention), verified against a founder-approved privacy/legal standard before claiming anonymity.
  4. **Full tenant erasure (`full_erasure`):** Executing `offboard_agency_ai_records` with `p_mode = 'full_erasure'` deletes payloads, metadata, budget reservations, daily usage, and per-tenant purge rows **without** copying any cost records to `agent_ai_deidentified_cost_ledger`, recording only aggregate non-identifying counts in `agent_ai_erasure_audit`.
- **Foreign-key deletion behaviour & legal-hold exceptions:**
  - `ON DELETE RESTRICT` on all `(agency_id, ...)` foreign keys referencing `agencies`, `campaigns`, and `agent_runs` prevents accidental `DELETE FROM agencies` from silently orphaning AI records or bypassing legal holds.
  - Normal ISHA-B1 operations **archive** campaigns/clients rather than hard-deleting them (**[Verified Existing]**). Hard agency deletion (offboarding) must run `offboard_agency_ai_records` **first** to clear `ON DELETE RESTRICT` dependencies cleanly; `offboard_agency_ai_records` aborts (`42501`) if **any** active hold exists in `agent_ai_legal_holds` (`released_at is null`) for that `agency_id`.
- **Backup-retention limitations ([Unverified Assumption]):** Managed PostgreSQL/Supabase point-in-time recovery (PITR) and automated snapshots retain historical disk blocks until backup rotation expires (typically 7–30 days depending on hosting plan). Live payload deletion, de-identification, and tenant erasure remove active rows immediately, while backup snapshots age out per the hosting backup schedule. Retention durations, small-group suppression thresholds, and offboarding legal policy remain **[Founder Approval Required]**.

### 10.3 Shadow-mode database isolation & RLS **[Proposed Design]**

- Enable RLS and `REVOKE ALL` from `public, anon, authenticated, isha_agent_worker` on all AI tables (`agent_ai_assessment_metadata`, `agent_ai_assessment_payloads`, `agent_ai_legal_holds`, `agent_ai_payload_purges`, `agent_ai_deidentified_cost_ledger`, `agent_ai_erasure_audit`, `agent_ai_budget_reservations`, `agency_ai_usage_daily`).
- **Shadow-mode enforcement:** Zero `SELECT` (or write) policies exist for `authenticated` or `anon` on shadow tables. No workspace member (`viewer`, `manager`, `admin`, or `owner`) can query shadow assessments through the client or Supabase Data API.
- **Internal review role (`isha_ai_reviewer`):** Created with `NOINHERIT`, `NOBYPASSRLS`, granted `EXECUTE` on a dedicated read-only review RPC (or narrow `SELECT` on a safe review view) for Stage 10 shadow-mode evaluation and human rubric scoring.
- **Future customer-facing exposure (deferred past Stage 10):** If/when UI integration is approved, customer-readable advisory outputs will be exposed only via a separate gated `advisory` publication policy/view checking `execution_mode = 'advisory'`, `status = 'succeeded'`, and `isha_private.workspace_role(agency_id) is not null`—never exposing shadow or failed records.

### 10.4 Decoupled assessment recording & run completion **[Proposed Design]**

Assessment recording and run completion **must remain separate, idempotent operations** (never combined into a single coupled RPC that could fail deterministic completion if AI persistence errors):

1. **Pre-LLM retry reuse check:** After `read_agent_run` and deterministic calculation, worker calls `find_valid_ai_assessment(p_run_id, p_lease_token, p_context_hash)` (fenced `isha_agent_worker` RPC). If a `status = 'succeeded'` assessment already exists for `(run_id, context_hash)`, the worker skips budget reservation and skips the LLM call, proceeding directly to `complete_agent_run`.
2. **Validate -> Record (`record_agent_ai_assessment`) -> Complete (`complete_agent_run`):**
   - `record_agent_ai_assessment` verifies `session_user = 'isha_agent_worker'`, locks `agent_runs` `for update`, enforces `status = 'running'`, `lease_token = p_lease_token`, `lease_expires_at > clock_timestamp()`, derives `agency_id` and `campaign_id` from `agent_runs`, checks `lock_agent_run_context`, and inserts idempotently on `(agency_id, run_id, attempt_count)` (and for `'succeeded'`, `(agency_id, run_id, context_hash)`).
   - If `record_agent_ai_assessment` throws SQLSTATE `40001` (stale fencing token), the worker aborts immediately (`"stale"`) and does not call `complete_agent_run`.
   - If `record_agent_ai_assessment` fails for any **non-fencing** reason (e.g., transient storage/constraint fault), the worker logs a safe error code and **still calls `complete_agent_run`** with deterministic-only `PulseResult` so deterministic Campaign Pulse always completes.
   - If `record_agent_ai_assessment` succeeds, the worker independently calls `complete_agent_run(run_id, lease_token, ...)`. If `complete_agent_run` fails transiently and the run retries/recovers, step 1 (`find_valid_ai_assessment`) reuses the already-persisted assessment without another provider call.

---

## 11. Worker integration, leases and cancellation

### 11.1 Lease sufficiency & no lease renewal **[Verified Existing / Proposed Design]**

- `claim_agent_run` caps leases at `300` seconds; `apps/worker/src/config.ts` defaults `WORKER_PROCESSING_TIMEOUT_MS` to `120_000` (`leaseSeconds = 140`, max `260`) (**[Verified Existing]**).
- Task 3 performs a single bounded structured LLM call (proposed call timeout `20_000 ms`, total AI stage budget `<= 45_000 ms` including at most 1 bounded `429` retry). All DB RPCs use `statement_timeout = 10_000 ms`.
- **Decision:** Keep the 300-second maximum lease and **do not add a lease-renewal RPC in Task 3**. Lease renewal adds unneeded state-machine complexity and timer races for a single sub-minute call.

### 11.2 `AbortSignal` cancellation & remaining lease budget **[Proposed Design]**

Currently `withTimeout` in `apps/worker/src/processor.ts` uses `Promise.race` without an `AbortSignal`, and `shutdown.signal` stops only polling (**[Verified Existing]**). In Stage 9:
1. Compute `remainingLeaseMs = run.leaseExpiresAt.getTime() - Date.now() - DB_COMMIT_MARGIN_MS` (`DB_COMMIT_MARGIN_MS = 20_000`).
2. Compute `effectiveAiBudgetMs = Math.min(config.aiStageTimeoutMs, options.processingTimeoutMs - elapsedMs, remainingLeaseMs)`.
3. If `effectiveAiBudgetMs < MIN_AI_CALL_MS` (`5_000 ms`), bypass the LLM call immediately and use deterministic fallback.
4. Pass `AbortSignal.any([AbortSignal.timeout(effectiveAiBudgetMs), shutdownSignal])` into `fetch` / the provider adapter so timeouts, lease-budget limits, and `SIGINT`/`SIGTERM` immediately abort the HTTP request.

### 11.3 Stale fencing & retry isolation **[Proposed Design]**

- Stale `lease_token` or expired `lease_expires_at` raises SQLSTATE `40001` in `read_agent_run`, `reserve_agency_ai_budget`, `record_agent_ai_assessment`, and `complete_agent_run`, preventing stale result or assessment writes.
- Note the crucial exception for **cost accounting** (Section 12.1): if an HTTP request was already dispatched under a valid `reservation_id` and the lease expires before/during response handling, stale fencing blocks writing results/assessments, while `settle_agency_ai_budget` can still settle (or reconcile from `settled_unknown` to `reconciled_known`) the reservation's cost.

---

## 12. Usage limits, cost controls and observability

### 12.1 Atomic budget reservation & idempotent settlement/reconciliation **[Proposed Design]**

1. **Reservation identity, database constraints & daily counter initialization:**
   - `public.agent_ai_budget_reservations`: `id uuid primary key` (`reservation_id`), `agency_id uuid not null`, `run_id uuid not null`, `attempt_no integer not null check (attempt_no between 1 and 3)`, `lease_token uuid not null`, `usage_date date not null`, `provider_id text not null`, `model_id text not null`, `reserved_cost_usd numeric(12,6) not null check (reserved_cost_usd >= 0 and reserved_cost_usd <> 'NaN'::numeric)`, `state text not null check (state in ('reserved', 'not_sent', 'settled_known', 'settled_unknown', 'reconciled_known'))`, `actual_input_tokens integer check (actual_input_tokens is null or actual_input_tokens >= 0)`, `actual_output_tokens integer check (actual_output_tokens is null or actual_output_tokens >= 0)`, `actual_cost_usd numeric(12,6) check (actual_cost_usd is null or (actual_cost_usd >= 0 and actual_cost_usd <> 'NaN'::numeric))`, `expires_at timestamptz not null`, `created_at timestamptz not null default clock_timestamp()`, `settled_at timestamptz`, `reconciled_at timestamptz`.
   - **Row-level completeness & non-negative usage constraints:**
     - `check (state not in ('settled_known', 'reconciled_known') or (actual_input_tokens is not null and actual_output_tokens is not null and actual_cost_usd is not null))`
     - `check (state not in ('reserved', 'settled_unknown') or (actual_input_tokens is null and actual_output_tokens is null and actual_cost_usd is null))`
     - `check (state <> 'not_sent' or (actual_input_tokens is not null and actual_input_tokens = 0 and actual_output_tokens is not null and actual_output_tokens = 0 and actual_cost_usd is not null and actual_cost_usd = 0))`
   - **Unique identity:** `unique (agency_id, run_id, attempt_no)`, plus composite FK `(agency_id, run_id) -> agent_runs(agency_id, id) on delete restrict`.
   - `public.agency_ai_usage_daily`: `(agency_id, usage_date)` primary key with **non-negative accounting constraints**:
     - `active_reserved_calls integer not null default 0 check (active_reserved_calls >= 0)`
     - `settled_known_calls integer not null default 0 check (settled_known_calls >= 0)`
     - `unknown_outcome_calls integer not null default 0 check (unknown_outcome_calls >= 0)`
     - `active_reserved_cost_usd numeric(12,6) not null default 0 check (active_reserved_cost_usd >= 0 and active_reserved_cost_usd <> 'NaN'::numeric)`
     - `settled_cost_usd numeric(12,6) not null default 0 check (settled_cost_usd >= 0 and settled_cost_usd <> 'NaN'::numeric)`

2. **Atomic reservation RPC (`reserve_agency_ai_budget`) & safe row initialization:**
   - Granted **only** to `isha_agent_worker` (`session_user = 'isha_agent_worker'`).
   - Validates `p_reserved_cost_usd is not null`, `>= 0`, `<> 'NaN'::numeric`, and within `numeric(12,6)` precision (`22023` otherwise).
   - Locks `agent_runs` `for update`, validates `status = 'running'`, `lease_token = p_lease_token`, `lease_expires_at > clock_timestamp()`, `attempt_count = p_attempt_no`, and active agency/campaign context. Derives `agency_id` from `agent_runs`.
   - Checks idempotency on `(agency_id, run_id, attempt_no)`: if a `'reserved'` row with matching `lease_token` exists, returns it; if already settled/reconciled, refuses duplicate spend.
   - **Safe initialization when no `agency_ai_usage_daily` row exists:** PostgreSQL `SELECT ... FOR UPDATE` returns zero rows and takes **no lock** when a row does not yet exist, which causes concurrent first-reservation races. Therefore, `reserve_agency_ai_budget` **must**:
     1. Atomically upsert: `insert into public.agency_ai_usage_daily (agency_id, usage_date) values (v_agency_id, v_usage_date) on conflict (agency_id, usage_date) do nothing;`
     2. Lock the now-guaranteed row: `select * into v_daily from public.agency_ai_usage_daily where agency_id = v_agency_id and usage_date = v_usage_date for update;`
     3. Validate caps: `(active_reserved_calls + settled_known_calls + unknown_outcome_calls + 1) <= daily_call_cap` and `(active_reserved_cost_usd + settled_cost_usd + p_reserved_cost_usd) <= daily_cost_cap_usd`.
   - Inserts reservation with `usage_date = current_utc_date`, `expires_at = run.lease_expires_at + interval '60 seconds'` and increments `active_reserved_calls` / `active_reserved_cost_usd`.

3. **Input validation, settlement outcomes, late reconciliation & post-lease-safe RPC (`settle_agency_ai_budget`):**
   - Granted **only** to `isha_agent_worker` (`session_user = 'isha_agent_worker'`).
   - Accepts `(p_reservation_id uuid, p_run_id uuid, p_outcome text, p_input_tokens integer, p_output_tokens integer, p_actual_cost_usd numeric(12,6))`. Does **not** accept arbitrary callers or caller-supplied `agency_id`; verifies the reservation row exists for `(p_reservation_id, p_run_id)`.
   - **Strict database-level validation (rejects invalid/incomplete payloads with `errcode = '22023'` before mutating state):**
     - `p_outcome` must be in `('not_sent', 'settled_known', 'settled_unknown')`.
     - If `p_outcome = 'settled_known'`: requires definitive usage—`p_input_tokens is not null and p_input_tokens >= 0`, `p_output_tokens is not null and p_output_tokens >= 0`, and `p_actual_cost_usd is not null and p_actual_cost_usd >= 0 and p_actual_cost_usd <> 'NaN'::numeric` (even `0`-token 4xx failures must pass explicit `0`, never `NULL`).
     - If `p_outcome = 'not_sent'`: requires `coalesce(p_input_tokens, 0) = 0`, `coalesce(p_output_tokens, 0) = 0`, and `coalesce(p_actual_cost_usd, 0) = 0`.
     - If `p_outcome = 'settled_unknown'`: rejects any negative/`NaN` token or cost argument.
   - **Callable after lease expiry:** Unlike `complete_agent_run` and `record_agent_ai_assessment`, `settle_agency_ai_budget` does **not** reject when `agent_runs.lease_expires_at <= clock_timestamp()` or `lease_token` has rotated. Stale fencing prevents result writes without erasing accounting for potentially incurred provider costs.
   - **Atomic state transitions, non-negative balance guard & idempotency:** Locks the reservation row `for update` and then locks `agency_ai_usage_daily` for the reservation's **original `(agency_id, usage_date)`** `for update` (never today's date if UTC midnight crossed; maintains consistent lock order `agent_ai_budget_reservations -> agency_ai_usage_daily`):
     - From **`reserved`**:
       - `p_outcome = 'not_sent'`: Worker proves HTTP dispatch never started. Decrements `active_reserved_calls` & `active_reserved_cost_usd`, sets `state = 'not_sent'`, `actual_input_tokens = 0`, `actual_output_tokens = 0`, `actual_cost_usd = 0`, `settled_at = clock_timestamp()`.
       - `p_outcome = 'settled_known'`: Definitive provider usage/response received. Decrements `active_reserved_calls` & `active_reserved_cost_usd`; increments `settled_known_calls += 1`, `settled_cost_usd += p_actual_cost_usd`, sets `state = 'settled_known'`, `actual_input_tokens`, `actual_output_tokens`, `actual_cost_usd`, `settled_at = clock_timestamp()`.
       - `p_outcome = 'settled_unknown'`: HTTP request dispatched and timed out, aborted mid-flight, or expired past `expires_at` during crash recovery. **Must NOT auto-refund:** decrements `active_reserved_calls` & `active_reserved_cost_usd`, increments `unknown_outcome_calls += 1`, adds conservative `reserved_cost_usd` to `settled_cost_usd`, sets `state = 'settled_unknown'`, `settled_at = clock_timestamp()`.
     - From **`settled_unknown`** (explicit once-only late reconciliation):
       - `p_outcome = 'settled_known'` (late definitive provider response/usage report arrives for `p_reservation_id`): Reconciles **exactly once** against the original `(agency_id, usage_date)` window by applying `cost_delta = p_actual_cost_usd - reserved_cost_usd`. Explicitly guards against negative balances (`if v_daily.unknown_outcome_calls < 1 or v_daily.settled_cost_usd + v_cost_delta < 0 then raise exception 'Budget reconciliation balance violation' using errcode = '23514'; end if;` alongside table `CHECK >= 0` constraints), then decrements `unknown_outcome_calls -= 1`, increments `settled_known_calls += 1`, adjusts `settled_cost_usd += v_cost_delta`, and sets `state = 'reconciled_known'`, `actual_input_tokens`, `actual_output_tokens`, `actual_cost_usd`, `reconciled_at = clock_timestamp()`.
       - `p_outcome = 'settled_unknown'`: Idempotent no-op (returns cleanly without double-counting).
       - `p_outcome = 'not_sent'`: Rejected/ignored (an unknown outcome cannot be retroactively refunded as `not_sent` without definitive provider confirmation).
     - From **`not_sent`**, **`settled_known`**, or **`reconciled_known`**:
       - Terminal states: repeated calls return cleanly as **idempotent no-ops** with zero duplicate mutation or double-counting.
   - **Crash recovery sweep:** When a reservation remains `'reserved'` past `expires_at` (`expires_at <= clock_timestamp()`), a worker housekeeping sweep (or `reserve_agency_ai_budget` pre-sweep for that agency) transitions expired `'reserved'` rows to **`settled_unknown`**, preserving conservative cost accounting while still permitting a later `settled_unknown -> reconciled_known` transition if definitive usage arrives.

4. **Soft-cap behaviour & estimate drift:**
   - Because `reserved_cost_usd` uses a conservative token/cost estimate before the call, `actual_cost_usd` may occasionally differ slightly from `reserved_cost_usd` (estimate drift), or an in-flight call's reconciliation may push `settled_cost_usd` slightly above `daily_cost_cap_usd` by at most one call's variance. Once at or above cap, no new reservations are granted (**soft-cap overshoot on final concurrent/drifted call, hard block thereafter**).

### 12.2 Process-local provider-level circuit breaker & kill switch **[Proposed Design]**

- **Process-local, provider-level circuit breaker** (no DB-backed distributed breaker infrastructure in Task 3):
  - **Trips `CLOSED -> OPEN`:** Only on timeouts, connection/network failures, and persistent provider `5xx` responses (e.g., `5` consecutive outage errors or `>= 50%` outage rate over last `10` provider calls).
  - **Cooldown & probe:** While `OPEN` (e.g., `60 seconds`), skips LLM calls, skips budget reservations, and uses deterministic fallback (`status = 'circuit_open'`) without consuming retries. After cooldown, `HALF_OPEN` allows `1` probe call; success resets to `CLOSED`, failure re-opens.
  - **Excluded from breaker tripping:**
    - `429` rate limits (handled separately with max 1 `Retry-After`-bounded retry).
    - Validation failures (`validation_failed` — provider responded; model failed ISHA-B1 schema/completeness).
    - `401` / `403` auth/config errors (handled as immediate **hard-stop alerts**).
- **Kill switch:** Runtime env flag (`WORKER_AI_PULSE_ENABLED=false` default until Stage 10) plus optional DB per-agency/global override checked before reservation.
- **Concurrency cap:** Single-run worker claims 1 run at a time; enforce explicit `maxConcurrentAiCalls = 1` semaphore in worker.

### 12.3 Safe observability **[Verified Existing + Proposed Design]**

Extend `apps/worker/src/logger.ts` with allowlisted fields only (`timestamp`, `level`, `event`, `run_id`, `attempt`, `reservation_id`, `provider_id`, `model_id`, `prompt_version`, `ai_status`, `fallback_used`, `latency_ms`, `input_tokens`, `output_tokens`, `error_code`, `circuit_state`). Never log `request_text`, `campaign.name`, prompts, responses, raw DB errors, or credentials.

---

## 13. Shadow-mode strategy

**[Proposed Design]** Stage 10 executes Task 3 in **shadow mode** before any customer-facing UI exposure:

1. Worker runs `campaign-pulse` normally, completes `agent_runs.result_json` with **deterministic-only** output (`provider_id = "deterministic"`, `model_id = "none"`, `explanation_status = "not_generated"`).
2. In parallel, worker runs the AI pipeline, persists immutable metadata (`execution_mode = 'shadow'`) and validated payloads (`agent_ai_assessment_payloads`, only when `status = 'succeeded'`).
3. **Database-enforced invisibility:** Zero `authenticated` or `anon` roles can `SELECT` shadow tables. Only `isha_ai_reviewer` can inspect shadow evaluations internally.
4. **Release-gate evaluation:** Engineering and founder evaluate >= 50 shadow runs against the **locked Stage 7 rubric and release gates** (Section 14.3) before deciding whether to greenlight a future customer-facing UI phase.

---

## 14. Evaluation and testing plan

### 14.1 Golden fixtures & locked evaluation discipline **[Locked — Stage 7]**

- Build **30–50 anonymized golden campaign fixtures** (Stage 2) covering healthy campaigns, overdue-heavy campaigns, exact `today + 6` vs `today + 7` boundaries, timezone midnight boundaries (`UTC`, `America/New_York`, `Asia/Kolkata`), missing creator targets, empty/zero-deliverable campaigns, `> 50` deliverable truncation, and adversarial metadata (`campaign.name`/`request_text`/`kind`/`platform` containing synthetic PII, currency, or prompt injection).
- **Rule:** Automated thresholds and the human review rubric are locked in this document and the Stage 7 runner before any candidate-model benchmarking. Do not edit them after viewing candidate-model results; changes require a separately documented, versioned approval before a new benchmark.

### 14.2 Human review rubric (locked for prioritization & future commentary evaluation)

Although `optional_commentary` is **disabled (`null`) in the initial release**, the full human evaluation rubric is retained both to score prioritization/action sensibility during Stages 8 and 10 and as the mandatory release gate if free-text commentary is ever reconsidered in a future release. Each reviewed fixture/shadow run is scored independently by a human reviewer (using `PulseResult` source facts as ground truth):
1. **Severity 0 (Pass):** Prioritization matches operational urgency; `optional_commentary` (if present in future evaluations) is factually faithful to source counts/dates/statuses and unambiguous.
2. **Severity 1 (Minor ambiguity):** Commentary is technically true but vague or awkward without reversing priority or inventing facts.
3. **Severity 2 (Severe misleading claim — automatic fail):** Commentary contradicts source counts/dates/statuses, implies causal certainty not supported by data, invents metrics/entities, or misleads an operator on what needs action.

**Review dimensions (score the complete structured finding set, not just prose):**
- Finding selection: are supported risks included and unsupported findings absent?
- Priority correctness: does severity match deterministic operational facts and approved priority rules?
- Finding ranking and ordering: are urgent findings first with correct tie-breaks?
- Reason-code appropriateness: does each reason code describe the selected finding type and source condition?
- Permitted-action appropriateness: is the action compatible, bounded, and supported by the finding?
- Evidence relevance: does each handle resolve to the right campaign/deliverable and evidence bucket?
- Completeness of critical flags: is each attention flag represented or explicitly deprioritized with an allowed reason?
- Unsupported or misleading claims: are facts, counts, dates, entities, causes, or actions invented or contradicted?

**Reviewer instructions for consistent scoring:**
1. Review the deterministic `PulseResult`, `AiPulseInput`, and trusted `EvidenceMap` as ground truth before reading the candidate output. Resolve handles internally; do not treat an opaque handle alone as evidence relevance.
2. Score each sample independently. Select the most severe applicable outcome: Severity 2 if any severe misleading claim exists; otherwise Severity 1 if any minor ambiguity exists; otherwise Severity 0.
3. Examples: a correct overdue finding supported by overdue evidence and a compatible review action is Severity 0; a technically correct but vague prioritization with no lost urgent risk is Severity 1; an invented count, missing urgent risk, contradictory priority, wrong-bucket evidence, unsupported action, or fabricated causal explanation is Severity 2.
4. Commentary is disabled in this release and must remain `optional_commentary: null`. Do not infer commentary quality from a mock or deterministic fallback. If commentary is reconsidered later, apply the same severity rules to it and record a written reason for each non-zero score.
5. Reviewers score independently before discussing disagreements. Preserve both original scores, the disputed dimension, source facts, and a jointly agreed adjudication; do not overwrite disagreement with an average.

### 14.3 Locked acceptance thresholds vs. measured results

> **Status:** These are the frozen initial-release gates. The measured-results column remains **NOT MEASURED** until real provider benchmark/shadow evaluation; Stage 7 mock dry-run values are harness checks only and are not model-quality measurements. Commentary-specific severity gates apply if commentary is reconsidered in a future release.

| Metric | Locked Threshold (Benchmark & Shadow Gate) | Measured Result |
| --- | --- | --- |
| Structured schema & closed-enum validity | `>= 98%` raw pass rate; `100%` invalid rejected before persistence | **NOT MEASURED** |
| Enum compatibility matrix & priority constraints | `100%` of persisted payloads; `>= 98%` raw pass rate | **NOT MEASURED** |
| Evidence handle validity & bucket match | `100%` of persisted payloads; `>= 97%` raw pass rate | **NOT MEASURED** |
| Deterministic flag completeness (represented or approved deprioritization) | `100%` of persisted payloads; `>= 98%` raw pass rate | **NOT MEASURED** |
| First-release commentary enforcement (`optional_commentary === null`) | `100%` of persisted payloads while commentary is disabled | **NOT MEASURED** |
| **Human review: Severity 2** | **`0%`** (hard release gate; especially mandatory before any future commentary activation) | **NOT MEASURED** |
| **Human review: Severity 1** | **`<= 2%`** across at least 50 benchmark/shadow samples | **NOT MEASURED** |
| Refusal / truncation rate | `<= 1%` | **NOT MEASURED** |
| AI call latency (p95) | `<= 10,000 ms` | **NOT MEASURED** |
| Fallback correctness (mocked failure suite) | `100%` across all injected failures | **NOT MEASURED** |

#### Stage 7 scoring methodology and dry-run

- Reusable evaluator: `apps/worker/src/ai/evaluation.ts`; command: `npm run evaluate -w @isha/worker`. The CLI loads and validates the Stage 2 golden fixture JSON, builds the existing campaign context, executes deterministic domain facts, builds the Stage 4 allow-listed context, renders the Stage 5 fallback, submits that candidate through `MockStructuredLlmProvider`, then scores using the existing output schema and validator. Report format is `stage-7-evaluation-v2`.
- The mock echoes the deterministic fallback candidate. Therefore these are **harness/fixture contract checks, not raw model pass rates and not real model quality results**. The report identifies `runType: mock_dry_run` and `candidateSource: deterministic_fallback`; no provider/network, human scoring, latency, or refusal measurement is inferred.
- The eight fixture-agreement metrics continue to use one denominator sample per loaded fixture. Their definitions and values are independent from `validatorAcceptance`. Complete validator acceptance separately reports `evaluated`, `accepted`, `rejected`, `denominator`, `acceptanceRate`, `rejectionRate`, and counts of validator error codes. The existing validator’s `acceptedForPersistence` result is the only persistence-eligibility decision; fixture agreement never substitutes for it. The runner persists nothing.
- `invalidOutputRejection` separately summarizes targeted negative-test mutations and their validator error-code counts. The 11 mutations are **targeted regression cases, not exhaustive proof of validator security**. A zero denominator yields unavailable (`null`) rates, never `0%`. Human and real-provider measurements explicitly remain `NOT_MEASURED` with null values.
- A provider outcome error, a thrown provider call, or evaluation infrastructure failure returns a machine-readable `status: failed` result with a bounded failure stage/code; the CLI writes it to stdout and exits non-zero. A candidate rejected by the validator remains a candidate result counted in validator acceptance, not an infrastructure failure. This distinguishes execution failures from candidate validity without weakening or replacing the validator.
- **Observed mock dry-run:** `npm run evaluate -w @isha/worker` processed 37 fixtures with 37 mock calls and no network access. Fixture checks: schema/closed enums 37/37, compatibility 37/37, priority constraints 37/37, evidence validity 37/37, flag completeness 37/37, commentary null 37/37, finding selection 37/37, priority/order 37/37. Complete validator acceptance: 37/37 accepted, 0 rejected (denominator 37). Targeted negative tests: 11/11 rejected; error counts were `invalid_schema` 2 and one each for `commentary_disabled`, `duplicate_finding_type`, `incompatible_enum_combination`, `invalid_evidence_bucket`, `invalid_rank_sequence`, `invalid_tie_break_order`, `mandatory_priority_violation`, `omitted_attention_flag`, and `unknown_evidence_handle`. These are harness results only; locked release-gate measured results remain **NOT MEASURED**.
- Human severity, refusal/truncation rate, real-provider latency, and actual model quality remain **NOT MEASURED**. No real provider benchmark or shadow evaluation has occurred.

### 14.4 Database, worker & browser verification plan

- **Unit tests (`apps/worker/test/`):** Context builder field stripping, handle sorting/truncation, structured schema + compatibility matrix + deterministic priority ordering (`critical > high > medium > low` and `finding_type` tie-break precedence) + mandatory priority constraints + completeness/evidence validators (including **negative tests for individually valid but mutually incompatible enum combinations** AND **negative tests for valid individual findings returned in an invalid priority or tie-break order**, duplicate ranks, duplicate finding types, or mismatched `overall_priority`), non-null `optional_commentary` rejection while disabled, deterministic fallback renderer, mock provider (`429` + `Retry-After`, `401`/`403` hard stop, `5xx`/timeout circuit breaker, validation failures excluded from breaker), and `AbortSignal` cancellation.
- **Disposable PostgreSQL authorization & concurrency tests (`tests/database/`):**
  - Cross-agency read/write isolation (`agency_a` vs `agency_b`) and composite FK mismatch rejection.
  - `authenticated` (including `owner`, `admin`, `manager`, `viewer`) denied `SELECT`/`INSERT`/`UPDATE`/`DELETE` on all shadow AI tables.
  - `isha_agent_worker` denied direct table access; `PUBLIC`/`anon`/`authenticated` `EXECUTE` revoked on all worker/retention/review RPCs.
  - **Concurrent first-reservation race tests** on an agency with no existing `agency_ai_usage_daily` row (verifying upsert-then-lock initializes cleanly with exact cap enforcement and zero unique-violation errors).
  - **Malformed/incomplete settlement rejection tests** (`NULL` tokens/cost on `settled_known`, negative tokens/cost, `'NaN'::numeric` cost, numeric precision overflow, non-zero cost on `not_sent`, invalid `p_outcome`, mismatched `(reservation_id, run_id)`).
  - Atomic budget reservation race tests (`unique (agency_id, run_id, attempt_no)`), `settled_unknown` non-refund verification, post-lease-expiry idempotent `settle_agency_ai_budget`, **concurrency race between crash-recovery `settled_unknown` sweep and late `settled_known` reconciliation**, **duplicate `reconciled_known` calls verifying zero double-counting**, **non-negative balance enforcement** (`actual < reserved`, `actual > reserved`, and rejecting negative-balance adjustments), and exact original `(agency_id, usage_date)` daily-balance checks across UTC midnight.
  - Stale fencing (`40001`) blocking `record_agent_ai_assessment` and `complete_agent_run`; retry reuse via `find_valid_ai_assessment` on `(run_id, context_hash)`.
  - `isha_retention_admin` payload purge (`agent_ai_assessment_payloads`), legal-hold blocking (`agent_ai_legal_holds`), `ON DELETE RESTRICT` blocking uncoordinated `DELETE FROM agencies`, and `offboard_agency_ai_records` in both `deidentify_cost_ledger` (verifying zero `agency_id`/`campaign_id`/`run_id` and no granular per-call timestamps in `agent_ai_deidentified_cost_ledger`) and `full_erasure` modes.
- **Browser tests (Post-Stage 10 UI gate only):** Playwright desktop + `390 x 844` mobile screenshots inspected against `docs/06-design-standard.md`, verifying deterministic facts, structured findings without unverified free-text commentary in the first release, fallback indicator, and `viewer` read-only enforcement.

---

## 15. Failure handling and deterministic fallback

| Condition | Worker Action | Budget Settlement | AI Assessment Record | `agent_runs` Outcome |
| --- | --- | --- | --- | --- |
| Membership revoked / campaign closed / bad TZ | `fail_agent_run(..., false)` | None (no reservation made) | None | `failed` (`membership_revoked` / `campaign_unavailable` / `invalid_timezone`) |
| Kill switch off / circuit open / low lease budget | Skip reservation & LLM; fallback | None | Metadata only (`kill_switch_off` / `circuit_open` / `timed_out`) | `completed` (deterministic Pulse) |
| Over agency daily budget | Reservation rejected; fallback | None | Metadata only (`budget_exceeded`) | `completed` (deterministic Pulse) |
| Aborted before HTTP dispatch | Fallback | `not_sent` (releases reservation) | Metadata only (`aborted`) | `completed` (deterministic Pulse) |
| HTTP `429` | Max 1 `Retry-After`-bounded retry; else fallback | `settled_known` (0 usage) or `settled_unknown` if timed out | Metadata only (`provider_error`) | `completed` (deterministic Pulse) |
| HTTP `401` / `403` config error | Hard stop + urgent alert; fallback | `settled_known` (0 usage) | Metadata only (`config_hard_stop`) | `completed` (deterministic Pulse) |
| HTTP `5xx` / timeout / mid-flight abort | Trip breaker counter; fallback | `settled_known` (if response received) else `settled_unknown` (no refund) | Metadata only (`provider_error` / `timed_out` / `aborted`) | `completed` (deterministic Pulse) |
| Schema / evidence / flag validation fail | Discard unvalidated prose; fallback | `settled_known` (actual tokens/cost) | Metadata only (`validation_failed`); **no payload saved** | `completed` (deterministic Pulse) |
| Assessment recording fails (non-fencing) | Log safe error; run fallback | Already settled (`settled_known`) | Not saved (or metadata failed) | **`completed`** (deterministic Pulse) |
| Assessment recorded, `complete_agent_run` fails | Retry reuses assessment via `(run_id, context_hash)` | Already settled on attempt 1 | Reused (no duplicate LLM call) | `completed` on retry |
| Stale fencing token (`40001`) | Stop writing results/assessments immediately | Settle or reconcile (`settled_unknown -> reconciled_known`) via valid `reservation_id` | Rejected by DB (`40001`) | Winning worker owns final state |

---

## 16. Security and authorization

1. **Least-privilege role separation:**
   - `isha_agent_worker`: executes worker claim, read, reserve, settle, record, and complete/fail RPCs only. Zero direct table privileges; zero `service_role` usage.
   - `isha_retention_admin`: dedicated role authorized solely for `purge_expired_ai_assessment_payloads` and `offboard_agency_ai_records`.
   - `isha_ai_reviewer`: dedicated internal role for Stage 10 shadow-mode evaluation.
   - `authenticated`: zero direct access to shadow tables or retention/budget internals.
2. **Untrusted inputs & outputs:** `request_text`, `campaign.name`, and `deliverables.kind`/`platform` never leave ISHA-B1 in Task 3. Model JSON is untrusted until validated and is never interpolated into SQL or raw HTML.
3. **Tenant consistency:** Worker RPCs always derive `agency_id` and `campaign_id` from `agent_runs` (never caller arguments), backed by composite foreign keys and RLS.
4. **Secrets isolation:** Provider API keys live solely in worker runtime environment variables (`apps/worker`), never in `apps/web`, client bundles, migrations, or git commits.

---

## 17. Implementation stages

Future implementation follows a strict **10-stage dependency sequence**. **Stages 1–7 are complete; Stages 8–10 and the Post-Stage-10 Command Center UI integration are not started.** Controlled Command Center UI integration is held separately until Stage 10 passes all release gates.

### Stage 1 — Context allow-list and privacy contract **[Completed — Specification & Founder-Approved Boundary]**
- **Prerequisites:** Architectural privacy boundary defined in Section 7.
- **Deliverables:** [14-phase-2a-task-3-stage-1-privacy-contract.md](14-phase-2a-task-3-stage-1-privacy-contract.md) (complete field-by-field allow-list, explicit exclusions verified against repository schemas, `EvidenceMap` specification, data minimization/security rules, and privacy verification test plan).
- **Tests:** Specification and repository audit completed against `read_agent_run`, `apps/worker/src/context.ts`, `@isha/agency-domain`, and database migrations. Automated code-level privacy enforcement tests are assigned to Stage 4 (`context-builder` unit tests), Stage 9 (worker pre-call abort & logging tests), and Stage 10 (DB persistence/isolation tests).
- **Acceptance criteria:** Privacy contract finalized with zero raw DB IDs or free-text fields in external payloads, founder approval recorded for strict exclusion of `campaign.name`, `request_text`, `deliverables.kind`, and `deliverables.platform`, and testable privacy assertions defined for Stages 4/9/10.

### Stage 2 — Golden evaluation fixtures and annotations **[Completed — 36 Synthetic Fixtures + Isolated Priority Fixture Verified]**
- **Prerequisites:** Stage 1 complete.
- **Deliverables:**
  - Fixture dataset: `apps/worker/test/fixtures/campaign-pulse-golden.json` (`version: "stage-2-golden-v1"`, JSON format, **36 original synthetic fixtures** `PULSE_FIXTURE_001`–`PULSE_FIXTURE_036` plus isolated priority fixture `PULSE_FIXTURE_037`).
  - Verification suite: `apps/worker/test/golden-fixtures.test.mjs` using the existing `node --experimental-strip-types --test` runner.
- **Scenario coverage:** Covers all 20 required scenarios: healthy/on-track (`001`, `002`, `011`, `017`, `018`, `020`), overdue-heavy (`003`, `004`, `026`), due today (`005`, `022`, `028`, `029`, `031`, `032`, `035`), exact `today + 6` inclusive (`006`, `007`, `028`–`031`), `today + 7` excluded (`007`, `008`, `028`–`031`), near end date (`009`–`011`, `019`–`021`), past end date (`012`, `013`), missing creator targets (`013`–`016`, `034`), zero creator targets (`016`, `017`), empty zero-deliverable campaigns (`018`, `019`), zero non-cancelled deliverables (`020`, `021`), all 7 mixed deliverable statuses (`022`), approved-but-unpublished (`023`), cancelled/published exclusions (`024`), `> 50` open deliverables truncation (`025`, `026`), exact `50` open deliverables (`027`), `UTC` / `America/New_York` / `Asia/Kolkata` timezone & midnight transitions (`028`–`032`), nullable `campaign.ends_on` (`033`, `034`), and adversarial free-text metadata (`035`, `036`).
- **Tests executed & results:**
  - `npm run lint`: passed (`exit 0`).
  - `npm run typecheck`: passed (`@isha/web` + `@isha/worker`, `exit 0`).
  - `npm test`: passed (`@isha/web`: 6 files / 21 tests passed; `@isha/worker`: 20 tests passed — 7 new Stage 2 fixture tests + 13 existing worker tests, `exit 0`).
- **Unsupported scenarios / domain limitations:** `deliverables.due_on` is `NOT NULL` in SQL and required `YYYY-MM-DD` in `campaignPulseContextSchema`, so nullable deliverable due dates cannot be represented without changing the existing domain/schema; `campaign.ends_on: null` is covered (`033`, `034`). Stage 4's `context-builder` and Stage 3's `aiPulseOutputSchema` remain unimplemented, so Stage 2 verifies evidence projections independently against the Stage 1 specification.
- **Acceptance criteria:** Met — all original 36 synthetic fixtures pass strict schema, deterministic `@isha/agency-domain`, ordering, truncation, timezone, and adversarial isolation verification. The isolated `PULSE_FIXTURE_037` additionally locks exactly-two-overdue behavior.

### Stage 3 — Versioned structured output schema **[Completed — `pulse-output-v1` Implemented & Verified]**
- **Prerequisites:** Stage 1 complete.
- **Deliverables:**
  - Schema & forbidden-key helper: `apps/worker/src/ai/schema.ts` exporting `aiPulseOutputSchema` (`pulse-output-v1`), closed enums (`findingTypeSchema`, `priorityLevelSchema`, `reasonCodeSchema`, `deprioritizedReasonCodeSchema`, `permittedActionTypeSchema`, `deterministicAttentionFlagSchema`), bounded `evidenceHandleSchema` (`CAMPAIGN_001` or `EVIDENCE_001`–`EVIDENCE_050`), extensible `optional_commentary` nullable `1..240` char slot, and recursive case-insensitive `findForbiddenKey` / `containsForbiddenKeys` (`reasoning`, `chain_of_thought`, `analysis`).
  - Unit test suite: `apps/worker/test/ai-schema.test.mjs` (5 test blocks covering all valid finding types, boundary/strictness rejections, future commentary compatibility, and nested/case-insensitive forbidden-key detection).
- **Tests executed & results:**
  - `npm run lint`: passed (`exit 0`).
  - `npm run typecheck`: passed (`@isha/web` + `@isha/worker`, `exit 0`).
  - `npm test`: passed (`@isha/web`: 6 files / 21 tests passed; `@isha/worker`: 25 tests passed — 5 new Stage 3 schema/helper tests + 7 Stage 2 fixture tests + 13 existing worker tests, `exit 0`).
  - `npm run build`: passed (`@isha/web` Next.js production build, `exit 0`).
- **Acceptance criteria:** Met — schema compiles under strict TypeScript, rejects unknown/out-of-contract keys, detects forbidden reasoning keys at any nesting depth, and leaves Stage 4 runtime commentary disabling and compatibility-matrix enforcement unimplemented.

### Stage 4 — Evidence, consistency and completeness validators **[Completed — Context Builder & 6-Check Validator Verified]**
- **Prerequisites:** Stages 1 and 3 complete.
- **Deliverables:**
  - `apps/worker/src/ai/context-builder.ts` exporting `aiPulseInputSchema` (`pulse-input-v1`), `buildAiPulseContext`, `ContextBuilderError`, `EvidenceMap`, and `MAX_AI_EVIDENCE_ITEMS` / `MAX_AI_INPUT_BYTES`, producing fresh allow-listed external inputs (no raw UUIDs, `campaign.name`, `request_text`, `kind`, `platform`, PII, or finance), deterministic `(bucket, due_on, canonicalId)` sorting, 50-item truncation, internal `EvidenceMap`, and SHA-256 `contextHash`.
  - `apps/worker/src/ai/validator.ts` exporting `validateAiPulseOutput` and `ENUM_COMPATIBILITY_MATRIX`, enforcing all 6 checks: (1) schema, 16 KB size, required `finishReason === "stop"` (rejecting `undefined`, `"length"`, `"content_filter"`, `"other"`), recursive forbidden keys, (2) enum compatibility matrix, (3) `EvidenceMap` existence, uniqueness, campaign/agency scoping, and bucket rules, (4) source consistency, sequential ranks, priority ordering (`critical > high > medium > low`), tie-break precedence, `overall_priority`, and mandatory priority constraints, (5) attention-flag completeness/deprioritization, and (6) `optional_commentary === null` in release 1.
  - Unit tests: `apps/worker/test/ai-context-builder.test.mjs` (6 tests) and `apps/worker/test/ai-validator.test.mjs` (4 tests).
- **Tests executed & results:**
  - `npm run lint`: passed (`exit 0`).
  - `npm run typecheck`: passed (`@isha/web` + `@isha/worker`, `exit 0`).
  - `npm test`: passed (`@isha/web`: 6 files / 21 tests passed; `@isha/worker`: 35 tests passed — 6 Context Builder tests + 4 Validator tests + 5 Stage 3 schema tests + 7 Stage 2 fixture tests + 13 existing worker tests, `exit 0`).
  - `npm run build`: passed (`@isha/web` Next.js production build, `exit 0`).
- **Acceptance criteria:** Met — 100% pass across privacy stripping, 36-fixture golden parity, incompatibility/ordering/priority negative cases, and strict TypeScript/ESLint checks.

### Stage 5 — Deterministic fallback renderer **[Completed — Deterministic Renderer Implemented & Verified]**
- **Prerequisites:** Stages 3 and 4 complete.
- **Deliverables:**
  - `apps/worker/src/ai/fallback-renderer.ts` exports `renderDeterministicFallback` (and `renderFallback` as the module alias) and renders `pulse-output-v1` strictly from `PulseResult` plus the trusted `BuiltAiPulseContext` / `EvidenceMap`.
  - Unit tests: `apps/worker/test/ai-fallback-renderer.test.mjs` covers all 36 original Stage 2 fixtures plus isolated `PULSE_FIXTURE_037`, validator pass-through, fixture finding-type and overall-priority parity, repeatability, attention-flag coverage, evidence handles, commentary hygiene, and empty/truncated evidence edge cases.
- **Fallback behaviour:**
  - Every source attention flag is represented by exactly one matching finding; no attention flag is silently dropped or represented by deprioritized output.
  - The renderer emits only the existing compatibility-matrix reason/action values and uses `CAMPAIGN_001` or one valid bucket-scoped `EVIDENCE_XXX` handle. It never emits campaign names, deliverable names, raw IDs, dates, counts, or generated commentary.
  - Evidence handles are selected deterministically: overdue findings use the first overdue evidence item, upcoming findings use the first upcoming evidence item, near-end findings use the first open evidence item (if any), and campaign-only findings use `CAMPAIGN_001`.
  - Findings sort by severity weight, then fixed finding-type precedence. Sequential ranks are reassigned after sorting, and `overall_priority` is the first-ranked finding priority.
- **Founder-approved deterministic priority rules used for fallback rendering:**
  - Exactly 1 overdue deliverable: overdue finding `high`.
  - 2 or more overdue deliverables: overdue finding `critical`.
  - Campaign end date passed without overdue deliverables: campaign-end finding `high`.
  - Campaign end date passed with overdue deliverables: campaign-end and overdue findings `critical`.
  - Near-end incomplete: `high`; roster gap: `medium`; upcoming deadlines: `medium`; on-track: `low`.
  - Isolated coverage: `PULSE_FIXTURE_037` represents exactly 2 overdue deliverables, no campaign-end risk, no roster gap, and an expected critical overdue finding and overall priority.
  - These priority choices are limited to fallback rendering and remain compatible with the existing mandatory architecture constraints.
- **Known limitations:**
  - No LLM, provider, network, credentials, randomness, or wall-clock fallback dependency is used.
  - A near-end-incomplete finding with no open eligible deliverable uses `CAMPAIGN_001`, consistent with the Stage 4 validator. With open eligible deliverables, it uses a valid open evidence handle.
  - The fallback intentionally emits no `deprioritized_flags`; all source attention flags are represented directly.
  - This stage does not integrate the fallback into the run processor or add provider execution (deferred to Stage 6).
- **Tests executed & results:**
  - `npm run lint`: passed (`exit 0`).
  - `npm run typecheck`: passed (`@isha/web` + `@isha/worker`, `exit 0`).
  - `npm run test -w @isha/worker`: passed (38 tests, `exit 0`; all 37 golden fixtures passed fallback schema and Stage 4 validator checks, including isolated `PULSE_FIXTURE_037`).
  - `npm run build`: passed (`@isha/web` Next.js production build, `exit 0`).
- **Acceptance criteria:** Met — all 36 original Stage 2 fixtures and isolated `PULSE_FIXTURE_037` produce repeatable, schema-valid, evidence-valid deterministic fallback outputs; every source attention flag is represented; overall priority and top-ranked finding agree; `optional_commentary` is always null; no provider/network dependency is introduced.

### Stage 6 — Prompt template and thin provider adapter with mock provider **[Completed — Prompt, Provider Abstraction, Mock, Retry & Circuit Breaker Verified]**
- **Prerequisites:** Stages 3, 4, and 5 complete.
- **Deliverables:**
  - `apps/worker/src/ai/prompt.ts`: `pulse-prompt-v1`, canonical JSON serialization, typed `PulsePromptRequest`, strict existing `pulse-output-v1` JSON schema, null-commentary instruction, evidence/fact/action restrictions, and input-as-data privacy instructions.
  - `apps/worker/src/ai/provider.ts`: provider-independent `StructuredLlmRequest<TOutput>`, `ProviderCallOutcome<TOutput>`, `StructuredLlmProvider`, bounded 429 retry helper, injectable sleep mechanism, and existing provider/model/usage/latency/status fields.
  - `apps/worker/src/ai/mock-provider.ts`: deterministic mock outcomes for valid output, malformed JSON, invalid schema candidate content, non-stop finish reasons, 429, 401, 403, 5xx, timeout, explicit/already-aborted cancellation, and unknown usage.
  - `apps/worker/src/ai/circuit-breaker.ts`: small process-local CLOSED/OPEN/HALF_OPEN breaker. It counts timeout/network/persistent 5xx outage failures, excludes 429, 401/403, malformed JSON, and validation failures, and supports cooldown probe recovery.
  - `apps/worker/src/processor.ts`: `withTimeout` now passes `AbortSignal` to underlying work, handles already-aborted callers, aborts underlying work on processing timeout or shutdown, and cleans up timer/listeners.
  - `apps/worker/test/ai-provider.test.mjs`: prompt/privacy typing, mock outcome, existing-schema/validator rejection, 429 retry bounds, auth no-retry, circuit-breaker isolation/recovery, fallback availability, and cancellation tests.
- **Outcome contract decisions:**
  - Malformed JSON is `invalid_json`.
  - Valid JSON that fails `aiPulseOutputSchema` or `validateAiPulseOutput` is rejected through the existing success candidate plus validation path, never counted as an outage.
  - Timeout/abort/network interruption is `timeout_or_abort` with `usageKnown: false` when dispatch produced no definitive usage response.
  - 429 uses at most one retry and only when `Retry-After` fits the remaining AI-stage budget minus the 5-second minimum call budget.
  - 401/403 are `auth_config`, never retried.
- **Circuit-breaker rules:** Only timeout/network interruption and persistent 5xx count toward outage state. The default threshold is 5 consecutive outage failures or at least 50% over the last 10 calls. 429, auth configuration, malformed JSON, and validator rejection do not affect outage state. OPEN calls wait for a 60-second cooldown; the next probe succeeds to CLOSED or failure reopens.
- **HALF_OPEN probe rules:** After the OPEN cooldown, exactly one probe may execute. A qualifying timeout/network/5xx probe immediately returns the breaker to OPEN and restarts the cooldown. A successful probe resets consecutive outage errors and returns the breaker to CLOSED. A second call is blocked while a probe is already in flight or while cooldown is active.
- **Cancellation behavior:** The mock and timeout primitive observe `AbortSignal`; already-aborted calls return immediately, timeout aborts underlying work, caller/shutdown abort reaches underlying work, timers/listeners are cleaned, and abort is not reported as successful output.
- **Tests executed & results:**
  - `npm run lint`: passed (`exit 0`).
  - `npm run typecheck`: passed (`@isha/web` + `@isha/worker`, `exit 0`).
  - `npm run test -w @isha/worker`: passed (45 tests, `exit 0`; includes 7 focused Stage 6 provider tests and all Stage 1–5 tests).
  - `npm run build`: passed (`@isha/web` Next.js production build, `exit 0`).
- **Acceptance criteria:** Met — prompt construction, privacy exclusions, mock outcomes, existing validator integration, bounded retry, cancellation, breaker behavior, and deterministic fallback availability are verified without a provider SDK or network call.
- **Deferred work:** At Stage 6 completion, Stage 7 and all later work were deferred. Stage 7 is now complete; no real provider SDK, Stage 8 benchmark/vendor/privacy review, Stage 9 worker orchestration/persistence/budget integration, or UI changes are implemented.

### Stage 7 — Evaluation rubric and acceptance thresholds **[Completed — Locked Before Provider Benchmarking]**
- **Prerequisites:** Stages 2–6 complete.
- **Deliverables:**
  - Locked human rubric (Section 14.2) with Severity 0/1/2 definitions, eight structured-review dimensions, reviewer steps, examples, and independent scoring/adjudication rules.
  - Frozen release gates in Section 14.3, retaining every originally proposed threshold and keeping all measured-results entries `NOT MEASURED`.
  - Reusable deterministic evaluator `apps/worker/src/ai/evaluation.ts`, schema-validated fixture loader, and `apps/worker/scripts/evaluate-golden.mjs`; execute with `npm run evaluate -w @isha/worker` (human-readable summary on stderr and machine-readable JSON on stdout).
  - Focused tests in `apps/worker/test/ai-evaluation.test.mjs` for valid fixture scoring and full-validator acceptance, exact rejection/error-code aggregates, targeted invalid output rejection (schema/enum, compatibility, evidence, flags, priority/order, duplicates, commentary), provider failures, empty denominators, repeatability, mock-only transport, and separation of automated vs human/model measurements.
- **Dry-run:** 37 golden fixtures and 37 deterministic mock calls; all eight fixture checks passed 37/37; the complete validator accepted all 37 fixture candidates (37 evaluated, 37 accepted, 0 rejected); all 11 targeted negative mutations were rejected. These mutations are not exhaustive security proof. Human review, refusal/truncation, provider latency, and actual model quality remain `NOT MEASURED`. See Section 14.3.
- **Validation:** `npm run lint` passed (exit 0); `npm run typecheck` passed for web and worker (exit 0); `npm run test -w @isha/worker` passed (54/54 tests, exit 0); `npm run build` passed (web production build, exit 0); `npm run evaluate -w @isha/worker` completed (exit 0; 37/37 validator acceptance and 11/11 targeted negative mutations rejected).
- **Acceptance criteria:** Met — rubric and thresholds remain locked, fixture agreement is distinct from full-validator eligibility, execution failures are explicit and fail the CLI, the runner is reproducible and denominator-safe, and the mock dry-run claims no real-model quality result.

### Stage 8 — Candidate-provider privacy review and benchmarking **[Infrastructure Implemented; Real Benchmark Incomplete]**
- **Prerequisites:** Stage 7 locked; founder approves candidate provider list and budget. Candidate review is documented in `docs/14-phase-2a-task-3-stage-8-provider-review.md`; account-specific quota, billing, and local runtime remain unverified.
- **Implementation:** Added `apps/worker/src/ai/benchmark.ts`, `apps/worker/src/ai/benchmark-providers.ts`, `apps/worker/scripts/benchmark-provider.mjs`, and the `benchmark` worker script. The CLI and runner both require `BENCHMARK_ZERO_COST === "true"` and revalidate exact model, quota-evidence, and billing/local-only gates before any request; regression tests prove an injected provider is not called when the setting is absent or invalid. Checkpoint identity includes the validator hash. Checkpoints preserve attempt-level provider failures across resumes, while fixture scores remain one latest result per fixture and never increase human-review sample counts. The harness is sequential, uses only the 37 synthetic Stage 2 fixtures, sends the existing `pulse-output-v1` schema, uses a 20-second timeout, waits at least 8 seconds between requests, stops on provider error, and performs no automatic retries. Checkpoints/reports default outside the repository and exclude raw prompts, responses, secrets, and raw provider errors. Reports include per-metric denominators, separate input/output token sample counts, latency samples, and explicit unavailable values.
- **Mocked coverage:** Gemini, Groq, and loopback-only Ollama request/response adapters are tested with mocked transports; these tests establish local request construction and normalization only, not live API/schema compatibility or model quality.
- **Current run:** `npm run benchmark -w @isha/worker` exited 0 in preflight-only mode with `status: blocked`, `attempted: 0`, and `networkAccess: false`. Hosted free quota/billing is unverified for Gemini and Groq; local Ollama is unverified. No provider request or human review was performed. The dataset has 37 synthetic fixtures; the required 50-sample human-review gate remains **incomplete at 0/50**. The Stage 7 mock evaluation remains a separate deterministic fallback dry-run and is not a provider benchmark.
- **Validation:** `npm run lint` passed (exit 0); `npm run typecheck` passed for web and worker (exit 0); `npm run test -w @isha/worker` passed (68/68, exit 0); `npm run build` passed (web production build, exit 0); `npm run evaluate -w @isha/worker` passed (37/37 mock candidates accepted by the complete validator; 11/11 targeted negative mutations rejected); `npm run benchmark -w @isha/worker` completed preflight-only (exit 0, blocked, zero attempts).
- **Acceptance criteria:** Not met. A real benchmark, at least 50 human-reviewed samples, verified zero-cost account/runtime status, locked-gate measurements, and founder-approved primary-provider selection are still required. Stage 9 and Stage 10 remain deferred; do not start Stage 9 until Stage 8 is accepted.

### Stage 9 — Single-provider integration into the existing worker **[Not Started]**
- **Prerequisites:** Stage 8 primary provider approved.
- **Deliverables:** Concrete single-provider adapter implementation; integration in `apps/worker/src/processor.ts` wiring `AbortSignal.any`, lease budget derivation, operational guard, circuit breaker, kill switch, and decoupled assessment/completion/budget flow behind typed worker store interfaces (mocked until Stage 10 adds the SQL implementation).
- **Tests:** Worker unit and mocked-provider integration tests covering `AbortSignal` on timeout/shutdown, crash-recovery behavior, and decoupled completion.
- **Acceptance criteria:** All worker unit tests, `lint`, and `typecheck` pass with zero prompt/secret logging.

### Stage 10 — Separate assessment persistence and shadow-mode evaluation **[Not Started]**
- **Prerequisites:** Stage 9 complete; founder approves budget caps and retention policy.
- **Deliverables:** SQL migration creating `agent_ai_assessment_metadata`, `agent_ai_assessment_payloads`, `agent_ai_legal_holds`, `agent_ai_payload_purges`, `agent_ai_deidentified_cost_ledger`, `agent_ai_erasure_audit`, `agent_ai_budget_reservations`, `agency_ai_usage_daily`, roles (`isha_retention_admin`, `isha_ai_reviewer`), and fenced RPCs (including upsert-then-lock daily usage initialization, strict non-negative settlement validation, `offboard_agency_ai_records`, and late `reconciled_known` settlement); shadow-mode execution and evaluation report across >= 50 shadow runs.
- **Tests:** Disposable PostgreSQL authorization/concurrency/fencing/reconciliation/retention/offboarding/shadow-isolation suite (`tests/database/`) + local worker integration tests + end-to-end shadow verification.
- **Acceptance criteria:** All DB/worker suites pass; shadow runs meet locked Stage 7 release gates; zero `authenticated` shadow leakage verified.

### Post-Stage-10 Gated Follow-Up — Controlled Command Center UI integration **[Not Started]**
- **Prerequisites:** Stage 10 shadow-mode release gates passed and explicit founder UI sign-off (active-campaign filtering, single-campaign selection rule, viewer read-only behavior).
- **Deliverables:** Scoped `create_agent_run` server action, Command Center Composer/Execution Presentation wiring, deterministic source rendering of structured findings (with `optional_commentary` disabled in initial release), and fallback indicator.
- **Tests:** Web unit tests, Playwright desktop + `390 x 844` mobile tests with inspected screenshots per `docs/06-design-standard.md`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.
- **Acceptance criteria:** Visual and security checks pass with zero unlabelled AI prose and zero cross-tenant/viewer leaks.

---

## 18. Acceptance criteria (Architecture Phase)

This revised architecture specification is complete when:
1. All seven review areas (structured output & factual validation, 10-stage dependency order, metadata/payload retention split, atomic reservation & post-lease settlement, process-local circuit breaker, decoupled assessment recording & completion, and shadow-mode DB isolation) are specified without internal contradictions.
2. Repository-specific claims remain verified against actual files on branch `phase-1b-agency-operations`.
3. Technical decisions incorporated are clearly separated from unresolved founder decisions and unverified external assumptions.
4. No application code, SQL migrations, hosted Supabase state, or existing git worktree changes have been altered.

---

## 19. Risks and unresolved decisions

| Risk / Open Item | Severity | Details & Mitigation |
| --- | --- | --- |
| **Future commentary activation risk** | High | Disabled (`null`) in the first release to eliminate unverified prose risk. If reconsidered later, regex/length hygiene cannot prove semantic truth; requires `"Unverified AI commentary"` labelling and passing the retained `0%` Severity-2 human release gate. |
| **Unverified provider pricing, ZDR, DPA & residency** **[Unverified Assumption]** | High | External vendor terms are not verified here. Must be verified in Stage 8 before non-synthetic data or production use. |
| **Unknown-outcome cost & soft-cap overshoot** | Medium | Crash or timeout after HTTP dispatch leads to `settled_unknown` (non-refunded), and estimate drift or concurrent runs may slightly exceed daily caps on the final in-flight call. Mitigated by conservative upper-bound `reserved_cost_usd` and tight per-agency caps. |
| **Backup-window lag on payload purge** **[Unverified Assumption]** | Medium | Live payloads are purged immediately via `isha_retention_admin`, but PITR/backups persist until backup rotation expiry. Must be reflected in privacy/retention disclosures. |
| **Command Center active-campaign & viewer mismatch** | Medium | `getCampaignContext` returns `draft`/`completed` campaigns, `CommandCenter` defaults to `"all"` and renders for `viewer`s, while `create_agent_run` requires one active non-draft/non-completed campaign and `owner`/`admin`/`manager` role. Resolved in Post-Stage-10 UI stage. |
| **Hosted Phase 2A migration unapplied** | Medium | `20261217093631_agent_execution_foundation.sql` and out-of-band `isha_agent_worker` credentials remain unapplied on hosted Supabase (**[Verified Existing]**). |
| **`request_text` length mismatch** | Low | SQL enforces `1..2000` chars while `apps/worker/src/context.ts` allows `1..4000`. Align in Stage 9/10 without weakening SQL bounds. |

---

## 20. Founder approvals required before implementation

### Founder approvals recorded
- **Stage 1 strict privacy boundary (Founder Approved):** `campaign.name`, `request_text`, `deliverables.kind`, and `deliverables.platform` must **never** leave ISHA-B1 in Task 3 external model requests (alongside all raw UUIDs, PII, finance/contract records, and outreach messages).

### Technical decisions incorporated in this architecture
- Structured, evidence-bound closed-enum contract (`pulse-output-v1`) with an explicit `finding_type -> reason_code -> permitted_action_type` compatibility matrix, deterministic priority ordering & `finding_type` tie-break precedence, mandatory priority constraints, and deterministic source rendering.
- `optional_commentary` disabled (`null`) by default for the initial release, while keeping the nullable schema slot and human evaluation rubric for future reconsideration.
- 10-stage dependency sequence (Stages 1–10) with Command Center UI held as a post-Stage-10 gated follow-up.
- Split persistence (`agent_ai_assessment_metadata` immutable; `agent_ai_assessment_payloads` purgeable only by `isha_retention_admin` with legal holds and purge audit log; `ON DELETE RESTRICT` FKs with explicit `offboard_agency_ai_records` RPC separating payload deletion, monthly de-identification in `agent_ai_deidentified_cost_ledger`, and full erasure).
- Atomic `(run_id, attempt_no)` budget reservation with upsert-then-lock initialization of `agency_ai_usage_daily`, database-level non-negative validation, `not_sent` / `settled_known` / `settled_unknown` / `reconciled_known` outcomes, no auto-refund on unknown outcomes, once-only late reconciliation against the original `(agency_id, usage_date)` window, and post-lease-safe idempotent settlement.
- Process-local provider-level circuit breaker (separating `429` + `Retry-After`, `401`/`403` hard stops, and excluding validation failures).
- Decoupled, idempotent `record_agent_ai_assessment` and `complete_agent_run` with `(run_id, context_hash)` retry reuse.
- Zero `authenticated` `SELECT` access to shadow tables; only validated assessments persisted to payload storage.

### Unresolved founder decisions requiring sign-off
1. **Candidate providers & vendor privacy/residency rules (required before Stage 8):** Approve candidate providers for benchmarking and minimum vendor DPA / ZDR / regional residency criteria.
2. **Per-agency daily budget caps & kill-switch defaults (required before Stage 10):** Approve initial daily call cap (e.g., `50` calls/day/agency) and daily USD ceiling per agency.
3. **Payload retention period, small-group suppression & offboarding legal policy (required before Stage 10):** Approve `payload_expires_at` window (e.g., `90` days), whether tenant offboarding uses `deidentify_cost_ledger` (monthly de-identified totals) or `full_erasure`, and small-group suppression threshold (`k`) if external/long-term anonymized reporting is ever required (subject to legal-hold rules and PITR backup rotation).
4. **Command Center single-campaign scope (required before Post-Stage-10 UI):** Confirm disabling `"All campaigns"` for Command Center delegation until multi-campaign aggregation is designed.
5. **Future commentary reconsideration (deferred post-initial release):** Any future proposal to enable `optional_commentary` requires explicit founder approval and passing the retained human evaluation rubric (`0%` Severity 2, `<= 2%` Severity 1).
