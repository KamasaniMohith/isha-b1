# Phase 1C outreach and approvals

Phase 1C adds tenant-scoped manual outreach drafts, human approval, simulated sends and replies, multi-step sequences, follow-up management, CRM synchronization, and activity history. Every message is entered by a person. The application does not discover creators, generate AI copy, deliver messages, or contact external services.

## Database and migration order

Apply after the Phase 0 foundation and Phase 1B agency operations migrations:

| Migration | Responsibility |
| --- | --- |
| `20261216103247_outreach_operations.sql` | Conversations, versioned messages, append-only approval decisions, sequences, activity, follow-up queue, tenant policies, and guarded state transitions |

Conversations bind one agency, campaign, and creator to the existing campaign assignment. Composite tenant constraints prevent cross-agency references. Outreach writes use restricted database functions with workspace-role checks and row locks; ordinary application users cannot directly mutate outreach records. Approval history captures the reviewed subject, body, and version. A later edit invalidates any prior approval, and rejected content cannot be sent.

Before draft edits, approval requests and approvals, follow-up creation, sequence resumes, and simulated sends, the database rechecks that the campaign is not completed or archived, the creator is not archived, and the campaign assignment is neither declined nor archived. These checks lock the related lifecycle rows so a concurrent lifecycle change cannot race through an approval or send. Existing conversations may still record a legitimate rejection or historical simulated reply while the related campaign, creator, or assignment is inactive; replies continue to stop future follow-ups.

## Workflow and CRM rules

1. A staff member creates and edits a manual draft, then requests approval.
2. A workspace owner, admin, or manager approves or rejects the exact content revision. Rejection requires a reason.
3. Approval does not send anything. A separate action records a **simulated** send; no network delivery occurs.
4. A simulated creator reply records a local inbound message, stops active or paused sequences, and cancels unsent follow-ups.
5. Sequences contain an initial draft and configurable follow-up steps. Each follow-up becomes available only after its preceding simulated send plus the configured number of 24-hour days. Staff must create a draft, request approval, approve it, and record its simulated send before the next step becomes due.
6. Sequences can be paused, resumed, or cancelled. Pausing hides due work without deleting it; resuming restores the persisted schedule. Cancellation and replies stop unsent work.

Rejecting a sequence message pauses its sequence and preserves an immutable snapshot of the rejected subject, body, version, decision, and reason. A rejected message can be edited into a new draft revision, but the rejected snapshot remains unchanged and is never sendable. The revised content must be submitted and approved as a fresh revision before it can be simulated as sent. Revising a rejected initial message reopens the sequence as a draft; revising a rejected follow-up clears the rejection stop reason but leaves the sequence paused, so staff must explicitly resume it before sending.

CRM synchronization is deterministic and deliberately narrow:

- A simulated send advances only a `Discovered` or `Shortlisted` creator relationship to `Contacted`.
- A simulated reply advances only `Contacted` to `Responded`.
- Other relationship stages are preserved. Campaign assignment status is independent and is not changed by outreach.

## Authorization and audit

Tenant filters are applied to application reads, and RLS and composite foreign keys enforce agency boundaries in the database. Database functions validate active membership and role, bind changes to expected message versions, and lock the conversation or sequence while transitioning state. Approval decisions are append-only and preserve the reviewed content snapshot. Activity records use the authenticated actor and record lifecycle actions without copying message bodies.

The browser fixture tests application behavior and tenant-aware routes, but is not evidence of PostgreSQL authorization. Run the SQL assertions and concurrent approval test only against a disposable local PostgreSQL database configured with the repository's test-only Supabase schemas. Never point those tests at a hosted database.

## Verification

```powershell
npm run lint
npm run typecheck
npm test
$env:ISHA_BROWSER_CHANNEL = "chrome"
npm run test:browser
npm run build
```

The browser suite uses synthetic accounts and a loopback Supabase fixture; it does not send external communication. Inspect the generated screenshots under `test-results/browser/` at desktop and 390 × 844 phone widths.

For local database verification, follow the disposable database setup in [Phase 0 verification](08-phase-0-verification.md). Apply the Phase 0 foundation migrations, then the Phase 1B migration and the Phase 1C migration above, before running:

```powershell
psql -h $env:PGHOST -p $env:PGPORT -U $env:PGUSER -d $env:PGDATABASE -v ON_ERROR_STOP=1 -f tests/database/phase-1c-authorization.local.sql
node tests/database/outreach-approval-concurrency.local.mjs
```

Set `PGHOST`, `PGPORT`, `PGUSER`, and `PGDATABASE` to a disposable local PostgreSQL instance first. Do not apply this migration to a hosted database without explicit authorization.

## Verification record

The Phase 0 foundation, private-storage, Phase 1B agency-operations, and Phase 1C outreach migrations were applied in order with `ON_ERROR_STOP=1` to disposable PostgreSQL 17.6 on loopback. Phase 1B authorization and concurrency regressions passed. Phase 1C authorization passed tenant/RLS and viewer restrictions, approval and rejection, immutable rejected snapshots, revised-draft/fresh-approval requirements, inactive campaign/creator/assignment denials, historical reply recording, send gating, sequence recovery, CRM/activity attribution, composite constraints, and rollback assertions. Phase 1C concurrency checks passed approval/send races, concurrent rejection revisions, and campaign-archive races. The hosted Supabase project was not accessed or modified.

Application regression passed: `npm run lint`, `npm run typecheck`, `npm test` (20 tests), `npm run test:browser` with `$env:ISHA_BROWSER_CHANNEL='chrome'` (11 tests), and `npm run build`. `git diff --check` passed. Outreach inbox screenshots were inspected at desktop and 390 × 844; the conversation thread was inspected at 390 × 844. The browser run emitted a React hydration attribute mismatch showing `caret-color: transparent` added to form fields; tests passed, but the cause was not established and should be checked in a clean browser before hosted acceptance. Hosted migration and API acceptance remain separate administrator-led steps.
