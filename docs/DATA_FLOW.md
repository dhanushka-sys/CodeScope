# Data flow

```mermaid
flowchart LR
    GitHub[Public GitHub repository] --> Pin[Resolve default branch to commit]
    Pin --> Archive[Validate archive and limits]
    Archive --> Snapshot[In-memory source snapshot]
    Snapshot --> Facts[Parse code and schema facts]
    Facts --> Graph[Resolve graph and coverage]
    Graph --> JSON[CLI JSON report]
    JSON --> Adapter[Browser validation and indexes]
    Adapter --> Canvas[Graph and evidence inspectors]
    Adapter --> Trace[Confirmed request trace]
    Adapter --> Coverage[Coverage dashboard]
```

1. The importer reads repository metadata and the default branch reference. The archive URL must identify the same repository and full commit. Archive and file limits apply during ingestion.
2. The snapshot sorts repository-relative paths, records stable file IDs and hashes content. Source references carry a repository ID, commit, file identity and UTF-16 span. Lines and columns start at one, offsets at zero, and the end is exclusive.
3. The compiler resolves eligible local modules in the snapshot. The engine extracts call sites, entry components, listeners, registrations, callbacks, and Prisma models and operations. Optional file dependencies use resolved static import and re-export declarations, including type references.
4. Resolution joins facts using source evidence. For example, a confirmed frontend-to-route match requires a supported method, effective mounted path, listener origin and unambiguous dispatch. Repeated evidence for one directed relationship is merged. Targets that cannot be established remain unresolved.
5. A CLI analysis envelope contains `repository`, `archive`, `files`, and `analysis`. A standalone `AnalysisResult` contains `repository`, `nodes`, `edges`, `unresolved`, `expressRoutes`, and `coverage`. Source text stays in the local snapshot.
6. The browser validates the report before replacing the current dataset. It indexes endpoints and source references, lays out nodes, and applies filters without moving them. Tracing traverses confirmed request relationships in the full graph and reports steps hidden by filters. Source navigation reconstructs the GitHub blob URL from validated revision and range data.
