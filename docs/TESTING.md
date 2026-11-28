# Testing

Run the checks from the workspace root after installing dependencies.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm lint
pnpm test
pnpm typecheck
pnpm build
pnpm --filter @codescope/web exec playwright install chromium
pnpm test:e2e
```

| Check | Scope |
| --- | --- |
| Lint | Oxlint on the application, engine, configuration and test sources, with warnings treated as failures |
| Engine tests | Archive limits, GitHub request validation, snapshot and evidence identity, symbol resolution, Express dispatch, Prisma operations, module dependencies, CLI export and pinned fixture traversal |
| Web unit tests | Envelope and standalone validation, legacy candidate status, graph layout and filtering, bounded trace traversal, safe source links and coverage calculations |
| Type checking | Engine declarations, Next route types, engine and web TypeScript projects |
| Production build | Engine JavaScript and declarations, Next static export |
| Browser tests | Home navigation, local upload, failed validation and recovery, concurrent loads, inspection, filters, trace, coverage and mobile views |

Engine tests build the package before using Node's test runner. The fixture suite constructs a real compressed archive and supplies it through a controlled GitHub transport. It checks import order independence and source ranges against the files in `fixtures/next-express-prisma`. The CLI export test also invokes the compiled executable in a temporary directory.

Browser tests serve `apps/web/out` on `127.0.0.1:4173`. Build first so browser tests exercise the current code. Set `PLAYWRIGHT_PORT` to use another free port. After a fresh checkout, `pnpm test` runs the web tests after building the engine declarations they import.

For a manual check, open the products sample, follow the API call to Product, hide the Prisma layer and use **Show Hidden Trace Steps**. Then open Coverage and inspect the call and route denominators. To verify a live GitHub import, export a public repository to a new filename and compare the header SHA and evidence link to the CLI report.

## V1 baseline verification

Verified on Windows with Node.js 26.13.1 and pnpm 11.25.0 on November 28, 2026.

| Result | Observed |
| --- | --- |
| Engine | 54 tests passed |
| Web models and loaders | 25 tests passed |
| Chromium | 6 browser tests passed, including a mobile viewport |
| Lint and type checking | Both passed |
| Fresh installation | A source-only workspace copy installed with the frozen lockfile, passed type checking and lint, and built the static export |
| Live import | `sindresorhus/got` at `c196ad006b5c5c21717bafb93a384e68d2f33998` yielded 186 retained files, 174 file nodes and 538 import edges. Chromium loaded the saved report, filtered to `source/core/index.ts`, and opened its inspector without a page error. |
