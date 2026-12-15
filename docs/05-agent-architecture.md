# ISHA-B1 | Agent architecture v0.1

This describes later phases. The [Phase 0 decisions](07-phase-0-decisions.md) select PostgreSQL-backed jobs and a separate Node worker for durable execution.

## Controlled execution, not an agent swarm
One orchestrator, typed workflow registry and role labels. Roles are capability groupings, not independent always-running agents. Operations Manager routes; Campaign Coordinator reconciles; Contract Analyst extracts facts; Outreach Specialist drafts; Reporting Specialist summarizes. Research, Content and Finance roles are future capabilities beyond P0 manual evidence and approved fee facts.

## Run lifecycle
queued → planning → executing → verifying → succeeded. A step requiring approval pauses at awaiting_approval and resumes only on valid decision. failed and cancelled are terminal; rejected action is recorded as not performed and run outcome must reflect it. A retry creates an explicit attempt or linked run; never silently repeat completed effects. Persist the plan and step results. Preserve attempt, approval decision and evidence revision history. Record authorization, execution and verification as distinct states. Expose concise progress and evidence to users.

## Registered P0 workflows
| Workflow | Tools and output |
|---|---|
| extract obligations | read_document → extract_facts → validate_evidence → review queue |
| review campaign | read_campaign → reconcile_campaign → upsert_exception → upsert_task (if allowed) |
| prepare follow-ups | read_exception → draft_reminder → save draft; no send |
| weekly report | read_campaign → calculate_metrics → generate_report → verify snapshot |

Intent routing returns workflow enum, campaign ID, missing inputs, requested scope. Unknown intent returns unsupported; ambiguous scope asks clarification. Tool schema includes name, typed inputs/outputs, permission, side-effect class, timeout and effect key. Server injects tenant and actor, never accepts model-supplied identity. Model output is untrusted JSON; validate schema, allowed workflow, IDs and source references. Reject arbitrary URLs, shell, SQL and unregistered tools. Limit plan length and model calls; proposed 3 calls per extraction attempt, 2 transient retries, configurable token/cost cap. No real external communication or payment tool in P0.

## Evidence and reconciliation
Parse PDF/TXT/CSV; proposed 10 MB, 100 PDF pages, 5,000 CSV rows. Reject scanned-only PDFs with clear recovery. Extract candidate facts with exact source version, page/row, excerpt, unknown fields and review status. Validate locators and excerpts; human accepts/edits/rejects. Only approved current facts become obligations. Match explicit creator and deliverable IDs, count distinct accepted evidence, evaluate due date in campaign timezone. Fulfilled when accepted count meets quantity; mismatch when explicit contradictory evidence exists; overdue when incomplete and deadline passed with reliable coverage; missing when confirmed absent in complete current tracker before deadline; unknown when coverage or identity is uncertain. Record late fulfillment separately. Precedence and coverage thresholds must be tested and agreed. Never fabricate missing metrics.

## Approval and memory
Read/analyze scoped data automatically; reversible internal tasks only under configured permission. Draft creation is not sending. Approval binds exact canonical payload hash, agency, action, run/step, actor decision and expiry; changed payload requires new approval. Recheck current permission at execution. Structured memory consists of approved facts, campaign records, preferences and run history. Retrieve only authorized records; no vector store needed initially. Source revisions mark dependent facts stale. Keep evidence and report snapshots immutable; define retention before pilot.

## Failure handling and tests
Timeout: bounded retry; invalid JSON: reject or bounded repair; missing document: actionable failure; revoked actor: stop; stale approval: request new decision; cancelled run: withdraw pending approvals, preserve completed effects. Test injection in PDF, invalid model output, cross-tenant IDs, unknown intent, concurrent reconciliation, restart after effect commit, expired approval, cancellation, exact report counts and missing data. Mock model adapter for deterministic tests; separately test real provider against labeled extraction fixtures. Track latency, tokens, cost, correction rate and exceptions; no fabricated AI accuracy metrics.
