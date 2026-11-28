# System architecture

CodeScope has two independently runnable parts in a pnpm workspace. A JSON report is their integration boundary.

| Component | Implementation | Responsibility |
| --- | --- | --- |
| CLI and GitHub transport | `packages/analysis-engine/src/{cli,github,inventory}.ts` | Validate the repository URL, resolve the default branch, fetch one revision and emit an inventory or analysis |
| GitHub App session | `apps/web/src/server/github-app.ts`, `apps/web/app/api/github` | Validate installation callbacks, keep a signed HttpOnly installation session, and mint temporary read-only credentials server-side |
| Archive and evidence | `archive.ts`, `evidence.ts` | Validate streamed input, retain eligible UTF-8 files, assign identities and compute source ranges |
| Static analyzer | `src/analysis` in the engine | Build an in-memory TypeScript program, extract frontend, Express, function and Prisma facts, then resolve graph relationships and coverage |
| Report adapter | `apps/web/src/explorer/data` | Normalize CLI envelopes and standalone results, validate references, build adjacency, dispatch and issue indexes |
| Explorer models | `apps/web/src/explorer/model` | Project a layered graph, filter it, trace confirmed paths, build coverage counts and construct commit-pinned source URLs |
| Browser interface | `apps/web/app`, `apps/web/src/explorer/ui` | Load reports, render React Flow, inspect evidence, switch between graph, trace and coverage |

The CLI owns the network interaction with GitHub. Archive contents stay in memory during analysis. The compiler host serves files from the snapshot, and the analyzer reads Prisma schemas as text. Analysis does not require installing or running the target application.

The web app includes dynamic Next.js API routes for analysis and GitHub App installation sessions, so it requires a Node.js-capable host rather than static-only hosting. React owns the current dataset, filters, selection and active trace. Opening a new report rebuilds the indexes and layout. A failed replacement can restore the last valid dataset. Disconnecting or waiting 12 hours clears the GitHub App session.

The exported TypeScript package exposes `importRepositoryInventory`, `createRepositorySnapshot`, `analyzeRepository`, and the graph/evidence types. The browser consumes engine types and serialized output. It performs validation and projection locally. Configure the GitHub App credentials in server environment settings; no application database is needed.
