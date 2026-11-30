# Security baseline

## Reviewed controls

The baseline documentation and implementation describe these controls:

- Imported source is analyzed statically; CodeScope does not run it or install its dependencies.
- Repository archives and Git-tree metadata are subject to configured limits and validation. Unsafe paths and unsupported archive entry types are rejected.
- Analysis is pinned to a full commit SHA, and source evidence carries repository/revision identity and bounded source ranges.
- Public repositories require no user credential. Private GitHub App access uses short-lived server-side installation credentials scoped to read-only Contents and Metadata permissions.
- Installation state is protected by one-time callback state and a signed, HttpOnly session cookie. App secrets and installation tokens are not sent to the browser.
- The API limits JSON request body sizes. The application does not provide its own request-rate limiter; deployment-level limits are recommended.

These controls are a code/documentation review, not a formal penetration test, independent security audit, or dependency vulnerability scan. See [deployment security guidance](../../DEPLOYMENT.md) and [GitHub App setup](../../GITHUB_APP_SETUP.md).

## Historical private-key finding

**Action required: treat the historical GitHub App private key as exposed unless the owner has already revoked it.**

A private-key PEM was present in reachable Git history at commit `2a0aa9cbaaa7f56effbedb1a108b0faa074e8d44` under the `GitHub Key/` directory. Commit `fb5c279b726e8364ac9279d38aba924775aaeca8` later deleted that file from the current tree and changed `.env.example` and `.gitignore`. The deletion did not remove the earlier blob from reachable history. The scan checked key markers only and did not print, copy, or record any key contents.

A private-key marker was also found in historical revisions of `.env.example`. The block checked there did not match the PEM file from the cited commit; this inspection did not establish whether that block was a placeholder or a separate credential. Review it securely and treat it as potentially sensitive until its status is known.

At the tested baseline commit, a marker scan found no private-key PEM marker in tracked files. The local `GitHub Key` directory contained no files. The values in `.env.local` and any hosting secret store were not inspected, and the active/revoked status of any GitHub App key was not verified.

## Owner actions

1. In GitHub App settings, identify the key corresponding to the historical credential without copying it into chat, source control, or this evidence packet.
2. Revoke/delete that key in GitHub App settings if it has not already been revoked. Removing a file or rotating to a new key does not itself revoke the old key.
3. Generate a replacement key and update only the server-side secret configuration used by trusted deployments. Verify the app works with the replacement and that the old key can no longer authenticate.
4. Review historical `.env.example` revisions securely; confirm whether the PEM marker was placeholder data or a second credential. Revoke any credential that may have been real.
5. If history cleanup is desired, plan it separately with repository collaborators and forks. History rewriting does not replace credential revocation.
6. Confirm the GitHub App uses only required read-only permissions. The optional collaborator OAuth flow requests GitHub's broader `repo` scope; enable it only with an explicit need and user understanding.

No credential was revoked, rotated, or modified during baseline preparation.
