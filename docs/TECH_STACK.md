# Technology stack

| Technology | Workspace version | Use |
| --- | --- | --- |
| Node.js / pnpm | Node 24+, pnpm 11.25.0 | CLI, builds and workspace dependency management |
| TypeScript | 5.9.3 | Strict typed contracts, compiler API, parsing and symbol resolution |
| Node streams, zlib and tar-stream | tar-stream 3.3.0 | Bounded streaming archive ingestion |
| Next.js | 16.4.6 | App Router UI and server-side repository API routes |
| React / React DOM | 19.3.1 | Client explorer state and inspectors |
| React Flow | @xyflow/react 13.0.3 in the lockfile | Diagram, minimap, pan and zoom controls |
| Node test runner | Included in Node.js | Compiled engine and web model tests |
| Playwright Test | 1.65.1 in the lockfile | Chromium browser journeys against the production Next.js server |
| Oxlint | 1.95.0 | JavaScript and TypeScript lint checks |

Express, Next.js source conventions, and Prisma's PostgreSQL model are analysis targets. A CodeScope installation can analyze the fixture without starting Express or connecting to PostgreSQL.
