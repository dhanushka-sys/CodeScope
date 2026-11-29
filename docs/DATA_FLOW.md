# Data flow

```mermaid
flowchart LR
    Browser[Browser request] --> Analyze[Next.js API route]
    Analyze --> GitHub[GitHub repository]
    GitHub --> Pin[Resolve default branch to commit]
    Pin --> Archive[Validate archive and limits]
    Archive --> Snapshot[In-memory source snapshot]
    Snapshot --> Facts[Parse code and schema facts]
    Facts --> Graph[Resolve graph and coverage]
    Graph --> Adapter[Browser validation and indexes]
    Adapter --> Canvas[Graph and evidence inspectors]
    Adapter --> Trace[Confirmed request trace]
    Adapter --> Coverage[Coverage dashboard]
```

1. To connect, the browser visits `GET /api/github/connect`, which redirects to the configured GitHub App installation page with a one-time state value. GitHub returns to `/api/github/setup`; CodeScope validates state and stores a signed installation ID in a short-lived HttpOnly cookie.
2. The browser sends the repository URL to `POST /api/analyze`. For private repositories, the server validates the installation cookie, signs a short-lived GitHub App JWT, and obtains an installation token constrained to read-only Contents and Metadata. The token is used only for server-to-server GitHub requests and is never returned to the browser. `GET /api/github/repositories` lists only repositories granted to that app installation, bounded to 500. Public requests work without a connection.
3. The server-side importer reads repository metadata and the default branch reference. The archive URL must identify the same repository and full commit. Archive and file limits apply during ingestion.
4. The snapshot sorts repository-relative paths, records stable file IDs and hashes content. Source references carry a repository ID, commit, file identity and UTF-16 span. Lines and columns start at one, offsets at zero, and the end is exclusive.
5. The compiler resolves eligible local modules in the snapshot. The engine extracts supported call sites, entry components, listeners, registrations, callbacks, OpenClaw lifecycle hooks, and Prisma models and operations. Other retained languages appear in repository inventory only.
6. Resolution joins facts using source evidence. For example, a confirmed frontend-to-route match requires a supported method, effective mounted path, listener origin and unambiguous dispatch. Repeated evidence for one directed relationship is merged. Targets that cannot be established remain unresolved.
7. The API returns an analysis envelope containing `repository`, `archive`, `files`, and `analysis`. A standalone `AnalysisResult` contains `repository`, `nodes`, `edges`, `unresolved`, `expressRoutes`, and `coverage`. Source text stays in the in-memory snapshot.
8. The browser validates the report before replacing the current dataset. It indexes endpoints and source references, lays out nodes, and applies filters without moving them. Tracing traverses confirmed request relationships in the full graph and reports steps hidden by filters. Source navigation reconstructs the GitHub blob URL from validated revision and range data.
