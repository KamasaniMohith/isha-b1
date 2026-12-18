# ISHA-B1 | Phase 2A Task 3 — Stage 1: Context Allow-list and Privacy Contract

18 December 2026 · Stage 1 Governance & Privacy Specification

> **Document status:** Stage 1 architecture and privacy contract ONLY. No application code, SQL migrations, provider SDKs, or external model calls have been implemented.
>
> **Parent specification:** [Phase 2A Task 3 AI Intelligence Architecture](13-phase-2a-task-3-ai-intelligence-architecture.md)
>
> **Verified repository baseline (branch `phase-1b-agency-operations`):**
> - Worker context RPC: `public.read_agent_run(uuid, uuid)` in `supabase/migrations/20261217093631_agent_execution_foundation.sql`
> - Worker context schema & execution: `apps/worker/src/context.ts`, `apps/worker/src/campaign-pulse.ts`, `apps/worker/src/result.ts`
> - Shared domain calculations: `packages/agency-domain/src/index.ts`
> - Agency & outreach schemas: `supabase/migrations/20261215120742_workspace_foundation.sql`, `20261215120748_private_workspace_storage.sql`, `20261216014823_agency_operations.sql`, `20261216103247_outreach_operations.sql`

---

## 1. Purpose and enforcement boundary

`public.read_agent_run` returns scoped campaign operational context to the `@isha/worker` process (`isha_agent_worker`), including database UUIDs (`run_id`, `agency_id`, `actor_id`, `campaign_id`, `deliverables[].id`), `campaign.name`, `request_text`, and free-text `deliverables.kind` / `deliverables.platform` (**[Verified Existing]**).

This Stage 1 contract defines the **strict external boundary** between internal ISHA-B1 worker memory and any external LLM provider for Task 3 (`campaign-pulse`). Privacy enforcement is **structural and deterministic in code** (allow-list projection + `.strict()` Zod parsing + handle mapping)—never reliant on prompt instructions.

---

## 2. Permitted external model input (`AiPulseInput` / `pulse-input-v1`)

Only the fields listed below are permitted inside the serialized JSON payload sent to an external LLM provider. Every field is either derived by `@isha/agency-domain` / the worker or copied from a closed, non-PII operational parameter.

| Field Name | Type | Source in Existing App | Derived vs. Direct | Why the Model Needs It | Transformation / Normalization / Truncation |
| --- | --- | --- | --- | --- | --- |
| `schema_version` | `"pulse-input-v1"` (literal) | Static contract constant | Derived (static) | Pins input structure to prompt/validator contract | Exact literal string |
| `campaign_ref` | `"CAMPAIGN_001"` (literal) | Static opaque alias for `read_agent_run.campaign_id` | Derived (static alias) | Gives campaign-level findings (`roster_gap`, `campaign_end_elapsed`, `on_track`) an evidence handle without leaking `campaigns.id` | Replaces raw UUID; never uses `campaign.name` |
| `local_date` | `string` (`YYYY-MM-DD`) | `localDate(new Date(context.as_of), context.timezone)` via `packages/agency-domain/src/index.ts` | Derived | Establishes local calendar reference date for deadline urgency | Formatted in `agency.timezone`; raw sub-second `as_of` omitted |
| `timezone` | `string` (`1..100`) | `agent_runs.timezone_used` (copied from `agencies.timezone` by `claim_agent_run`, checked against `pg_catalog.pg_timezone_names` in `read_agent_run`) | Direct (validated IANA name) | Contextualizes local-date deadline interpretation | Validated IANA zone name only |
| `campaign.status` | `"planning" \| "sourcing" \| "recruitment" \| "production" \| "review" \| "publishing" \| "reporting"` | `read_agent_run.campaign.status` (`public.campaign_stage`) | Direct (active stages only) | Guides prioritization by lifecycle phase (e.g., sourcing vs. review/publishing) | `draft`, `completed`, `archived` rejected pre-context by `lock_agent_run_context` & `isActiveCampaign` |
| `campaign.ends_on` | `string` (`YYYY-MM-DD`) `\| null` | `read_agent_run.campaign.ends_on` (`campaigns.ends_on`) | Direct | Indicates planned campaign end date | ISO `YYYY-MM-DD` or `null` |
| `campaign.days_until_end` | `number` (int) `\| null` | Calendar-day difference `ends_on - local_date` | Derived | Eliminates LLM date math for end-date proximity | Signed integer (`< 0` past due, `0` today, `> 0` remaining) or `null` |
| `campaign.creator_target` | `number` (int `>= 0`) | `read_agent_run.campaign.creator_target` (`0..100000`) | Direct | Baseline target explaining `roster_gap` severity | Non-negative integer |
| `campaign.deliverable_target` | `number` (int `>= 0`) | `read_agent_run.campaign.deliverable_target` (`0..100000`) | Direct | Baseline target explaining `near_end_incomplete` risk | Non-negative integer |
| `counts.roster` | `number` (int `>= 0`) | `campaignProgressWithEvidence(...).progress.roster` | Derived | Active roster size (excludes `declined` and `archived`) | Non-negative integer |
| `counts.confirmed` | `number` (int `>= 0`) | `campaignProgressWithEvidence(...).progress.confirmed` | Derived | Assignments in `confirmed`, `active`, or `completed` | Non-negative integer |
| `counts.deliverables` | `number` (int `>= 0`) | `campaignProgressWithEvidence(...).progress.total` | Derived | Total non-cancelled deliverables | Non-negative integer |
| `counts.complete` | `number` (int `>= 0`) | `campaignProgressWithEvidence(...).progress.complete` | Derived | Deliverables in `published` stage | Non-negative integer |
| `counts.overdue` | `number` (int `>= 0`) | `campaignProgressWithEvidence(...).progress.overdue` | Derived | Open deliverables with `due_on < local_date` | Non-negative integer |
| `counts.upcoming` | `number` (int `>= 0`) | `campaignProgressWithEvidence(...).progress.upcoming.length` | Derived | Open deliverables due `local_date..local_date + 6` (7 calendar dates; `+7` excluded) | Non-negative integer |
| `assignment_status_counts` | Closed object of `participation_stage` counts (`shortlisted`, `invited`, `confirmed`, `active`, `completed`, `declined`, `archived` -> int `>= 0`) | Aggregated from `read_agent_run.assignment_statuses` (`campaign_creators.status`) | Derived | Shows whether staffing gap is uninvited shortlist vs. pending invites | Aggregated histogram only; zero row-level records or creator IDs |
| `deliverable_status_counts` | Closed object of `deliverable_stage` counts (`pending`, `submitted`, `in_review`, `revision_requested`, `approved`, `published`, `cancelled` -> int `>= 0`) | Aggregated from `read_agent_run.deliverables[].status` | Derived | Distinguishes unsubmitted (`pending`) from reviewer bottlenecks (`submitted`, `in_review`) | Aggregated histogram across all campaign deliverables |
| `attention_flags` | Array of `"Overdue deliverables" \| "Missing creator assignments" \| "Campaign end date passed" \| "Incomplete deliverables near campaign end"` | `campaignProgressWithEvidence(...).progress.attention` | Derived | Pre-computed deterministic risk flags that AI must rank/address or explicitly deprioritize | Closed enum array from `@isha/agency-domain`; deduplicated |
| `evidence_items` | Array (`max 50`) of `{ handle, bucket, status, due_on, days_delta }` | Filtered/sorted from open deliverables in `read_agent_run.deliverables` | Derived + anonymized | Binds AI findings to specific open deadlines/stages without UUIDs or free text | Open deliverables only (`pending`, `submitted`, `in_review`, `revision_requested`, `approved`); sorted & capped at `50` |
| `evidence_items[].handle` | `string` (`/^EVIDENCE_\d{3}$/`) | Sequential handle assigned by Context Builder (`EVIDENCE_001..050`) | Derived | Opaque citation key replacing `deliverables.id` | Zero-padded 3 digits (`001`..`050`) |
| `evidence_items[].bucket` | `"overdue" \| "upcoming" \| "open_other"` | Derived from `due_on` vs. `local_date` and `local_date + 6` | Derived | Enforces bucket-accurate finding citations | `overdue` (`< local_date`), `upcoming` (`0..+6`), `open_other` (`>+6`) |
| `evidence_items[].status` | `"pending" \| "submitted" \| "in_review" \| "revision_requested" \| "approved"` | `deliverables.status` (open stages only) | Direct (open subset) | Distinguishes creator-overdue vs. internal-review-overdue items | Excludes `published` and `cancelled` |
| `evidence_items[].due_on` | `string` (`YYYY-MM-DD`) | `deliverables.due_on` | Direct | Grounds urgency ordering | ISO `YYYY-MM-DD` |
| `evidence_items[].days_delta` | `number` (int) | Calendar-day difference `due_on - local_date` | Derived | Eliminates LLM date subtraction (`-3` = 3 days overdue, `0` = due today) | Signed integer |
| `evidence_truncated` | `boolean` | `openDeliverables.length > 50` | Derived | Informs model/validator that open items exceeded handle cap | Boolean |
| `omitted_evidence_count` | `number` (int `>= 0`) | `Math.max(0, openDeliverables.length - 50)` | Derived | Preserves count awareness when `evidence_truncated === true` | Non-negative integer |

---

## 3. Explicit exclusions

### 3.1 Fields loaded into worker by `read_agent_run` that MUST NEVER leave ISHA-B1

| Source Field (`read_agent_run`) | Database Origin / Constraint | Risk / Reason for Exclusion |
| --- | --- | --- |
| `run_id`, `agency_id`, `actor_id`, `campaign_id` | `agent_runs` UUIDs | Raw tenant, user, and record identifiers |
| `deliverables[].id` | `deliverables.id` UUID | Raw database record identifier (replaced by `EVIDENCE_001..N`) |
| `as_of` | `agent_runs.as_of` (`timestamptz`) | Sub-second execution timestamp (replaced by `local_date`) |
| `campaign.name` | `campaigns.name` (`2..120` chars free text; `1..200` in `context.ts`) | Frequently contains client/brand names or commercial identifiers **(Founder-approved exclusion)** |
| `request_text` | `agent_runs.request_text` (`1..2000` chars in SQL; `1..4000` in `context.ts`) | Untrusted user prompt; primary prompt-injection and accidental PII/fee-paste vector **(Founder-approved exclusion; alignment of `2000` vs `4000` limit deferred to Stage 9/10 without weakening SQL)** |
| `deliverables[].kind` | `deliverables.kind` (`2..80` chars free text in SQL; `1..64` in `context.ts`) | Unvalidated free text (not an enum); may hold creator names or private campaign tags **(Founder-approved exclusion)** |
| `deliverables[].platform` | `deliverables.platform` (`2..40` chars free text in SQL; `1..64` in `context.ts`) | Unvalidated free text (not an enum); may hold custom channel/account identifiers **(Founder-approved exclusion)** |

### 3.2 Additional database tables & sensitive fields excluded at the DB/RPC layer

Inspected across all migrations (`20261215120742` through `20261217093631`). `isha_agent_worker` has zero table grants and `read_agent_run` never selects any of the following:

- **Workspace & identity PII:** `agencies.name`, `agencies.created_by`, `agencies.creation_request_id`, `profiles`, `auth.users` (`email`, metadata), `memberships` (`user_id`, `role`, `finance_access`), `audit_events` (`actor_id`, `details`, `correlation_id`).
- **Client records:** `clients` (`name`, `industry`, `website`, `contact_name`, `contact_email`, `contact_phone`, `notes`).
- **Additional campaign free text & links:** `campaigns.client_id`, `campaigns.manager_id`, `campaigns.objectives` (up to `8,000` chars), `campaigns.brief` (up to `30,000` chars), `campaigns.starts_on`.
- **Creator CRM & personal information:** `creators` (`name`, `email`, `phone`, `location`, `niche`, `tags`, `followers`, `engagement_percent`, `relationship_owner_id`, `notes`), `creator_handles` (`platform`, `handle`, `platform_key`, `handle_key`).
- **Assignment & deliverable free text / evidence URLs:** `campaign_creators.creator_id`, `campaign_creators.requirements` (up to `8,000` chars), `deliverables.assignment_id`, `deliverables.description` (up to `8,000` chars), `deliverables.revision`, `deliverable_history` (`actor_id`, `url`, `notes`, `evidence_label`, `evidence_url`).
- **Financial, contract & commercial data:** `campaign_budgets`, `creator_rates`, `assignment_terms` (`amount`, `currency`, `terms`).
- **Operational activity & outreach communications:** `operational_activity`, `outreach_conversations`, `outreach_sequences`, `outreach_sequence_steps`, `outreach_messages` (`subject`, `body`), `outreach_approval_history` (`reason`, `payload_snapshot`), `outreach_follow_up_queue`.
- **Private storage:** `isha_private.workspace_storage_objects` (`object_key`) and `workspace-private` Storage bucket contents.

---

## 4. `EvidenceMap` contract

1. **Eligible records:** Only open, non-cancelled, non-published deliverables from `read_agent_run.deliverables` (`status` in `["pending", "submitted", "in_review", "revision_requested", "approved"]`) are eligible for `EVIDENCE_XXX` handle assignment. `published` and `cancelled` deliverables are reflected solely in `counts` and `deliverable_status_counts`.
2. **Bucket assignment (aligned with `packages/agency-domain/src/index.ts`):**
   - `overdue` (`bucket_priority = 0`): `due_on < local_date`
   - `upcoming` (`bucket_priority = 1`): `local_date <= due_on <= datePlusDays(local_date, 6)`
   - `open_other` (`bucket_priority = 2`): `due_on > datePlusDays(local_date, 6)`
3. **Deterministic sorting and truncation:**
   - Sort eligible open deliverables by `(bucket_priority ASC, due_on ASC, id ASC)`, where `bucket_priority` is `overdue = 0`, `upcoming = 1`, `open_other = 2`, `due_on` is ISO `YYYY-MM-DD` ascending, and `id` is canonical lowercase UUID ascending (matching `localeCompare` / ASCII code-unit order in `packages/agency-domain/src/index.ts`).
   - Assign sequential zero-padded handles `EVIDENCE_001` through `EVIDENCE_050` to the first `50` items (`max 50`).
   - If `openDeliverables.length > 50`, set `evidence_truncated = true` and `omitted_evidence_count = openDeliverables.length - 50`.
4. **Internal `EvidenceMap` representation (never transmitted to LLM providers):**
   - Holds verified context bindings `{ agency_id, campaign_id, run_id, campaign_ref: "CAMPAIGN_001" }` derived from `read_agent_run` (whose `lock_agent_run_context` and `where d.agency_id = run.agency_id and d.campaign_id = run.campaign_id` guarantee every deliverable belongs to the verified agency and campaign) and `items: Record<Handle, { entity_type: "deliverable", entity_id: string, agency_id: string, campaign_id: string, bucket: "overdue" | "upcoming" | "open_other", due_on: string, status: OpenDeliverableStage }>`.
   - When a validated AI assessment is persisted in Stage 10 (`agent_ai_assessment_payloads.evidence_map_json`), only the handle-to-UUID/bucket mapping is stored (scoped by `agency_id` and `campaign_id` columns on `agent_ai_assessment_metadata` derived from `agent_runs`).
5. **Model referencing & invalid/duplicate handle rejection:**
   - The LLM receives only `CAMPAIGN_001` and `EVIDENCE_001..N` in `AiPulseInput` and cites them in `findings[].evidence_handles`.
   - The validator rejects: (a) any handle absent from `EvidenceMap`, (b) duplicate handles within the same finding, (c) deliverable-scoped findings citing a handle from the wrong bucket (e.g., `overdue_deliverables` citing `upcoming`/`open_other`), and (d) `CAMPAIGN_001` used alone on deliverable-scoped findings when deliverable items exist.
6. **Post-validation resolution:**
   - Deterministic UI/report rendering resolves `EVIDENCE_XXX` through `EvidenceMap` inside ISHA-B1 to internal deliverable UUIDs (which are always verified by `read_agent_run` to belong to `run.agency_id` and `run.campaign_id`). Raw `EVIDENCE_XXX` handles and raw UUIDs are never shown as user-facing copy.

---

## 5. Data minimization and security controls

1. **Strict pre-invocation validation:** `AiPulseInput` is constructed into a fresh object containing only allowlisted fields and immediately parsed with `aiPulseInputSchema.parse(...)` (Zod `.strict()` at every object level). Any extra property, non-enum status, or invalid date aborts before provider invocation.
2. **No arbitrary object serialization:** Provider adapters accept only the parsed `AiPulseInput` type and serialize it via canonical JSON projection—never spreading raw `CampaignPulseContext`, `campaign`, or `deliverables` objects.
3. **Zero sensitive logging:** `apps/worker/src/logger.ts` may log only allowlisted telemetry (`run_id`, `attempt`, `reservation_id`, `context_hash`, `prompt_version`, `schema_version`, `ai_status`, `error_code`, `latency_ms`, `input_tokens`, `output_tokens`). Never log `systemPrompt`, `userPayload`, `request_text`, `campaign.name`, `deliverable.kind`/`platform`, `EvidenceMap`, credentials, or raw database errors.
4. **Worker-only secrets:** Provider API keys reside exclusively in the `@isha/worker` runtime environment—never in `apps/web`, `packages/*`, SQL migrations, or client bundles.
5. **Context hashing & versioning:** Canonical JSON of `AiPulseInput` (fixed key ordering on the allow-listed projection, no volatile whitespace, deterministic sorting of `evidence_items` and `attention_flags`) is hashed with SHA-256 (`context_hash`, 64 lowercase hex chars) and bound to `schema_version = "pulse-input-v1"` and `prompt_version`.
6. **Request size ceiling & truncation:** Handle count is capped at `50` items (`evidence_items.length <= 50`), and serialized `AiPulseInput` UTF-8 byte length must be `<= 16,384` bytes (`16 KB`).
7. **Fail-safe abort on privacy/validation failure:** If `aiPulseInputSchema` parsing, `EvidenceMap` construction, byte-size check, or a defensive UUID/canary guard fails, the worker aborts AI execution immediately (before budget reservation / HTTP dispatch, or settles as `not_sent` if already reserved), records a safe metadata failure code, and completes `agent_runs` via deterministic fallback.

---

## 6. Privacy verification test specification

Automated privacy tests are assigned to their respective implementation stages before live provider usage:

| Test Case | Target Stage | Required Verification |
| --- | --- | --- |
| **1. Excluded-field canary test** | Stage 4 (`apps/worker/test/`) | Populate `CampaignPulseContext` with distinct canary strings in `campaign.name`, `request_text`, `deliverables[].kind`, and `deliverables[].platform` (including synthetic emails, personal names/phones, `@handles`, `$50,000` / `USD 12,500`, brand names, and prompt-injection instructions). Assert none appear in serialized `AiPulseInput` or `context_hash`. |
| **2. Zero-UUID & tenant-ID assertion** | Stage 4 (`apps/worker/test/`) | Assert serialized `AiPulseInput` JSON matches zero UUIDs (`/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i`) and contains none of `run_id`, `agency_id`, `actor_id`, `campaign_id`, or `deliverables[].id`. |
| **3. Strict serialization rejection test** | Stage 4 (`apps/worker/test/`) | Pass extra unexpected properties on `CampaignPulseContext` or a crafted `AiPulseInput` candidate; verify `.strict()` parsing throws before construction succeeds. |
| **4. `EvidenceMap` scoping & integrity test** | Stage 4 (`apps/worker/test/`) | Verify every handle in `EvidenceMap` maps solely to open deliverables from the run's `campaign_id` and `agency_id`, `published`/`cancelled` items never receive handles, `> 50` open items truncate deterministically at `EVIDENCE_050` with `evidence_truncated = true`, and unknown/cross-bucket handles are rejected by the validator. |
| **5. Determinism & `context_hash` test** | Stage 4 (`apps/worker/test/`) | Shuffle input order of `deliverables` and `assignment_statuses` for identical campaign facts and verify `AiPulseInput`, `EvidenceMap` handle assignments, and SHA-256 `context_hash` remain byte-identical. |
| **6. Pre-call abort, logging & fallback test** | Stage 9 (`apps/worker/test/`) | Force invalid context, canary/UUID leakage guard failure, or oversized payload (`> 16 KB`); verify `MockStructuredLlmProvider` call count is `0`, `apps/worker/src/logger.ts` emits no raw context/prompts/secrets, and worker completes deterministically. |
| **7. Cross-agency DB & persistence scoping test** | Stage 10 (`tests/database/`) | Verify `read_agent_run`, `record_agent_ai_assessment`, and `agent_ai_assessment_payloads` derive `agency_id` and `campaign_id` strictly from `agent_runs` and reject cross-agency deliverable/campaign references. |

---

## 7. Stage 1 exit status

- **Specification status:** **Complete.** Stage 1 (`Context allow-list and privacy contract`) is complete as a verified specification in `docs/14-phase-2a-task-3-stage-1-privacy-contract.md`.
- **Founder approval recorded:** The founder has explicitly approved the strict privacy exclusion boundary: `campaign.name`, `request_text`, `deliverables.kind`, and `deliverables.platform` must never leave ISHA-B1 in Task 3 external model requests.
- **Remaining implementation tests (assigned to later stages, not yet implemented):**
  - **Stage 4:** Unit tests #1–#5 (`apps/worker/src/ai/context-builder.ts` and `validator.ts`).
  - **Stage 9:** Worker pre-call abort, redaction logging, and fallback integration test #6 (`apps/worker/src/processor.ts`).
  - **Stage 10:** Disposable PostgreSQL tenant-isolation and `agent_ai_assessment_payloads` scoping test #7 (`tests/database/`).
- **Deferred alignment note:** SQL `agent_runs.request_text` enforces `1..2000` chars while `apps/worker/src/context.ts` accepts `1..4000` chars; aligning these in Stage 9/10 remains tracked without weakening SQL validation.
