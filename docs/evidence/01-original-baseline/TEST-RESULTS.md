# Baseline test results

## Verification identity

- **Commit tested:** `9600bcc88d228dea78c00d5c794852c7d8dc79bc`
- **Date:** 2026-11-29
- **Environment:** Windows; Node.js 26.13.1; pnpm 11.25.0
- **Dependency state:** Existing workspace dependencies were used. No install or lockfile change was made during this verification.
- **Local environment:** The Next.js build reported `.env.local` as an environment file. Its values were not recorded in this evidence.

## Results

All commands ran from the repository root using the Windows pnpm command shim.

| Command | Result |
| --- | --- |
| `pnpm.cmd test` | Passed: 74 analysis-engine tests and 49 web unit tests; 123 total, zero failed |
| `pnpm.cmd lint` | Passed: Oxlint with warnings denied |
| `pnpm.cmd typecheck` | Passed: engine and web TypeScript checks, including Next.js route type generation |
| `pnpm.cmd build` | Passed: analysis-engine build and optimized Next.js production build |
| `pnpm.cmd test:e2e` | Passed: 20 Playwright tests in Chromium, zero failed |

**Automated tests passed: 143** (123 unit tests plus 20 browser tests). Lint, typecheck, and build are additional successful quality checks, not test-count additions.

The browser suite ran against the production Next.js server configured by `apps/web/playwright.config.ts`. The run used the Chromium project, had no retries, and passed all tests. The suite includes an assertion that the Git-tree metadata-limit diagnostic is displayed instead of an invalid-response error.

## Scope and limitations

- The engine tests exercise controlled fixtures, archive validation, GitHub transport behavior, static analysis, and report generation. They do not execute imported application code.
- The browser suite includes mocked GitHub responses and the bundled sample. These results do not independently verify a new live import of arbitrary public or private repositories.
- No manual browser checklist was completed and no screenshots were captured. See [MANUAL-TEST-CHECKLIST.md](./MANUAL-TEST-CHECKLIST.md).
- No persistent raw test log, Playwright HTML report, screenshot, video, or trace was collected. The Playwright reporter is configured as `list`; traces are configured only on a retry, and this run had no retries.
- The previously documented counts in `docs/TESTING.md` are older than this verification. This file records the fresh results; the existing testing document was left unchanged.

Reproduction commands, from the workspace root:

```powershell
pnpm.cmd test
pnpm.cmd lint
pnpm.cmd typecheck
pnpm.cmd build
pnpm.cmd test:e2e
```

For a clean environment, the project README documents installing dependencies with `pnpm install --frozen-lockfile --ignore-scripts` and installing the Chromium browser with `pnpm --filter @codescope/web exec playwright install chromium` before running the relevant checks.
