# Phase 1B agency operations

Phase 1B adds persistent clients, campaigns, Creator CRM, campaign rosters, deliverables, and recorded operational history. Clients live under Campaigns. Campaign detail keeps the eight approved sections. Manual brief entry is available in Overview. Communications and document intake show their planned status. Operations HQ reads campaign records, and the Command Center can select any current campaign as context.

## Database and migration order

| Migration | Responsibility |
| --- | --- |
| `20261215120742_workspace_foundation.sql` | Existing workspace identity, roles, and membership |
| `20261215120748_private_workspace_storage.sql` | Existing private Storage |
| `20261216014823_agency_operations.sql` | Phase 1B records, row policies, restricted finance records, transitions, and operational activity |

The hosted administrator applied the Phase 1B migration to ISHA-B1-Dev after the two recorded foundation migrations. The local filename matches hosted history.

| Table | Relationship |
| --- | --- |
| `clients` | One brand per client record and one agency per client |
| `campaigns` | Tenant-bound client and optional active operations member as manager |
| `creators`, `creator_handles` | Agency CRM profile with relationship stage, optional relationship owner, and one or more manually entered handles. Platform and handle keys ignore case, surrounding spaces, and leading @ for handles |
| `campaign_creators` | Unique agency/campaign/creator association with independent participation stage and requirements |
| `deliverables`, `deliverable_history` | Assignment constrained to the same agency and campaign. Review events are append-only, bind to the expected version, and increment revision on each submission |
| `campaign_budgets`, `creator_rates`, `assignment_terms` | Finance-gated one-to-one amount and currency records with tenant and campaign foreign keys |
| `operational_activity` | Database-generated actor, entity, action, time, and safe lifecycle states. Campaign-scoped events reference their campaign |

### Lifecycle rules

- A campaign advances one stage at a time from Draft through Reporting to Completed. Reporting can advance to Completed only when every existing deliverable is Published or Cancelled. An empty campaign meets the deliverable condition. The manual creator and deliverable targets are planning values.
- A campaign can be archived from any stage once all its deliverables are Published or Cancelled. Pending, Submitted, In review, Revision requested, and Approved all count as open. Publish or cancel that work before closing the campaign. Completed campaigns cannot receive new deliverables.
- Archived records retain their history. Publish or cancel open work before archiving or declining a roster assignment. Archived assignments retain their unique slot on the campaign. Review stores each submission revision and uses the workspace time zone when no effective date is entered. Submission and publication each require a manual URL.

## Permissions

| Operation | Owner | Admin | Manager | Viewer |
| --- | --- | --- | --- | --- |
| Read ordinary records and operational history | Yes | Yes | Yes | Yes |
| Create, edit, transition, assign, review, publish a manual record, archive | Yes | Yes | Yes | Read only |
| Read budgets, rates, and commercial terms | Finance access | Finance access | Finance access | Finance access |
| Edit budgets, rates, and commercial terms | Finance access | Finance access | Finance access | Read only |
| Set memberships and grant finance | Phase 0 rules | Phase 0 rules | — | — |
| Rewrite history, forge actors, move records across tenants or campaigns, hard-delete operations records | — | — | — | — |

Every rule requires an active membership. The workspace’s initial owner has finance access under Phase 0. Finance amounts and terms are loaded only for eligible members and stay out of metrics and general activity. Ordinary free-text fields, including briefs, notes, descriptions, and requirements, are visible to workspace members without finance access. Keep budgets, rates, and commercial terms in their finance-restricted fields. The application cannot reliably detect restricted information entered in free text. Phase 0 private files retain their centralized download path. Operations mutates records through the signed-in Supabase client.

## Metric definitions

- **Campaigns and creators** count non-archived campaign and CRM records. Active campaigns are Planning through Reporting. Draft and Completed remain in the non-archived campaign directory.
- **Roster** counts assignments other than Declined or Archived. Confirmed progress counts Confirmed, Active and Completed assignments. The campaign’s manual creator target is shown separately.
- **Recorded published / planned** counts published records over all non-cancelled deliverables on non-archived campaigns. The manual deliverable target remains separate. A publication URL is manually recorded evidence.
- **Overdue** counts open items with due date before today. Pending, Submitted, In review, Revision requested and Approved remain open. The workspace card includes active campaigns. Campaign detail reports its own tracked work.
- **Upcoming deadlines** include open work due from today through today plus seven calendar days, inclusive, on active campaigns. Dates use the agency’s IANA time zone and are due through the end of the local day.
- **Attention** counts an active campaign once if it has overdue work, roster size below the greater of one and its target, an elapsed end date, or open/untargeted delivery work near its end date. The near-end rule checks published count against the greater of planned non-cancelled records and the deliverable target.
- **Recent activity** shows the latest ten ordinary operational events. Empty data yields zero counts. A failed query surfaces the workspace error state.

## Local verification and hosted acceptance

Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:browser`, and `npm run build`. Use `ISHA_BROWSER_CHANNEL=chrome` when testing with installed Chrome. The browser fixture provides synthetic accounts, workspaces and records on loopback. Its write state lasts for the test server’s lifetime and persists across browser reloads. It verifies routes and application flows. Real RLS, grants, transition triggers and concurrent access are exercised in disposable PostgreSQL 17 through CI and the local SQL and concurrency suites.

The local run passed lint, typecheck, 16 unit tests, 9 Chrome tests, and the production build. The Phase 0 and Phase 1B authorization SQL and both concurrency suites passed in disposable PostgreSQL 17.11. Production returned HTTP 404 for the two preview URLs, and the sample-text scan found no fixture markers in client or server build output. Browser screenshots are stored in the ignored `test-results/phase-1b/` folder.

After applying the migration, a hosted acceptance run should create synthetic records in two isolated workspaces. Verify client and campaign creation, creator registration and assignment, revision and publication history after reload, Operations HQ tallies, manager and viewer permissions, finance grant and revocation, and cross-agency URL and database read denial. Verify the new tables and RPCs appear in the hosted Data API. Confirm that a finance-restricted viewer sees no amounts in operational responses or activity. Keep founder records out of these tests.

## Deferred UI refinements

Compact field spacing for long forms, add side panels for quick editing, and refine the board density once the core workflows have founder feedback. Workspace staff pickers show role and an account prefix because Phase 0 profiles currently store no display name. The CRM currently records followers and engagement as profile-level observations and treats tags as searchable manual text. Publication evidence remains manual.
