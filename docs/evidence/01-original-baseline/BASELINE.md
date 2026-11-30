# Original CodeScope baseline

## Frozen identity

| Item | Recorded value |
| --- | --- |
| Baseline commit | `9600bcc88d228dea78c00d5c794852c7d8dc79bc` |
| Commit subject | `feat(explorer): add guided flows and polish workspace` |
| Branch at capture | `main`, aligned with `origin/main` |
| Baseline tag | Local annotated tag `v0.1.0-baseline`, targeting the commit above |
| Verification date | 2026-11-29 |
| Worktree before documentation | Clean |

The tag preserves the application commit before this evidence packet was added. The six Markdown files in this directory are documentation-only additions and are not included in the tagged commit. No application behavior, dependencies, or AWS integration were changed while preparing this baseline.

## Product and capabilities

CodeScope statically analyzes a repository snapshot pinned to a full Git commit SHA and presents the resulting JSON analysis in a browser explorer. Its main workflow follows supported frontend calls through Express registrations and handlers to Prisma models, while retaining uncertainty and unresolved evidence rather than claiming unsupported links.

The baseline includes:

- Public GitHub repository import; private import through a configured GitHub App installation.
- An interactive architecture graph with layer and status filters, search, inspectors, and stable layout.
- Confirmed request-flow tracing, including partial flows, ambiguity, and unresolved calls.
- Commit-pinned source references with source ranges.
- Coverage and ingestion/analysis diagnostics.
- A Prisma schema view based on static source parsing.
- A bundled products example and an optional CLI for inventory or analysis output.
- An optional Gemini-backed enhancement path when configured.

These features describe the implemented product, not a guarantee of complete or runtime-accurate analysis for every repository. See [known limitations](../../KNOWN_LIMITATIONS.md) for framework and static-resolution boundaries.

## Architecture and technology

The project is a pnpm monorepo:

- `packages/analysis-engine` validates GitHub inputs, imports bounded repository data, builds an in-memory source snapshot, performs static analysis, and provides a CLI.
- `apps/web` contains the Next.js application and API routes, validates analysis reports, builds browser indexes and projections, and renders the explorer.
- `fixtures/next-express-prisma` supplies a controlled example for repeatable analysis tests.

The engine and browser are joined by a JSON report boundary. The analyzer does not install dependencies from or execute the imported application. The web server needs a Node.js-capable host for dynamic API routes; no application database is required.

Verified stack at the tagged commit includes Node.js 24+ support, pnpm 11.25.0, TypeScript 5.9.3, Next.js 16.4.6, React 19.3.1, `@xyflow/react` 13.0.3, Playwright 1.65.1, and Oxlint 1.95.0. The verification environment used Node.js 26.13.1 and pnpm 11.25.0.

See [system architecture](../../SYSTEM_ARCHITECTURE.md), [data flow](../../DATA_FLOW.md), and [technology stack](../../TECH_STACK.md) for detail.

## Baseline state and evidence quality

The tagged commit was clean before documentation was added. Fresh unit tests, lint, typecheck, production build, and Chromium browser tests passed on that exact commit; counts and scope are recorded in [TEST-RESULTS.md](./TEST-RESULTS.md).

No manual screenshot session was performed. No persistent test report, screenshot, video, or trace artifact was found or produced by the successful Playwright run. The manual checklist is therefore pending rather than represented as completed. Automated tests use controlled fixtures and mocked GitHub responses where documented; they are not evidence of a fresh live import of arbitrary public or private repositories.

The repository's existing [testing documentation](../../TESTING.md) still contains an older verification table (62 engine, 44 web, and 15 browser tests). This packet records the fresh results for the tagged commit and does not modify that existing document.

## Source documentation

- [Product overview](../../PRODUCT_OVERVIEW.md)
- [Feature guide](../../FEATURES.md)
- [Deployment](../../DEPLOYMENT.md)
- [Known limitations](../../KNOWN_LIMITATIONS.md)
- [GitHub App setup](../../GITHUB_APP_SETUP.md)
