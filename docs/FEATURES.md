# Feature guide

| Task | Action | What to inspect |
| --- | --- | --- |
| Explore a working example | Open `/explore` and load the controlled sample | Six nodes and five relationships from a Next.js component through a database model |
| Inspect a repository | Run `pnpm repo:import <url> --analyze --output analysis.json`, then open the file | Repository identity, full SHA, and report format in the header |
| Inspect module dependencies | Add `--include-imports` to the CLI, or pass `{ includeImports: true }` to `analyzeRepository` | File nodes and directed `imports` edges contain module specifier and alias evidence |
| Locate a symbol | Search by label, path, method, or symbol and toggle layer/status filters | Visible and hidden node and edge counts, stable layout, Fit View |
| Follow a request | Select an API call or route, then **Trace Confirmed Request** | Branches, ordered Express registrations, cycle stops, uncertainty, and reached models |
| Inspect database schema | Open **Investigate → Database schema** | Parsed Prisma fields, field-level key markers, model relationships, and source locations |
| Verify a relationship | Select an edge, inspect the explanation and open its source references | Revision-pinned links, endpoint and intermediate evidence, exact line/column and UTF-16 offsets |
| Investigate a gap | Select an unresolved callout or open **Coverage** | Issue status, reason, source evidence, and associated graph items when available |

The graph draws resolved edges as solid lines. Legacy candidates use dashed lines. Candidates bearing `multiple-route-matches` or `incomplete-dispatch` use the ambiguous style. All candidate edges stop automatic traversal. File imports and model-to-model schema relations can be inspected independently of the request trace. The Database schema view reflects static Prisma evidence from the selected snapshot; it does not inspect a live database.

The coverage dashboard reports matching frontend calls and complete dispatch chains against the discovered calls and routes. It also preserves engine-reported totals and warns about inconsistent summary records. Archive skip counts apply to ingestion. Analysis skip counts apply to recognized items in the retained snapshot.
