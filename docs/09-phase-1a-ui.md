# Phase 1A interface

The founder accepted Phase 0 at `9aecceb97e6c8f24c63030ca51a8ff9670f18015`. Phase 1A replaces its temporary presentation with the approved [Iteration 02 HTML](prototype/ISHA-B1%20%E2%80%94%20Interactive%20Prototype%20%28Iteration%2002%29.html) and [PDF](prototype/3.pdf) as the visual specification. The interactive HTML defines navigation and screen states. The PDF records a print view with a different attention selection.

## Routes and data

| Route | Behaviour |
| --- | --- |
| `/workspaces` | Existing workspace selection and creation in the product shell |
| `/workspaces/[agencyId]` | Operations HQ with actual workspace identity and empty operating panels |
| `/workspaces/[agencyId]/command-center` | Objective draft, suggestions, context, history and execution presentation |
| `/workspaces/[agencyId]/settings` and `/team` under the same workspace | Workspace access and existing membership administration |
| Other approved navigation destinations | Tenant-scoped planned-feature pages |
| `/preview/overview` and `/preview/command-center` | Development-only visual comparison using the reference’s sample data |

Each workspace page uses the existing membership check. The Team page retains the owner/admin gate and the prior server actions. The private file download helper, migrations, policies, session handling, dependency versions and lockfile were preserved. Phase 1A introduces no document download route.

## Fidelity and deliberate differences

- The shared shell follows the reference’s 228 px sidebar, 56 px compact rail at widths up to 900 px, 46 px desktop header, exact navigation labels, Geist and Geist Mono, original line art, and the reference’s cream, plum and blue theme tokens. The overview uses the same 3:2 grid. Command Center uses the same 320 px desktop context rail.
- The reference uses tight control heights, whereas the written design guidance gives larger target sizes. The desktop port keeps the reference’s compact rows. On coarse pointers the rail and header controls expand to 44 px. At mobile widths the search label is shortened, the composer uses two rows, and Context and History stack under the conversation so they remain accessible. The rail fills the viewport even when content is short. These changes address overflow, clipped controls and a hidden mobile History panel in the original.
- The development preview clearly labels sample activity. It supports selecting sample campaign rows, inspecting evidence and moving through execution history. Delegate, Attach, retry and approval actions stay disabled. Production displays unavailable metrics with dashes and shows empty operational and notification panels. Account and workspace controls use the actual signed-in session. Account IDs are available in disclosures and in the Team management form.
- Supporting contrast colours are used for interactive text, focus and production form edges. All typography and product surfaces continue to use the approved palette and fonts. Login, registration and team settings use the prototype’s brand and panel treatment because those screens have no equivalent active prototype flow.

## Verification

Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:browser` and `npm run build`. The browser suite uses a local Supabase HTTP fixture. Its assertions cover access guards, viewer and owner roles, real routes, workspace switching, signup and sign-out states, command palette navigation and focus, theme persistence, disabled execution, and horizontal overflow at the requested widths.

The final local run passed lint, TypeScript, 11 unit tests, 8 headless Chrome tests, and the production build. In disposable PostgreSQL 17.11, the authorization assertions and `node tests/database/workspace-concurrency.local.mjs` passed. A production smoke test returned HTTP 404 for both preview URLs. The production client and server output contained no sample-only text matched by the fixture check.

Reference Chrome screenshots and PDF page renders are saved under the ignored `test-results/phase-1a/reference/` directory. Playwright captures implementation previews and authenticated empty states under `test-results/phase-1a/implementation/`. Overview and Command Center are photographed in light and dark at 1440 × 900, 1280 × 800, 768 × 1024, and 390 × 844.
