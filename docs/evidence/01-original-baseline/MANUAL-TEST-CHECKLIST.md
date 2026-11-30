# Manual browser evidence checklist

**Status: pending.** No manual browser session or screenshot was performed during baseline verification. Automated Playwright results are documented separately and do not fill in these manual outcomes.

## Prepare

1. Use the tagged baseline commit: `v0.1.0-baseline` (`9600bcc88d228dea78c00d5c794852c7d8dc79bc`).
2. From the repository root, install dependencies if needed using `pnpm install --frozen-lockfile --ignore-scripts`.
3. Start the app with `pnpm dev` and open `http://127.0.0.1:3000` (or `/explore`).
4. Use **Try a sample** for repeatable graph and trace checks. For a live import, use a public repository and record its full commit SHA; public analysis does not require connecting GitHub.
5. Do not install dependencies from or execute an imported repository. Do not include private repository details, tokens, cookies, or environment values in screenshots.
6. Create `docs/evidence/01-original-baseline/screenshots/` and save screenshots using the suggested names below. Include the browser URL and visible state where practical; redact account or credential data.

## Checklist

| Status | Area | Steps and expected observation | Suggested screenshot |
| --- | --- | --- | --- |
| [ ] Pending | Homepage/dashboard | Open the landing page and record the visible repository entry workflow and navigation. | `01-homepage.png` |
| [ ] Pending | Repository import | Import a public GitHub URL. Record the repository and pinned revision shown; note any progress and completion states. | `02-public-import.png` |
| [ ] Pending | Analysis results | Inspect the generated overview, graph, repository identity, and any reported limitations. Do not infer missing details. | `03-analysis-overview.png` |
| [ ] Pending | Interactive architecture graph | Select nodes and edges, use search and filters, pan/zoom, and move a node. Confirm the visible graph remains usable. | `04-architecture-graph.png` |
| [ ] Pending | Request-flow exploration | Select a supported API call or route and open its confirmed/partial trace. Record ambiguity and unresolved steps as shown. | `05-request-flow.png` |
| [ ] Pending | Source-code evidence | Open a source reference and confirm it points to the pinned repository revision and relevant file/range. | `06-source-evidence.png` |
| [ ] Pending | Coverage | Open Coverage and record discovered-call/route counts, skipped items, and any coverage caveats. | `07-coverage.png` |
| [ ] Pending | Security findings | Check whether the UI exposes a security-specific findings panel. Record what is actually present or explicitly record that no such panel exists. Do not present static architecture/coverage output as a vulnerability scan. | `08-security-findings.png` |
| [ ] Pending | Error handling | Submit a malformed non-GitHub URL and record the user-facing validation message. Do not use a huge repository merely to trigger a resource limit. | `09-import-error.png` |
| [ ] Pending | Responsive UI | Use browser responsive tools at a mobile-sized viewport and inspect navigation, graph, and overflow. | `10-mobile.png` |

After each check, replace `Pending` with `Pass`, `Fail`, or `Not applicable`, add the date and browser/version, and note the screenshot path. Preserve failures and unexpected behavior; do not edit the application to make evidence appear successful.

## Outcome record

- Manual run date: not performed
- Browser/version: not recorded
- Screenshots: none captured
- Live public repository import: not performed as a manual check
- Live private repository import: not performed
