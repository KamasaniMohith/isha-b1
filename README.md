# ISHA-B1

> An AI-powered operations workforce for influencer marketing agencies.

**Status:** Phase 0 and Phase 1A accepted. Phase 1B and Phase 1C are implemented locally; Phase 1C acceptance is pending.

## Overview

ISHA-B1 is an internal project codename for an AI-native agency operations platform. Its goal is to help boutique influencer marketing agencies coordinate campaigns, creators, deliverables, outreach and reporting through controlled AI automation.

## Initial MVP

- Import campaign briefs, contracts and creator trackers.
- Extract and review campaign obligations and deadlines.
- Reconcile expected deliverables against recorded progress.
- Identify exceptions and create internal tasks.
- Draft communications for human approval.
- Produce evidence-linked campaign reports and audit records.

These capabilities are planned, not yet verified as implemented.

## Proposed technology stack

| Layer | Technology |
| --- | --- |
| Application | Next.js, TypeScript |
| Interface | Tailwind CSS, Geist, Geist Mono. Use shadcn/ui where appropriate. |
| Database and authentication | Supabase / PostgreSQL |
| AI | Provider-independent LLM adapter |
| Background execution | PostgreSQL-backed job queue and Node.js worker |
| Integrations | API adapters; n8n where appropriate |

Provider selection, hosting and infrastructure costs remain subject to validation.

## Repository structure

```text
isha-b1/
├── AGENTS.md
├── apps/web/           Next.js routes, UI, Supabase clients, auth and workspace modules
├── docs/              Product, architecture, decisions and prototype references
├── supabase/          Versioned migrations and read-only verification SQL
└── tests/             Browser fixtures and database authorization checks
```

The [Phase 0 decisions](docs/07-phase-0-decisions.md) govern the foundation where the original PRD and blueprint differ. Later phases can add npm workspaces for shared domain services, integrations and the separate Node worker.

## Development roadmap

1. Use the approved Iteration 02 prototype as the working visual reference.
2. Phase 0: verify workspace authentication, tenant isolation and private storage policies.
3. Phase 1: implement campaign records and document intake.
4. Later phases: add reconciliation, controlled execution, approvals and reporting.
5. Verify security, reliability and operational costs before deployment or pilot use.

## Engineering standards

Read `AGENTS.md` before making changes. Follow the approved specifications in `docs/`.

- Surface assumptions and material tradeoffs before implementation.
- Prefer simple, focused changes over speculative abstractions.
- Preserve unrelated working code.
- Define acceptance criteria and verify results with tests.
- Enforce tenant isolation and server-side authorization.
- Never commit secrets or customer data.
- Require approval for sensitive external actions.
- Report failed checks and unverified functionality explicitly.

## Design direction

Use the approved Iteration 02 palette and layout for the Phase 1A interface. In development, open `/preview/overview` and `/preview/command-center` to compare labelled sample states. See [Phase 1A interface and verification](docs/09-phase-1a-ui.md).

See [Phase 1B agency operations](docs/10-phase-1b-agency-operations.md) for client, creator, campaign, deliverable, and finance permissions, plus migration order and verification.

See [Phase 1C outreach and approvals](docs/11-phase-1c-outreach-approvals.md) for simulated outreach workflows, CRM transitions, the migration, and verification limits.

## Getting started

```bash
git clone https://github.com/KamasaniMohith/isha-b1.git
cd isha-b1
```

Use Node.js 22.12+ or Node.js 24 and npm 10. Install the locked dependencies, then copy [the web environment template](apps/web/.env.example) to `apps/web/.env.local`.

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | URL of the authorized Supabase development project |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Project publishable key from the Supabase dashboard |
| `ISHA_APP_URL` | Browser origin, such as `http://localhost:3000`. The Auth redirect allowlist must include its `/auth/callback` path. |

```bash
npm ci --ignore-scripts
npm run dev
```

Open `http://localhost:3000`. Workspace operations require the administrator to apply the approved migrations. See [migration order and verification](docs/08-phase-0-verification.md).

```bash
npm run lint
npm run typecheck
npm test
npm run build
npx --no-install playwright install chromium
npm run test:browser
```

The browser suite uses an isolated HTTP fixture for Supabase. See the verification guide for the database checks and hosted acceptance steps.

## References

- [Karpathy-inspired coding guidelines](https://github.com/multica-ai/andrej-karpathy-skills)
- [Charles' design skills](https://github.com/LemonFace0309/charles-skills)

## License

Project licensing has not yet been finalized. Third-party components remain subject to their respective licenses.
