# ISHA-B1 engineering instructions (draft v0.2)
Read docs/03-system-architecture.md, 04-database-architecture.md, 05-agent-architecture.md and 06-design-standard.md before implementation. PRD and blueprint govern scope; ask for clarification on conflicts. Do not start implementation until founder approves design handoff and Phase 0 prompt.

- Use npm workspaces, TypeScript strict, validated schemas and modular domain services. Keep web and durable worker separate.
- P0: campaign operations only. No live discovery, scraping, sending or payments. Never present mock behavior as production AI.
- Every tenant query and mutation must be scoped; enforce RLS and composite tenant foreign keys. Never expose service credentials. Treat documents and model outputs as untrusted.
- Persist jobs, enforce idempotency, bounded retries and approval payload binding. Deterministic code computes metrics and reconciliation.
- Add migrations, tests and documentation with each phase. Test tenant isolation and concurrency before claiming completion. Run lint, typecheck, tests and build; report exact commands and failures. Inspect browser screenshots for UI changes.
- Do not install third-party skills or dependencies blindly. Do not deploy or modify remote databases without explicit authorization. No secrets in commits.
- End each phase with changed files, migration status, test results, known limitations and next steps. Commit only when requested or authorized by founder.

## Engineering discipline — Karpathy-inspired guidelines
Adapted from the user-supplied four principles in https://github.com/multica-ai/andrej-karpathy-skills (repository described as MIT). These rules supplement, not replace, the project requirements above.

### 1. Think before coding
- Inspect relevant code, requirements and tests first. State material assumptions and tradeoffs; distinguish confirmed facts from unknowns.
- When ambiguity affects architecture, security, cost, data or user-visible behavior, present options and ask before making irreversible choices. For routine reversible details, state a reasonable assumption and proceed.
- Flag contradictions and propose simpler alternatives when warranted. Do not silently expand scope.

### 2. Simplicity first
- Implement the smallest maintainable solution that meets the approved acceptance criteria. Avoid speculative features, single-use abstractions, unnecessary configuration and dependencies.
- Prefer deterministic code for rules and calculations; use AI only where interpretation adds value. Preserve required security, validation, error handling, accessibility and durable execution.
- Reuse existing patterns rather than introducing parallel frameworks. Do not build future phases merely because the architecture allows them.

### 3. Surgical changes
- Keep changes traceable to the requested objective. Match existing conventions and preserve unrelated code, comments and formatting.
- Remove only dead code introduced by your changes; report unrelated issues separately. If a wider refactor is necessary, explain why and obtain approval when it materially expands scope.
- Inspect the final diff for unintended edits, secrets and unrelated changes. Preserve existing user changes.

### 4. Goal-driven execution
- Before nontrivial work, define measurable acceptance criteria and a short plan with a verification check per step.
- For bug fixes, reproduce the failure with a test when feasible, then verify the fix. For new behavior, test valid and invalid cases; for refactors, establish a baseline and check for regressions.
- Run relevant checks, fix failures within scope and repeat until criteria pass or a concrete blocker is reached. Do not weaken tests to obtain a pass or loop indefinitely.
- Report exact checks, observed results, untested behavior, assumptions and blockers. A successful build alone does not prove functionality, security or visual quality.
- For trivial changes, use proportionate verification rather than unnecessary ceremony.
