# ISHA-B1

> An AI-powered operations workforce for influencer marketing agencies.

**Status:** Pre-alpha — product design and technical planning.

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
| Interface | Tailwind CSS, shadcn/ui |
| Database and authentication | Supabase / PostgreSQL |
| AI | Provider-independent LLM adapter |
| Background execution | PostgreSQL-backed job queue and Node.js worker |
| Integrations | API adapters; n8n where appropriate |

Provider selection, hosting and infrastructure costs remain subject to validation.

## Repository structure

```text
isha-b1/
├── README.md
├── AGENTS.md
└── docs/
    ├── Master_Product_Blueprint.docx
    ├── PRD.docx
    ├── 03-system-architecture.md
    ├── 04-database-architecture.md
    ├── 05-agent-architecture.md
    └── 06-design-standard.md
```

This is the intended planning layout; local filenames may differ. Application source directories will be added during implementation.

## Development roadmap

1. Complete and validate the interactive prototype.
2. Review architecture, security and database specifications.
3. Implement workspace authentication and tenant isolation.
4. Implement campaign operations and controlled AI execution.
5. Add approvals, reporting and audit trails.
6. Verify functionality, security and operational costs before deployment.
7. Validate the product through customer pilots.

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

Use a flexible 60–30–10 colour principle: Powdered (`#FFF6E8`), Nightly Voyager (`#2A1630`) and French Blue (`#0075C9`). Adapt for dark mode and validate contrast and accessibility on rendered screens. See the design standard for details.

## Getting started

```bash
git clone https://github.com/KamasaniMohith/isha-b1.git
cd isha-b1
```

Review the planning documents and `AGENTS.md`. Runtime installation, environment variables, database migrations and development commands will be documented once the application foundation is implemented.

## References

- [Karpathy-inspired coding guidelines](https://github.com/multica-ai/andrej-karpathy-skills)
- [Charles' design skills](https://github.com/LemonFace0309/charles-skills)

## License

Project licensing has not yet been finalized. Third-party components remain subject to their respective licenses.
