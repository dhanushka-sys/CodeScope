# GitHub App connection

**Connect GitHub** opens a new CodeScope tab. Select **Continue with GitHub**, choose the account and repositories on GitHub, and return to the connection page. Once the browser session is connected, the original explorer tab shows the account in its header. Select it to browse repositories.

## Create and configure the app

1. In GitHub, open **Settings → Developer settings → GitHub Apps → New GitHub App**.
2. Set the **Setup URL** to `https://YOUR-CODESCOPE-HOST/api/github/setup`. Use the same hostname and port you open in the browser. For a local server on port 3001, enter `http://127.0.0.1:3001/api/github/setup`. Under **Post installation**, enable **Redirect on update** so GitHub also returns to CodeScope when an existing installation is updated. Save the settings, then start the connection from CodeScope so the browser receives fresh setup state.
3. Under **Repository permissions**, grant **Contents: Read-only** and **Metadata: Read-only**. Do not grant write permissions. CodeScope requests installation credentials constrained to those read permissions.
4. Disable webhooks; CodeScope does not use them. Allow installation on the accounts where the app should be available.
5. Save the app, install it on the desired personal account or organization, and select the repositories to expose.
6. Generate a private key for the app. Keep the key out of source control and configure the server environment:

| Variable | Value |
| --- | --- |
| `GITHUB_APP_ID` | The numeric App ID shown in the app settings |
| `GITHUB_APP_SLUG` | The app's URL slug from `https://github.com/apps/SLUG` |
| `GITHUB_APP_PRIVATE_KEY` | The generated PEM private key; escaped `\n` line breaks are supported |
| `GITHUB_SESSION_SECRET` | A random secret of at least 32 characters used to sign the short-lived installation session |

Generate a session secret with Node.js:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

For local development, place these values in `apps/web/.env.local` (start from the workspace `.env.example`). For deployment, set them in the hosting provider's secret environment configuration. Restart the Next.js server after changing them.

## How access works

The install redirect uses a one-time state value to protect the callback. CodeScope stores only a signed installation ID in a `HttpOnly`, `SameSite=Lax` cookie for up to 12 hours. On each repository-list or analysis request, the server signs a short-lived GitHub App JWT, requests a temporary installation token scoped to read-only Contents and Metadata, and uses it server-to-server. Neither the App private key nor installation token is returned to the browser or written into analysis URLs or request bodies.

**Disconnect** clears the current CodeScope session. To revoke repository access, uninstall the app or change its selected repositories in GitHub's **Settings → Applications → Installed GitHub Apps**.

## Private repositories you collaborate on

Use **Connect as a collaborator** for repositories your GitHub account can access. To make this option available, register a separate GitHub OAuth App and set its callback URL to `https://YOUR-CODESCOPE-HOST/api/github/account/callback`. Set `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, and `GITHUB_OAUTH_CALLBACK_URL` on the server. The OAuth app requests GitHub’s `repo` scope, which includes write permissions. CodeScope uses the token to list repositories and read source. GitHub organization restrictions still apply. Prefer the read-only GitHub App connection when possible; enable this optional flow only when users understand and accept the broader scope.

For a trusted single-user workstation, sign in to GitHub CLI and set `GITHUB_LOCAL_CLI_ORIGIN=http://127.0.0.1:3001` to enable **Use local GitHub account** on that origin. Bind the server to `127.0.0.1` and keep it off public networks and reverse proxies. Both account options store the token in an encrypted, HttpOnly session cookie for up to 12 hours.
