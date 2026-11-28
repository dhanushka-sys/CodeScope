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
| Production build | Engine JavaScript and declarations, Next.js app and dynamic API routes |
| Browser tests | Home navigation, validation and recovery, concurrent loads, architecture and progressive details, private-repository flow with mocked GitHub responses, inspection, filters, trace, coverage and mobile views |

Engine tests build the package before using Node's test runner. The fixture suite constructs a real compressed archive and supplies it through a controlled GitHub transport. It checks import order independence and source ranges against the files in `fixtures/next-express-prisma`. The CLI export test also invokes the compiled executable in a temporary directory.

Browser tests start the production Next.js server on `127.0.0.1:4173`, including its API routes. Build first so browser tests exercise the current code. Set `PLAYWRIGHT_PORT` to use another free port. After a fresh checkout, `pnpm test` runs the web tests after building the engine declarations they import.

For a manual check, open the products sample, switch to **Investigate → Database schema** and inspect the Product fields, then select an architecture layer and expand its technical details. Follow the API call to Product, hide the Prisma layer and use **Show Hidden Trace Steps**. Then open Coverage and inspect the call and route denominators. Private-repository browser tests mock the installed-app session and GitHub responses; they verify that no access token is sent by the browser and do not require GitHub App credentials.

## Current verification

| Result | Observed |
| --- | --- |
| Engine | 62 tests passed |
| Web unit tests | 44 tests passed |
| Chromium | 15 browser tests passed, including the Database schema view, mocked private-repository journey, and mobile viewport |
| Lint and type checking | Both passed |
| Production build | Built the Next.js pages and dynamic analysis and GitHub App routes |
| Live private access | Requires GitHub App credentials and installation; browser flow is verified with mocked GitHub responses. |
