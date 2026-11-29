# CodeScope local development

Use Node.js 24 or newer and pnpm 11.25.0. Install packages from the CodeScope workspace root and run its local checks.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm typecheck
pnpm build
```

Run `pnpm dev` and open [the local explorer](http://127.0.0.1:3000/explore). The web server hosts both the interface and repository-analysis API routes. Public GitHub repositories can be analyzed directly. To browse private repositories without pasting a token, configure and install a GitHub App using the [GitHub App setup guide](GITHUB_APP_SETUP.md). The app must have read-only `Contents` and `Metadata` permissions and be installed on the account with selected repository access.

```sh
pnpm repo:import https://github.com/expressjs/express
pnpm repo:import https://github.com/expressjs/express --max-files 500 --timeout-ms 30000
pnpm repo:import https://github.com/expressjs/express --analyze --output analysis.json
pnpm repo:import --help
```

Run from the workspace root to save the file there. Drop the saved JSON into the explorer. Use `--include-imports` for a graph of local module dependencies alongside supported request flows. See [Testing](TESTING.md) for lint and browser checks.

The importer resolves the default branch to a full commit SHA before requesting a gzip-compressed tar archive. For private imports, the web server creates a temporary GitHub App installation token with read-only repository permissions; the CLI continues to use public unauthenticated requests. The CLI prints the revision, archive counts, and file inventory with stable IDs and content IDs. `--analyze` adds the graph data, ordered Express steps, unresolved connections, and coverage reasons. The engine retains source text in the returned in-memory snapshot. The CLI emits source coordinates instead of raw file bodies.

The web importer allows up to 32 MiB compressed, 100 MiB expanded, 10,000 archive entries, 1,000 retained source files, and 60 seconds. It skips files over 2 MiB and can read selected source directly from the pinned Git tree for large archives. Git-tree metadata has a separate 8 MiB limit. Coverage reports excluded files. The importer keeps UTF-8 TypeScript, JavaScript, Java, Python, Go, schemas, and project manifests. Additional languages appear in the inventory. Archive validation rejects unsafe paths, conflicting paths, links, and special entries before analysis.

The controlled fixture at `fixtures/next-express-prisma` is input data. The test suite packages its files into an archive, provides the archive through an in-process GitHub transport, and checks that two archive entry orders produce the same inventory and analysis. The automatic trace follows `ProductsPage` through `fetch`, `GET /api/products`, its Express handler, and `listProducts` to the Prisma `Product` model. The fixture needs no package installation, framework startup, GitHub credentials, or database.

The evidence model identifies each source span by repository, commit SHA, file path, and UTF-16 range. Offsets are zero-based, lines and columns are one-based, and the range end is exclusive. Semantic node and edge IDs use file paths and relationship keys, so shifting a source span leaves the ID intact. The public `analyzeRepository(snapshot)` API extracts facts from snapshot files and resolves those facts in a separate step.

## Static analysis scope

- The TypeScript compiler reads only the snapshot. Resolution supports ES module bindings, basic literal CommonJS imports and exports, relative imports, simple `baseUrl` and `paths` aliases, and supported re-exports. Dynamic imports, package exports, and inherited compiler configuration remain outside this pass.
- Frontend discovery supports Next.js pages and layouts, conventional React entries and React DOM render calls, nested JSX, and React Router declarations. Reachable fetch and Axios calls preserve call-site evidence. A hard-coded absolute origin can resolve to a matching Express route. Recognized proxy settings, rewrites, and environment fallbacks may produce candidate connections.
- Express chains preserve statically visible registrations, including named middleware, controller imports, mounted routers and fluent route declarations. Multiple mounts produce separate effective paths. Conditional registrations, unsupported paths and router options, and overlapping routes can make dispatch uncertain. Runtime `next()` behavior, error dispatch, and implicit GET-to-HEAD handling remain outside the trace.
- Prisma links direct, statically bound model delegate operations through the canonical `@prisma/client` to one PostgreSQL schema. Custom clients, split schemas, raw SQL, and the live database are outside this pass.

Coverage counts describe the available snapshot and recognized patterns. Inspect the issue evidence for unsupported, skipped, ambiguous, and unresolved cases.
