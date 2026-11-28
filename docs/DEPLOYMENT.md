# Deployment

## Build

From the workspace root on a machine with Node.js 24+ and pnpm 11.25.0, run

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
```

The engine compiles to `packages/analysis-engine/dist`. Next.js builds static pages and assets plus dynamic server routes under `apps/web/.next`. The API routes need a Node.js-capable Next.js host; this application is not a static-only export.

## Serve the explorer

Run the production server from the workspace root with

```sh
pnpm --filter @codescope/web start
```

The service serves the app and handles `POST /api/analyze`, `GET /api/github/repositories`, and GitHub App setup/session routes. Deploy the Next.js server output to a supported Node.js host, or use a platform adapter that preserves these routes. Static pages may be cached, but do not cache authenticated API responses.

## Operating model

The web server performs imports and analysis in memory and needs outbound HTTPS access to GitHub's API, app-installation, and archive endpoints. Configure a GitHub App with read-only Contents and Metadata permissions and set `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, and `GITHUB_SESSION_SECRET` as server environment secrets. See [GitHub App connection setup](GITHUB_APP_SETUP.md). Host over HTTPS and apply your hosting provider's request/logging controls. CodeScope stores a signed installation ID in an HttpOnly cookie and creates temporary read-only installation tokens server-side; it does not persist those tokens or the repository contents. Following an evidence link opens the referenced revision on GitHub. No application database or hosted analysis service is required.
