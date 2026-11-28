# Deployment

## Build

From the workspace root on a machine with Node.js 24+ and pnpm 11.25.0, run

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
```

The engine compiles to `packages/analysis-engine/dist`. Next.js exports the web app to `apps/web/out`. Keep the CLI and its installed workspace dependencies on the machine that will analyze repositories.

## Serve the explorer

Publish the **contents** of `apps/web/out` at the root of a static HTTP origin. Serve `index.html` at `/`, map `/explore` to `explore.html`, and serve the generated `_next` assets and `samples/next-express-prisma.json` at their original paths. Configure the host to serve the generated 404 page for unknown routes.

To preview the exact export on loopback from the workspace root, run

```sh
pnpm --filter @codescope/web exec node test/e2e/static-server.mjs
```

Open [the production preview](http://127.0.0.1:4173/explore), hard-refresh the route and load the sample. The preview server is the same local server used by the browser tests. Stop it before running the suite on the same port.

## Operating model

The web host serves application assets and the controlled sample. Developers run imports in their own terminal and open exported reports locally. The browser requires JavaScript. GitHub imports require outbound HTTPS to GitHub's API and archive endpoints. Following an evidence link opens the referenced revision on GitHub. No application database, hosted analysis service, or provider-specific deployment credentials are needed for this baseline.
