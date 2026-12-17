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

There is no worker implementation yet. Retry policy is bounded in the database, but no process is present to schedule retries, calculate Campaign Pulse facts, call a provider, or validate evidence against live application records. Those belong to a separately approved implementation task.
