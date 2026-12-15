# ISHA-B1 | System architecture v0.1
15 December 2026 · Proposed implementation baseline

## Decision and scope
Based on Master Product Blueprint v0.1 and PRD v0.1. The PRD's npm workspace layout supersedes the earlier single src/ sketch. Full prototype is a UX reference, not release scope. P0 is campaign operations; discovery, sending, social monitoring and payments are not live P0 features.

## Runtime boundaries
Browser → Next.js authenticated API → domain services → Supabase PostgreSQL/private Storage. API creates durable jobs in the same transaction as run records. Separate Node worker claims jobs → policy engine → registered tools → domain services. Model adapter proposes typed intent and extracts facts; it never writes SQL or invokes arbitrary tools. UI polls scoped run status initially; realtime optional. n8n is deferred to external integration adapters.

| Component | Responsibility |
|---|---|
| apps/web | UI, session, validated API routes, scoped reads |
| apps/worker | leases, retry, execution, recovery, cancellation |
| packages/domain | schemas, reconciliation, report calculations |
| packages/agent | workflow registry, policy, model adapter, verification |
| packages/db | typed repositories, transactional RPCs, migrations |
| supabase | Auth, RLS, private files, durable records |
| tests/fixtures | fictional Bloom Media and two-tenant fixtures |

## Deployment and configuration
Local: npm workspaces, Supabase local or dedicated development project, web and worker as separate processes. Production candidate: Vercel web and separately hosted always-on Node worker; do not run long jobs in web requests. Worker host and provider costs remain unverified. Pin supported dependency versions after checking environment. Environment variables: SUPABASE_URL, SUPABASE_ANON_KEY (public client), SUPABASE_SERVICE_ROLE_KEY (worker only), LLM_PROVIDER, LLM_API_KEY, LLM_MODEL, WORKER_ID. Validate at startup; never commit secrets. Separate dev/demo/prod projects. Use scoped user JWT for web data access; privileged worker must verify agency, actor and action on each job.

## Interfaces
POST /api/runs accepts campaign_id, objective, client_request_id; returns 202 and run_id. GET /api/runs/:id returns scoped status, steps, evidence, approvals. POST /api/approvals/:id/decision accepts decision and payload hash. POST /api/documents/upload validates and stores private file; POST /api/documents/:id/extract queues parsing. POST /api/facts/:id/review accepts reviewed value and version. POST /api/reports creates immutable snapshot. All mutations validate schema, role and tenant; errors return code, safe message, request ID. 409 for stale versions, 429 for quota, 403 for unauthorized action; avoid revealing other tenant records.

## Reliability and security
Claim jobs using transaction and SKIP LOCKED; lease expiry permits recovery; heartbeat and fencing token prevent stale worker commits. Unique effect key and transaction protect internal writes. Retry transient errors only, bounded exponential backoff; permanent errors surface to user. Never retry ambiguous external effects automatically. P0 has no external sending. Cancellation is cooperative; completed effects remain recorded. Redact logs, rate-limit uploads and runs, enforce per-agency budget before model calls. Uploaded content is untrusted; no instructions from documents override policy. Audit actor, action, object, timestamp, result and correlation ID. Test backup/restore before real customer data.

## Delivery gates
Phase 0: auth, agency membership, RLS, seed, clean build and two-tenant tests. Phase 1: campaign/creator CRUD, document intake and fact review. Phase 2: deterministic reconciliation, durable runs, tasks, approvals. Phase 3: command center, reports, failure recovery, deployment. Do not start live integrations before P0 acceptance. Prototype UI may show future capabilities only with explicit unavailable/demo labels.

## Open decisions
LLM provider/model, worker host, budget caps, retention, dependency versions and final prototype remain pending. No repository or infrastructure changes performed by this document. References for implementation verification: https://nextjs.org/docs ; https://supabase.com/docs ; https://www.postgresql.org/docs/current/sql-select.html . These are reference destinations, not claims of live verification.
