import { useMemo, useState } from "react";
import type { ProjectUnderstandingModel } from "../model/project-understanding";
import type { UserJourney, UserJourneyCatalog } from "../model/user-journeys";
import { ExplorerIcon } from "./ExplorerIcon";

interface ExploreJourneysWorkspaceProps {
  readonly understanding: ProjectUnderstandingModel;
  readonly catalog: UserJourneyCatalog;
  readonly initialAreaId?: string | null;
  readonly onInspectNode: (nodeId: string) => void;
  readonly onStartTrace: (entryNodeId: string) => void;
}

export function ExploreJourneysWorkspace({
  understanding,
  catalog,
  initialAreaId = null,
  onInspectNode,
  onStartTrace,
}: ExploreJourneysWorkspaceProps) {
  const [areaFilter, setAreaFilter] = useState<string>(initialAreaId ?? "all");

  const filteredJourneys = useMemo(() => {
    if (areaFilter === "all") return catalog.journeys;
    const matches = catalog.journeys.filter((journey) => journey.areaId === areaFilter);
    return matches.length > 0 ? matches : catalog.journeys;
  }, [catalog.journeys, areaFilter]);

  const [selectedJourneyId, setSelectedJourneyId] = useState<string | null>(
    () => filteredJourneys[0]?.id ?? null,
  );

  const activeJourney: UserJourney | null = useMemo(() => {
    return (
      filteredJourneys.find((j) => j.id === selectedJourneyId) ??
      filteredJourneys[0] ??
      null
    );
  }, [filteredJourneys, selectedJourneyId]);

  return (
    <div className="cs-explore-page" data-testid="explore-journeys-view">
      <header className="cs-u-section-header">
        <div>
          <span className="cs-u-eyebrow">USER JOURNEY EXPLORER</span>
          <h1>Interactive End-to-End Request Journeys</h1>
          <p className="cs-muted cs-small">
            Follow how screens, API calls, Express routes, middleware, services, and database models connect — strictly grounded in static analysis.
          </p>
        </div>
      </header>

      <div className="cs-u-uncertainty-box" role="note" data-testid="journey-limitation-notice">
        <ExplorerIcon name="alert" size={16} />
        <div>
          <strong>UI Navigation Reconstruction Boundary</strong>
          <p>{catalog.limitationSummary}</p>
        </div>
      </div>

      {/* Functional area filter bar */}
      {understanding.applicationMap.areas.length > 0 ? (
        <div className="cs-j-filter-bar" role="group" aria-label="Filter user journeys by application area">
          <button
            type="button"
            className={`cs-j-area-chip ${areaFilter === "all" ? "is-active" : ""}`}
            onClick={() => setAreaFilter("all")}
          >
            All areas ({catalog.journeys.length})
          </button>
          {understanding.applicationMap.areas
            .filter((area) => area.allNodeIds.length > 0)
            .map((area) => (
              <button
                key={area.id}
                type="button"
                className={`cs-j-area-chip ${areaFilter === area.id ? "is-active" : ""}`}
                onClick={() => {
                  setAreaFilter(area.id);
                  const first = catalog.journeys.find((j) => j.areaId === area.id);
                  if (first) setSelectedJourneyId(first.id);
                }}
              >
                {area.title}
              </button>
            ))}
        </div>
      ) : null}

      {catalog.journeys.length === 0 ? (
        <div className="cs-u-empty-card">
          <h3>No End-to-End User Journeys Reconstructed</h3>
          <p>
            Static analysis did not find resolvable Next.js component entries or Express HTTP routes in this snapshot. Missing UI router transitions or external backend frameworks are never fabricated.
          </p>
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
                    onClick={() => setSelectedJourneyId(journey.id)}
                    data-testid={`journey-item-${journey.id}`}
                  >
                    <div className="cs-j-item-top">
                      <span className={`cs-j-status-pill is-${journey.status}`}>{journey.statusLabel}</span>
                      <span className="cs-tiny cs-muted">{journey.steps.length} steps</span>
                    </div>
                    <strong>{journey.title}</strong>
                    <span className="cs-tiny cs-muted">{journey.areaTitle}</span>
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
                    onClick={() => onInspectNode(activeJourney.entryNodeId)}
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
                          {step.githubUrl ? (
                            <a href={step.githubUrl} target="_blank" rel="noopener noreferrer" className="cs-link-btn">
                              GitHub source ↗
                            </a>
                          ) : null}
                        </div>
                      </div>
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
    </div>
  );
}
