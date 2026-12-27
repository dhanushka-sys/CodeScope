# CodeScope

CodeScope follows requests through a pinned source repository. The local analyzer discovers Next.js and React entry points, component renders, fetch and Axios requests, Express routes and handlers, and Prisma model operations. Explore **Request flows** to search and filter complete or partial flows, open commit-pinned source evidence, or highlight a flow in the architecture graph.

## Run locally

Use Node.js 24 or newer and pnpm 11.25.0. Run these commands from the workspace root.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm dev
```

### Try the bundled demo

Open the [products sample](http://127.0.0.1:3000/explore?sample=products). It loads a saved analysis snapshot from the local server. You can explore it without connecting GitHub, configuring an AI provider, or starting a database.

1. In **Understand**, look for `codescope-fixtures/products` and the **Sample** badge.
2. Select **Investigate → Layer summary**. Look for **6** main parts and **5** connections.
3. Open **Database schema** and find the `name` field of type `String` on `Product`.
4. Switch to **Detailed** and open **Request trace**. Follow `ProductsPage` through the API call, `GET /api/products`, the inline handler, and `listProducts` to the `Product` model.
5. Open **Coverage** and check **Resolved Edges** for **5**.

The trace shows static relationships. The sample's **100% route coverage** means the analyzer traced the one Express route it discovered. It does not measure runtime test coverage. See [known limitations](docs/KNOWN_LIMITATIONS.md).

### Run a fresh analysis

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) (or `/explore`), paste a GitHub repository URL (`https://github.com/owner/repo`), and click **Map repository**. Public repositories work without a connection. To browse private repositories, click **Connect GitHub** and install the configured CodeScope GitHub App on your account or organization, selecting the repositories to grant. No personal access token is requested or pasted. The app owner must configure GitHub App credentials on the server first; see the [GitHub App setup guide](docs/GITHUB_APP_SETUP.md). Use HTTPS when hosting the app.

The Next.js server routes resolve the repository's default-branch commit SHA, ingest its archive in memory, and run static analysis. The architecture overview groups analyzer results into major system layers; select a layer or connection for evidence and expand technical details for paths. Investigate also includes a Database schema view for parsed Prisma fields and model relationships. Other retained languages, including Java, are inventoried but are not yet traced by the relationship analyzer.

## CLI usage (optional)

In a terminal at the workspace root, you can also run the analyzer directly from the CLI:

```sh
pnpm repo:import https://github.com/owner/repo --analyze --output analysis.json
```

Each run resolves the current default branch to a full commit SHA. Add `--include-imports` to include file-level dependencies in the graph. An import without either analysis flag produces an inventory.

## Workspace

| Location | Responsibility |
| --- | --- |
| `packages/analysis-engine` | GitHub import, safe archive reader, snapshot, static analysis, CLI, engine tests |
| `apps/web` | Next.js app and API routes, report validation, architecture graph, inspectors, trace and coverage |
| `fixtures/next-express-prisma` | Source inputs for the repeatable products example |

## Verification

```sh
pnpm lint
pnpm test
pnpm typecheck
pnpm build
pnpm --filter @codescope/web exec playwright install chromium
pnpm test:e2e
```

## Contributing

Start with the [contributing guide](CONTRIBUTING.md) for setup, small reproducible fixtures, and pull request verification.

## Documentation

- [Product overview](docs/PRODUCT_OVERVIEW.md) and [feature guide](docs/FEATURES.md)
- [System architecture](docs/SYSTEM_ARCHITECTURE.md), [data flow](docs/DATA_FLOW.md), and [technology stack](docs/TECH_STACK.md)
- [Known limitations](docs/KNOWN_LIMITATIONS.md), [testing](docs/TESTING.md), and [deployment](docs/DEPLOYMENT.md)
- [GitHub App connection setup](docs/GITHUB_APP_SETUP.md)
- [Local development and importer limits](docs/local-development.md)
