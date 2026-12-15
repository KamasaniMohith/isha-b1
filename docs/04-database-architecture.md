# ISHA-B1 | Database architecture v0.1
Proposed logical schema; migrations and RLS tests required before use.

## Conventions
UUID primary keys; timestamptz UTC, campaign IANA timezone for deadline interpretation; numeric(14,2) money with ISO currency; positive integer quantities; created_at/updated_at and version for mutable records. All tenant tables include agency_id NOT NULL and UNIQUE(agency_id,id); foreign keys between tenant tables include agency_id. Archive rather than delete referenced business records. Auth identity uses auth.users. Never use user-editable metadata for roles.

| Table | Key fields / constraints |
|---|---|
| agencies | id, name, timezone, created_by |
| memberships | agency_id, user_id, role, finance_access, revoked_at; unique agency/user |
| brands | agency_id, name, archived_at |
| campaigns | brand_id, name, start_at, end_at, timezone, status, budget, currency; end >= start |
| creators | name, contact, external_id, platform, archived_at; unique agency/platform/external_id when present |
| campaign_creators | campaign_id, creator_id, status; unique agency/campaign/creator |
| documents | campaign_id, kind, title, archived_at |
| document_versions | document_id, object_key, sha256, mime, size, parse_status, uploader; unique agency/document/hash |
| extracted_facts | version_id, field, value_json, locator_json, excerpt, review_status, reviewer, review_reason |
| obligations | campaign_creator_id, fact_id, type, quantity, due_at, fee, currency, rights_start/end, revision, superseded_at |
| deliverables | obligation_id, source_id, status, submitted_at; unique agency/obligation/source_id |
| evidence | deliverable_id, version_id or URL, review_status, locator, reviewed_at |
| tracker_imports | campaign_id, version_id, coverage_scope, as_of, completeness, status |
| exceptions | obligation_id, rule, severity, status, evidence_refs, last_seen_run; unique agency/obligation/rule |
| tasks | exception_id, rule, assignee, due_at, status; partial unique open task per exception/rule |
| agent_runs | campaign_id, actor_id, objective, workflow, status, client_request_id, cancel_requested_at; unique agency/actor/client_request_id |
| run_steps | run_id, ordinal, tool, status, attempt, input_json, output_json, effect_key; unique agency/run/ordinal |
| approvals | run_id, step_id, action, payload_hash, payload_json, status, expires_at, decided_by, decided_at |
| job_events | run_id, available_at, lease_until, lease_token, attempts, status; unique event key |
| audit_events | actor_id, object_type/id, action, result, correlation_id, created_at; append-only for application roles |
| report_snapshots | campaign_id, period_start/end, source_as_of, metrics_json, narrative, created_by |

## Authorization matrix
Owner: workspace and membership administration; admin: membership and business administration except ownership transfer; manager: campaign/creator/import/review/run/approval operations; viewer: read only. Finance access is explicit; finance data must use separate restricted queries/tables before P1, not unrestricted campaign rows. Do not expose fee/budget fields to unauthorized roles; use column grants or separate restricted tables/views and test them. Owner bootstrap via authenticated transactional RPC, not unrestricted membership inserts. Prevent removal of last owner. Revocation checked at each request and worker step.

## RLS and storage
Enable RLS for every exposed tenant table. SELECT requires active membership; INSERT/UPDATE/DELETE require appropriate role and matching agency in USING/WITH CHECK. Membership policy helper must avoid recursion, use fixed search_path and narrowly granted execute. Worker service role bypasses RLS: keep server-only and enforce scope in worker RPCs. Storage private bucket; object key agency/document/version; authorize path and database ownership; short-lived signed downloads. Never trust a path supplied by client alone. Restrict direct writes to execution, approvals, audit and reviewed obligations to validated server/RPC paths.

## Transaction contracts
Import: stage rows, validate mapping and coverage, commit atomically, deduplicate stable IDs. Fact review: lock current version, record reviewer, create new obligation revision; conflicting source requires explicit resolution. Reconciliation: snapshot approved obligations and tracker coverage; upsert stable exception and task keys atomically; do not reopen dismissed/resolved item without new evidence. Approval: lock row, check pending, expiry, exact payload hash, active membership and role; update decision and enqueue resume atomically. Job claim: lease token fencing; effect commit checks token and cancellation. Report: snapshot deterministic counts and source timestamps, not live mutable narrative.

## Migration order and tests
001 identity + membership; 002 brands/campaigns/creators; 003 documents/imports/facts; 004 obligations/deliverables/evidence; 005 exceptions/tasks; 006 runs/steps/approvals/jobs/audit; 007 reports; 008 RLS/storage/grants and indexes (enable RLS in each creating migration, not only at end). Index agency_id plus common filters, job availability, campaign/status, due dates. Test two tenants, revoked users, viewer writes, composite FK mismatch, storage paths, concurrent imports/tasks/approvals, lease recovery and report totals. Seed fictional data only. P1 finance and P2 connectors require additional migrations. Schema is not executed or validated yet.
