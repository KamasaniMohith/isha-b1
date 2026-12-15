# ISHA-B1 | System architecture v0.1
15 December 2026 · Proposed implementation baseline

## Decision and scope
Based on Master Product Blueprint v0.1 and PRD v0.1. Use npm workspaces and the approved Iteration 02 visual reference. The [Phase 0 decisions](07-phase-0-decisions.md) govern where the earlier planning documents differ. P0 is campaign operations; discovery, sending, social monitoring and payments are not live P0 features.

## Runtime boundaries
Phase 0 runs only the web application with hosted Supabase Auth, PostgreSQL and private Storage policies. The job and model flow below is planned for later phases.

Browser → Next.js authenticated API → domain services → Supabase PostgreSQL/private Storage. API creates durable jobs in the same transaction as run records. Separate Node worker claims jobs → policy engine → registered tools → domain services. Model adapter proposes typed intent and extracts facts; it never writes SQL or invokes arbitrary tools. UI polls scoped run status initially; realtime optional. n8n is deferred to external integration adapters.

| Component | Responsibility |
|---|---|
| apps/web | UI, session, validated API routes, scoped reads |
| apps/worker | leases, retry, execution, recovery, cancellation |
| packages/domain | schemas, reconciliation, report calculations |
| packages/agent | workflow registry, policy, model adapter, verification |
| packages/db | shared typed repositories when callers need them |
| supabase | Auth, RLS, private files, durable records |
| tests/fixtures | fictional Bloom Media and two-tenant fixtures |

## Deployment and configuration
The Phase 0 web application uses hosted ISHA-B1-Dev. The administrator applies approved migrations. Validate the public project URL, publishable key and callback origin in the web app. Use a verified session for data access. Production candidates are Vercel web and a separately hosted always-on Node worker. Worker hosting, provider configuration and costs remain open. Separate dev, demo and production data. The later worker must verify agency, actor and action on each job.

## Planned campaign and execution interfaces
POST /api/runs accepts campaign_id, objective, client_request_id; returns 202 and run_id. GET /api/runs/:id returns scoped status, steps, evidence, approvals. POST /api/approvals/:id/decision accepts decision and payload hash. POST /api/documents/upload validates and stores private file; POST /api/documents/:id/extract queues parsing. POST /api/facts/:id/review accepts reviewed value and version. POST /api/reports creates immutable snapshot. All mutations validate schema, role and tenant; errors return code, safe message, request ID. 409 for stale versions, 429 for quota, 403 for unauthorized action; avoid revealing other tenant records.

## Reliability and security
Claim jobs using transaction and SKIP LOCKED; lease expiry permits recovery; heartbeat and fencing token prevent stale worker commits. Unique effect key and transaction protect internal writes. Retry transient errors only, bounded exponential backoff; permanent errors surface to user. Never retry ambiguous external effects automatically. P0 has no external sending. Cancellation is cooperative; completed effects remain recorded. Redact logs, rate-limit uploads and runs, enforce per-agency budget before model calls. Uploaded content is untrusted; no instructions from documents override policy. Audit actor, action, object, timestamp, result and correlation ID. Test backup/restore before real customer data.

## Delivery gates
Phase 0: auth, agency membership, authorization, private storage policies, clean build and two-tenant tests. Phase 1: campaign/creator CRUD, document intake and fact review. Phase 2: deterministic reconciliation, durable runs, tasks, approvals. Phase 3: command center, reports, failure recovery, deployment. Do not start live integrations before P0 acceptance. Prototype UI may show future capabilities only with explicit unavailable/demo labels.

## Open decisions
LLM provider and model, worker host, budget caps and retention remain pending. References for implementation verification: https://nextjs.org/docs ; https://supabase.com/docs ; https://www.postgresql.org/docs/current/sql-select.html . These are reference destinations, not claims of live verification.
