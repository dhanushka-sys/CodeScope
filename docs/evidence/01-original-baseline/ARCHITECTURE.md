# Baseline architecture

## Component map

```text
GitHub repository
        |
        v
Next.js API route / CLI
        |
        v
analysis-engine
  validate import -> resolve commit -> bounded archive intake
  -> in-memory snapshot -> static extraction and resolution
        |
        v
JSON analysis report
        |
        v
web report validation and indexes
        |
        v
graph, inspectors, request flows, coverage
```

The CLI and the web app are distinct workspace applications. The web app invokes the engine through its server-side import and analysis path; a JSON report is the integration boundary. The browser validates and projects the report rather than reading or executing the repository source directly.

## Import and analysis

1. A user supplies a canonical GitHub repository URL. Public repositories can be analyzed without connecting an account.
2. The importer validates the repository, resolves its default branch to a full commit SHA, and fetches repository data for that pinned revision.
3. Archive and metadata inputs are processed under configured resource, path, and entry protections. Retained source stays in memory; no imported package installation or target application execution occurs.
4. The engine creates a deterministic snapshot and extracts supported static facts from eligible source files and Prisma schema text. Local module resolution binds facts where evidence is sufficient.
5. The analyzer emits graph nodes, edges, unresolved items, Express dispatch information, coverage, and source evidence. Candidate, ambiguous, and unresolved relationships remain distinct from confirmed relationships.

The precise HTTP/archive flow and evidence shape are described in [DATA_FLOW.md](../../DATA_FLOW.md).

## Browser projection

The Next.js API returns a JSON report. The web layer validates report shape and evidence references, builds indexes for endpoints and source locations, and projects the data for display. React owns selection, active traces, and filters. The graph, request-flow views, coverage dashboard, and source inspectors use the same validated snapshot.

GitHub App routes handle private-repository sessions. Installation state is validated and retained in a signed HttpOnly cookie; temporary read-only installation credentials are minted server-side. The analyzer does not require an application database.

## Technology

- TypeScript and the TypeScript compiler API for static source parsing and symbol resolution.
- Node.js streams and archive libraries for bounded ingestion.
- Next.js App Router and server API routes.
- React and `@xyflow/react` for the interactive explorer.
- Node's test runner for engine and web unit tests; Playwright Test for Chromium browser tests.
- Oxlint for linting.

## Boundaries

The analyzer supports only the static patterns documented in [KNOWN_LIMITATIONS.md](../../KNOWN_LIMITATIONS.md). Runtime configuration, dynamic dispatch, unsupported frameworks, external package internals, and actual database behavior may not be resolved. Retained languages outside supported relationship analysis can be inventoried without being traced.

The browser visualizes evidence; it does not prove that a static relationship is exercised at runtime. A confirmed static edge is tied to a repository revision and supported binding evidence, not to an executed request.
