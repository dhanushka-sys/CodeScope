# CodeScope local development

Use Node.js 24 or newer and pnpm 11.25.0. Install packages from the CodeScope workspace root and run its local checks.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm typecheck
pnpm build
```

Run `pnpm dev` and open [the local explorer](http://127.0.0.1:3000/explore). Use the CLI for imports.

```sh
pnpm repo:import https://github.com/expressjs/express
pnpm repo:import https://github.com/expressjs/express --max-files 500 --timeout-ms 30000
pnpm repo:import https://github.com/expressjs/express --analyze --output analysis.json
pnpm repo:import --help
```

Run from the workspace root to save the file there. Drop the saved JSON into the explorer. Use `--include-imports` for a graph of local module dependencies alongside supported request flows. See [Testing](TESTING.md) for lint and browser checks.

The importer uses public, unauthenticated GitHub requests. It resolves the default branch to a full commit SHA before requesting a gzip-compressed tar archive. The CLI prints the revision, archive counts, and file inventory with stable IDs and content IDs. `--analyze` adds the graph data, ordered Express steps, unresolved connections, and coverage reasons. The engine retains source text in the returned in-memory snapshot. The CLI emits source coordinates instead of raw file bodies.

Default limits are 20 MiB compressed, 100 MiB expanded, 10,000 archive entries, 1,000 retained source files, 2 MiB per regular file, and 60 seconds for the import. The importer keeps UTF-8 TypeScript, JavaScript, Prisma schemas, and supported project manifests or compiler configs. It checks archive paths before filtering entries. Repositories with links, unsafe or conflicting paths, unsupported tar entries, or any limit violation are rejected as a whole.

The controlled fixture at `fixtures/next-express-prisma` is input data. The test suite packages its files into an archive, provides the archive through an in-process GitHub transport, and checks that two archive entry orders produce the same inventory and analysis. The automatic trace follows `ProductsPage` through `fetch`, `GET /api/products`, its Express handler, and `listProducts` to the Prisma `Product` model. The fixture needs no package installation, framework startup, GitHub credentials, or database.

The evidence model identifies each source span by repository, commit SHA, file path, and UTF-16 range. Offsets are zero-based, lines and columns are one-based, and the range end is exclusive. Semantic node and edge IDs use file paths and relationship keys, so shifting a source span leaves the ID intact. The public `analyzeRepository(snapshot)` API extracts facts from snapshot files and resolves those facts in a separate step.

## Static analysis scope

- The TypeScript compiler reads only the snapshot. Module resolution supports local ES module bindings, relative imports, simple `baseUrl` and `paths` aliases, and supported re-exports. Package exports, CommonJS, dynamic imports, and inherited compiler configuration are outside this pass.
- Next.js linking supports conventional entry files, function components, and `fetch` calls with a statically resolvable absolute HTTP destination, including through local wrappers. Dynamic arguments, relative URLs, Next rewrites, framework lifecycle callbacks, and arbitrary object method dispatch remain outside this resolution pass.
- Express chains preserve the registrations applicable to the normal path up to the selected route. Multiple mounts produce separate effective paths. Conditional or cross-file registrations, unsupported paths and router options, and possible overlaps can make a chain incomplete. Runtime `next()` behavior, error dispatch, and implicit GET-to-HEAD handling remain outside the trace.
- Prisma links direct, statically bound model delegate operations through the canonical `@prisma/client` to one PostgreSQL schema. Custom clients, split schemas, raw SQL, and the live database are outside this pass.

Coverage counts describe the available snapshot and recognized patterns. Inspect the issue evidence for unsupported, skipped, ambiguous, and unresolved cases.
