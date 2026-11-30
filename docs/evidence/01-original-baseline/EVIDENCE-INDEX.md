# Evidence index

This packet records the pre-AWS CodeScope application baseline at `9600bcc88d228dea78c00d5c794852c7d8dc79bc`. The local annotated tag `v0.1.0-baseline` points to that commit. The documentation files below were added after tagging and are not part of the baseline source commit.

## Evidence included

| Evidence | Location | State |
| --- | --- | --- |
| Baseline identity, product, and state | [BASELINE.md](./BASELINE.md) | Recorded |
| Fresh automated verification and limitations | [TEST-RESULTS.md](./TEST-RESULTS.md) | 143 tests and quality checks recorded |
| Architecture and data boundaries | [ARCHITECTURE.md](./ARCHITECTURE.md) | Recorded from project documentation and source structure |
| Security controls and historical key finding | [SECURITY-BASELINE.md](./SECURITY-BASELINE.md) | Review recorded; owner action remains |
| Manual browser procedure | [MANUAL-TEST-CHECKLIST.md](./MANUAL-TEST-CHECKLIST.md) | Prepared; not executed |

## Evidence still to collect

| Evidence | Destination | State |
| --- | --- | --- |
| Homepage/dashboard screenshot | `screenshots/01-homepage.png` | Not captured |
| Public repository import and pinned revision | `screenshots/02-public-import.png` | Not captured |
| Analysis overview | `screenshots/03-analysis-overview.png` | Not captured |
| Interactive architecture graph | `screenshots/04-architecture-graph.png` | Not captured |
| Request-flow exploration | `screenshots/05-request-flow.png` | Not captured |
| Commit-pinned source evidence | `screenshots/06-source-evidence.png` | Not captured |
| Coverage view | `screenshots/07-coverage.png` | Not captured |
| Security-specific findings view, or evidence that no such view exists | `screenshots/08-security-findings.png` | Not captured |
| Import error handling | `screenshots/09-import-error.png` | Not captured |
| Mobile-sized responsive view | `screenshots/10-mobile.png` | Not captured |
| Manual browser outcomes, browser version, and run date | `MANUAL-TEST-CHECKLIST.md` | Pending |

## Raw artifacts and provenance

- No pre-existing persistent screenshot, video, coverage, or browser report artifacts were found during inspection.
- The fresh Playwright run used the list reporter, passed without retries, and produced no saved screenshot, video, or trace evidence. Its observed counts are recorded in `TEST-RESULTS.md`; raw terminal logs were not saved.
- Test results are from the tagged commit and are automated. They are not a manual acceptance record or proof of a live import from arbitrary repositories.
- No secret values or private-key contents are included. The historical key finding is supported by commit/path and marker checks only.
- No AWS service, SDK, infrastructure, or application change was made while preparing this packet.

When adding screenshots, preserve original files and record the date, browser/version, viewport, and repository revision. Redact credentials and unrelated personal information; do not alter screenshots in a way that changes the observed application behavior.
