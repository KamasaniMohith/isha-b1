# ISHA-B1 | Phase 2A Task 1: Agent execution database

This migration adds the durable execution record for Campaign Pulse. It does not add the worker process, an LLM provider, UI, business-record mutations, approvals, cancellation, or multi-step orchestration.

## Database model

`agent_runs` is the tenant-scoped queue and execution record. It binds an authenticated actor, agency, campaign, idempotency key, normalized request, execution timezone and `as_of` timestamp, result metadata, bounded attempt count, and current lease. The unique key `(agency_id, actor_id, idempotency_key)` makes creation idempotent. Reusing the key with a different campaign or trimmed request returns a conflict.

`agent_run_events` records queued, claimed, recovered, context-loaded, retried, completed, and failed events. Events are immutable and append-only and contain safe state metadata only. Result validation rejects extra top-level fields and recursively rejects keys named `reasoning`, `chain_of_thought`, or `analysis`; semantic reasoning smuggled into user-facing summary text cannot be detected by this database-only layer.

The allowed run states are:

| From | To | Cause |
| --- | --- | --- |
| `queued` | `running` | Worker claims an available run |
| `running` | `running` | Expired lease is reclaimed with a new fencing token |
| `running` | `queued` | Bounded retry for a retryable worker/provider failure |
| `running` | `completed` | Validated result is persisted |
| `running` | `failed` | Terminal failure or exhausted attempts |

No cancellation state is defined. Campaign context is unavailable for draft, completed, or archived campaigns. Before returning context and before completing or failing a run, the database rechecks that the initiating actor still has an active owner, admin, or manager membership and that the campaign remains available. The context RPC returns only campaign metadata, assignment statuses, and deliverable identifiers, kinds, platforms, due dates, and statuses; it excludes finance fields and free-text campaign fields.

The execution timezone is read from the agency when a worker claims the run and stored with the matching `as_of` timestamp. Campaign Pulse calculations must use those persisted values rather than the worker host's clock or timezone.

## Worker credential boundary

The migration creates `isha_agent_worker` as a login role with `NOINHERIT`, `NOBYPASSRLS`, and no superuser, database-creation, role-creation, or replication privileges. It is not a member of another role. It has no direct table or sequence privileges and is granted only the claim, read-context, complete, and fail RPCs. The user-facing creation RPC is granted only to `authenticated`.

The worker RPCs are `SECURITY DEFINER`, pin an empty `search_path`, and require `session_user = 'isha_agent_worker'`; using `SET ROLE` cannot satisfy that check. The RPCs derive tenant, actor, and campaign from the persisted run, and validate the current lease token and expiry. The worker must not use a Supabase `service_role` credential.

The role is created without a password. Deployment must provision and rotate its password out of band through the database credential manager; do not put it in this migration, application code, or a commit. This migration does not change database-wide default privileges. Because PostgreSQL may grant `PUBLIC EXECUTE` on newly created functions by default, every future migration must explicitly revoke `EXECUTE` from `PUBLIC`, `anon`, and `authenticated` as appropriate, then grant only the intended application and worker roles. Never rely on implicit function privileges. Include regression assertions for the effective grants of each new RPC.

## Local verification

Use only a disposable PostgreSQL 17 database on loopback. Apply the local Supabase test schemas and migrations in this order:

1. `tests/database/supabase-schemas.local.sql`
2. `supabase/migrations/20261215120742_workspace_foundation.sql`
3. `supabase/migrations/20261215120748_private_workspace_storage.sql`
4. `supabase/migrations/20261216014823_agency_operations.sql`
5. `supabase/migrations/20261216103247_outreach_operations.sql`
6. `supabase/migrations/20261217093631_agent_execution_foundation.sql`

Run the SQL authorization suites with `psql -X -v ON_ERROR_STOP=1 -f <test-file>`:

- `tests/database/phase-0-authorization.local.sql`
- `tests/database/phase-1b-authorization.local.sql`
- `tests/database/phase-1c-authorization.local.sql`
- `tests/database/phase-2a-agent-execution.local.sql`

Set `PGHOST=127.0.0.1`, `PGPORT` to the disposable server port, `PGDATABASE=isha_phase0_test`, and `PGUSER=postgres` before running `node tests/database/agent-execution-concurrency.local.mjs`. That test provisions a random local-only worker password, connects as the actual `isha_agent_worker` login, and clears the password on exit.

The existing local concurrency regressions are `tests/database/workspace-concurrency.local.mjs`, `tests/database/agency-concurrency.local.mjs`, `tests/database/outreach-approval-concurrency.local.mjs`, and `tests/database/agent-execution-concurrency.local.mjs`. Never point these scripts at a hosted project.

## Deployment status and limitations

This migration has not been applied to hosted Supabase. Hosted role creation, out-of-band password provisioning, and production credential connectivity remain deployment checks. The local worker-auth test uses a disposable database and does not establish hosted acceptance.

## Task 2 worker

The separate `@isha/worker` Node application (Node.js 22.12+) connects only as `isha_agent_worker`. It verifies both `session_user` and `current_user` at startup and calls only the four granted RPCs: `claim_agent_run`, `read_agent_run`, `complete_agent_run`, and `fail_agent_run`. It does not query application tables. The development example permits an unencrypted connection only to loopback; all other hosts require verified TLS. Configure credentials in the runtime environment, not in source control. `.env.example` contains placeholders and is not loaded automatically.

The worker claims one run at a time. Its lease is the processing timeout plus a 20-second database-call margin and stays within the database's 300-second limit. Polling, processing time, and the maximum attempt count (1–3, default 3) are configurable. Only `worker_error` failures are retried by this deterministic workflow, and only while the configured and database attempt limits permit it. The database controls retry delay and remains authoritative for lease recovery and fencing. A stale/expired fencing token is not used to complete or fail a run.

Task 1 does not persist a workflow identifier. Until the schema is deliberately extended, the worker dispatches the sole supported registered workflow, `campaign-pulse`; it does not infer a workflow from request text. The request text is validated but ignored. An unknown registry key is rejected. No LLM is called: `result_json` explicitly identifies its facts as deterministic and marks the explanation as not generated. The required provider metadata fields use the transparent values `deterministic`, `none`, and `campaign-pulse-v1`.

The existing agency metric implementation has been moved without changing its public web exports into `@isha/agency-domain`, which is consumed by both web and worker. Overdue means a non-cancelled, non-published deliverable with `due_on` before the local date in the persisted agency timezone. Upcoming includes non-cancelled, non-published deliverables due today through the following six calendar days (seven calendar dates total); the date seven days after today is excluded. Campaign-end attention uses the same inclusive date window. Roster, completion, confirmed-member, and other campaign-attention rules remain the existing deterministic rules. The result includes campaign and deliverable IDs as evidence references and omits campaign names, request text, kinds, platforms, contact details, and finance data.

The worker is read-only with respect to business records. It emits safe structured logs containing event names, run IDs, attempt counts, and allowlisted error codes; it does not log request content, raw database errors, credentials, or result payloads. SIGINT/SIGTERM stop polling and allow the current bounded run to finish.

### Local worker checks

The worker unit tests run under Node's built-in test runner. For the actual-login integration test, apply the disposable migration sequence above, then set `PGHOST=127.0.0.1`, `PGPORT`, `PGDATABASE=isha_phase0_test`, and `PGUSER=postgres`; run `npm run test:worker:integration`. The script rejects non-loopback hosts and any database name other than `isha_phase0_test`, provisions a random password only for the disposable local worker role, and removes it on exit. Never use hosted connection details or production credentials for this test.

The worker still requires an out-of-band production credential and hosted connectivity verification before deployment. The local integration test intentionally leaves its random agency, user, and run audit records in the disposable database; drop that disposable database when finished. Campaign Pulse does not yet interpret the natural-language request, call an LLM, provide UI evidence links, or renew leases. A future workflow must not be added until a workflow identifier is safely persisted and authorization/security implications are reviewed.
