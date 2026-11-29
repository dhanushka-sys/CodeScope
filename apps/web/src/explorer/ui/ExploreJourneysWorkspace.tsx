import type { SourceReference } from "@codescope/analysis-engine";
import { useMemo } from "react";
import type { ExplorerDataset } from "../data/types";
import { buildCoverageReport } from "../model/coverage";
import type { ProjectUnderstandingModel } from "../model/project-understanding";
import { buildGitHubSourceLink } from "../model/source-links";
import { filterUserJourneys, type UserJourney, type UserJourneyCatalog } from "../model/user-journeys";
import { ExplorerIcon } from "./ExplorerIcon";

export interface JourneySelection {
  readonly areaId: string;
  readonly query: string;
  readonly journeyId: string | null;
}

interface ExploreJourneysWorkspaceProps {
  readonly dataset: ExplorerDataset;
  readonly understanding: ProjectUnderstandingModel;
  readonly catalog: UserJourneyCatalog;
  readonly selection: JourneySelection;
  readonly onSelection: (selection: JourneySelection) => void;
  readonly onInspectNode: (nodeId: string) => void;
  readonly onInspectJourney: (journey: UserJourney) => void;
  readonly onInspectEdge: (edgeId: string) => void;
  readonly onStartTrace: (entryNodeId: string) => void;
}

export function ExploreJourneysWorkspace({
  dataset,
  understanding,
  catalog,
  selection,
  onSelection,
  onInspectNode,
  onInspectJourney,
  onInspectEdge,
  onStartTrace,
}: ExploreJourneysWorkspaceProps) {
  const { areaId, query, journeyId } = selection;
  const filteredJourneys = useMemo(() => filterUserJourneys(catalog, areaId, query), [catalog, areaId, query]);
  const activeJourney = filteredJourneys.find((journey) => journey.id === journeyId) ?? filteredJourneys[0];
  const coverage = useMemo(() => buildCoverageReport(dataset), [dataset]);
  const frameworkIssues = coverage.issues.filter(({ issue }) => /^(?:NestJS|FastAPI|Mongoose|OpenClaw) /u.test(issue.reason));
  const openClawPlugin = frameworkIssues.some(({ issue }) => issue.reason.startsWith("OpenClaw plugin detected."));
  const unsupportedFrameworks = [...new Set(frameworkIssues.map(({ issue }) => issue.reason.split(" ", 1)[0]!))];
  const syntaxFailures = coverage.issues.filter(({ issue }) => issue.reason.startsWith("Source skipped due to a TypeScript syntax error"));
  const { entryPoints } = dataset.result.coverage;
  const counts = new Map<string, number>();
  for (const node of dataset.result.nodes) counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1);
  const hasFlows = catalog.journeys.length > 0;
  const hasEventHooks = (counts.get("event-hook") ?? 0) > 0;
  const hasHttpFlowNodes = (counts.get("component") ?? 0) + (counts.get("route") ?? 0) + (counts.get("api-call") ?? 0) > 0;
  const flowLabel = hasEventHooks ? hasHttpFlowNodes ? "application flows" : "event flows" : "request flows";
  const hasEntries = entryPoints && (entryPoints.frontend.length > 0 || entryPoints.backend.length > 0);
  const hasFlowNodes = hasHttpFlowNodes || hasEventHooks;

  return (
    <div className="cs-explore-page" data-testid="explore-journeys-view">
      <header className="cs-u-section-header">
        <div>
          <h1>{flowLabel[0]!.toUpperCase() + flowLabel.slice(1)}</h1>
        </div>
      </header>

      <div className="cs-u-uncertainty-box" role="note" data-testid="journey-limitation-notice">
        <ExplorerIcon name="alert" size={16} />
        <div>
          <strong>Trace scope</strong>
          <p>{catalog.limitationSummary}</p>
          {hasFlows && coverage.totals.resolvedEdges === 0 ? <p>Source locations were found without any resolved relationships.</p> : null}
          {unsupportedFrameworks.length > 0 ? <p>Unsupported analysis layers detected for {unsupportedFrameworks.join(", ")}.
            {hasFlows ? " Partial flows from supported source are available." : " No flows could be projected from supported source."}</p> : null}
        </div>
      </div>

      {hasFlows ? (
        <div className="cs-j-filter-bar" role="group" aria-label="Filter user journeys by application area">
          <button type="button" className={`cs-j-area-chip ${areaId === "all" ? "is-active" : ""}`}
            aria-pressed={areaId === "all"} onClick={() => onSelection({ ...selection, areaId: "all" })}>
            All areas ({catalog.journeys.length})
          </button>
          {catalog.areas.map((area) => (
            <button key={area.id} type="button" className={`cs-j-area-chip ${areaId === area.id ? "is-active" : ""}`}
              aria-pressed={areaId === area.id} onClick={() => onSelection({ ...selection, areaId: area.id })}>
              {area.title} ({area.count})
            </button>
          ))}
          <input className="cs-j-search" type="search" aria-label={`Search ${flowLabel}`} placeholder={`Search ${flowLabel}`}
            value={query} onChange={(event) => onSelection({ ...selection, query: event.target.value })} />
        </div>
      ) : null}

      {filteredJourneys.length === 0 ? (
        <div className="cs-u-empty-card" data-testid="journey-empty-state">
          <h3>{hasFlows ? `No ${flowLabel} match these filters` : unsupportedFrameworks.length
            ? `Unsupported ${flowLabel} patterns` : `No ${flowLabel} found`}</h3>
          <p>{hasFlows ? "Change the search or area to see other flows." :
            hasFlowNodes ? `Architecture was extracted, but ${flowLabel} projection produced no journeys.` :
              syntaxFailures.length && coverage.totals.parsedCodeFiles === 0
                ? "Source files could not be parsed. See analysis diagnostics for the skipped locations."
                : openClawPlugin
                  ? "This public repository imported successfully, but no statically named OpenClaw event hook could be traced. Dynamic event names or unsupported callback bindings are not resolvable yet."
                : unsupportedFrameworks.length ? "See analysis diagnostics for detected patterns and unavailable layers." :
                  hasEntries ? "Entry points were detected. No frontend components, API calls, or backend routes could be extracted."
                    : "No supported frontend or backend entry points were detected in the retained source."}</p>
          {hasFlows ? <button type="button" className="cs-btn cs-btn-secondary cs-small"
            onClick={() => onSelection({ ...selection, areaId: "all", query: "" })}>Clear filters</button> : null}
        </div>
      ) : (
        <div className="cs-j-split">
          <aside className="cs-j-sidebar" aria-label="Detected flows" data-testid="journey-list">
            <h3>Detected Flows ({filteredJourneys.length})</h3>
            <ul>
              {filteredJourneys.map((journey) => (
                <li key={journey.id}>
                  <button
                    type="button"
                    className={`cs-j-item-btn ${activeJourney?.id === journey.id ? "is-active" : ""}`}
                    aria-pressed={activeJourney?.id === journey.id}
                    onClick={() => onSelection({ ...selection, journeyId: journey.id })}
                    data-testid={`journey-item-${journey.id}`}
                  >
                    <div className="cs-j-item-top">
                      <span className={`cs-j-status-pill is-${journey.status}`}>{journey.statusLabel}</span>
                      <span className="cs-tiny cs-muted">{journey.steps.length} steps</span>
                    </div>
                    <strong>{journey.title}</strong>
                    <span className="cs-tiny cs-muted">{journey.areaTitle}</span>
                    <span className="cs-tiny cs-muted cs-j-entry-path" title={journey.steps[0]?.filePath}>{journey.steps[0]?.filePath}</span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          {activeJourney ? (
            <section className="cs-j-detail" data-testid="active-journey-detail" aria-label={activeJourney.title}>
              <div className="cs-j-detail-head">
                <div>
                  <span className={`cs-j-status-pill is-${activeJourney.status}`}>{activeJourney.statusLabel}</span>
                  <h2>{activeJourney.title}</h2>
                  <p>{activeJourney.summary}</p>
                </div>
                <div className="cs-j-head-actions">
                  {activeJourney.traceTargetNodeId ? (
                    <button
                      type="button"
                      className="cs-btn cs-btn-secondary cs-small"
                      onClick={() => onStartTrace(activeJourney.traceTargetNodeId!)}
                    >
                      <ExplorerIcon name="trace" size={14} />
                      <span>Technical Request Trace</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="cs-btn cs-btn-primary cs-small"
                    onClick={() => onInspectJourney(activeJourney)}
                  >
                    <ExplorerIcon name="investigate" size={14} />
                    <span>Inspect in Graph</span>
                  </button>
                </div>
              </div>

              <ol className="cs-j-timeline" data-testid="journey-timeline">
                {activeJourney.steps.map((step) => (
                  <li key={step.id} className={`cs-j-step is-${step.stage} is-status-${step.evidenceStatus}`}>
                    <div className="cs-j-step-rail" aria-hidden="true">
                      <span className="cs-j-step-num">{step.order}</span>
                    </div>
                    <div className="cs-j-step-card">
                      <div className="cs-j-step-meta">
                        <span className="cs-j-stage-label">{step.stageLabel}</span>
                        <span className={`cs-badge ${step.evidenceStatus === "confirmed" ? "cs-badge-resolved" : step.evidenceStatus === "unresolved" ? "cs-badge-ambiguous" : "cs-badge-candidate"}`}>
                          {step.evidenceStatus}
                        </span>
                      </div>
                      <h3>{step.title}</h3>
                      <p>{step.detail}</p>
                      <div className="cs-j-step-links">
                        {step.filePath ? (
                          <code>
                            {step.filePath}
                            {step.line ? `:${step.line}` : ""}
                          </code>
                        ) : null}
                        <div className="cs-j-step-btns">
                          {step.nodeId ? (
                            <button type="button" className="cs-link-btn" onClick={() => onInspectNode(step.nodeId!)}>
                              Open node →
                            </button>
                          ) : null}
                          {step.edgeId ? <button type="button" className="cs-link-btn"
                            onClick={() => onInspectEdge(step.edgeId!)}>Open connection →</button> : null}
                          {step.githubUrl ? (
                            <a href={step.githubUrl} target="_blank" rel="noopener noreferrer" className="cs-link-btn">
                              GitHub source ↗
                            </a>
                          ) : null}
                        </div>
                      </div>
                      {step.evidence?.length ? <details className="cs-j-proof">
                        <summary>Source evidence</summary>
                        <EvidenceLocations dataset={dataset} references={step.evidence} />
                      </details> : null}
                    </div>
                  </li>
                ))}
              </ol>

              {activeJourney.gaps.length > 0 ? (
                <div className="cs-u-area-gaps" data-testid="journey-gaps-box">
                  <strong>Missing or Unverified Steps:</strong>
                  <ul>
                    {activeJourney.gaps.map((gap) => (
                      <li key={gap}>{gap}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      )}
      <details className="cs-u-empty-card cs-j-diagnostics" data-testid="journey-diagnostics">
        <summary>Analysis diagnostics</summary>
        <dl>
          <div><dt>Languages</dt><dd>{understanding.identity.languages.map(({ label }) => label).join(", ") || "None detected"}</dd></div>
          <div><dt>Frameworks</dt><dd>{[...new Set([...understanding.identity.frameworks.map(({ name }) => name), ...unsupportedFrameworks])].join(", ") || "None detected"}</dd></div>
          <div><dt>Parsed JavaScript and TypeScript files</dt><dd>{coverage.totals.parsedCodeFiles}</dd></div>
          <div><dt>Source files with syntax errors</dt><dd>{syntaxFailures.length}</dd></div>
          <div><dt>Frontend entry points</dt><dd>{entryPoints?.frontend.length ?? "Unavailable in this report"}</dd></div>
          <div><dt>Backend entry points</dt><dd>{entryPoints?.backend.length ?? "Unavailable in this report"}</dd></div>
          <div><dt>Components</dt><dd>{counts.get("component") ?? 0}</dd></div>
          <div><dt>API calls</dt><dd>{counts.get("api-call") ?? 0}</dd></div>
          <div><dt>Backend routes</dt><dd>{counts.get("route") ?? 0}</dd></div>
          <div><dt>Handlers</dt><dd>{counts.get("handler") ?? 0}</dd></div>
          <div><dt>Database operations</dt><dd>{dataset.result.coverage.databaseOperations ?? "Unavailable in this report"}</dd></div>
          <div><dt>Resolved relationships</dt><dd>{coverage.totals.resolvedEdges}</dd></div>
          <div><dt>Candidate relationships</dt><dd>{coverage.totals.candidateEdges}</dd></div>
          <div><dt>Unresolved relationships</dt><dd>{coverage.totals.unresolvedConnections}</dd></div>
          <div><dt>Unsupported patterns</dt><dd>{coverage.totals.unsupportedPatterns}</dd></div>
          <div><dt>Skipped analysis items</dt><dd>{coverage.totals.skippedAnalysisItems}</dd></div>
          <div><dt>Projected journeys</dt><dd>{catalog.journeys.length}</dd></div>
        </dl>
        {entryPoints && hasEntries ? <details className="cs-j-proof">
          <summary>Entry point locations</summary>
          <EvidenceLocations dataset={dataset} references={[...entryPoints.frontend, ...entryPoints.backend]} />
        </details> : null}
        {[...frameworkIssues, ...syntaxFailures].slice(0, 12).map(({ index, issue }) => (
          <div key={index} className="cs-j-proof">
            <p>{issue.reason}</p>
            <EvidenceLocations dataset={dataset} references={issue.evidence.slice(0, 1)} />
          </div>
        ))}
      </details>
    </div>
  );
}


function EvidenceLocations({ dataset, references }: { dataset: ExplorerDataset; references: readonly SourceReference[] }) {
  return <ul>{references.map((reference, index) => {
    const link = buildGitHubSourceLink(dataset.repository, reference);
    const location = `${reference.path}:${reference.range.start.line}`;
    return <li key={`${reference.fileId}:${reference.range.start.offset}:${index}`}>
      {link.ok ? <a href={link.url} target="_blank" rel="noopener noreferrer">{location}</a> : location}
    </li>;
  })}</ul>;
}
