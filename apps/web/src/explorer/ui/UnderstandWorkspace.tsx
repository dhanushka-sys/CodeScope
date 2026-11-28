import { useMemo, useState } from "react";
import type { ExplorerDataset } from "../data/types";
import type { NodeLayerKind } from "../model/graph-projection";
import type {
  FunctionalAreaNode,
  ProjectUnderstandingModel,
  RelationshipClassification,
} from "../model/project-understanding";
import type { AiUnderstandResponse, AiUnderstandingEvidenceRequest } from "../../server/ai/types";
import { ExplorerIcon } from "./ExplorerIcon";
import { LayerShapeIcon } from "./LayerShapeIcon";

interface UnderstandWorkspaceProps {
  readonly dataset: ExplorerDataset;
  readonly model: ProjectUnderstandingModel;
  readonly onExploreArea: (areaId?: string) => void;
  readonly onInspectNode: (nodeId: string) => void;
  readonly onFilterLayerJump: (kind: NodeLayerKind) => void;
  readonly onOpenInvestigate: (view: "architecture" | "overview" | "coverage") => void;
}

const RELATIONSHIP_LABELS: Readonly<
  Record<RelationshipClassification, { readonly label: string; readonly tone: string; readonly hint: string }>
> = {
  "confirmed-request": {
    label: "Confirmed Request",
    tone: "is-confirmed",
    hint: "Verified AST call, Express dispatch, handler, or Prisma query edge.",
  },
  "confirmed-render": {
    label: "Confirmed UI Render",
    tone: "is-render",
    hint: "Verified static JSX component render (not full runtime screen navigation).",
  },
  "static-import": {
    label: "Static Import",
    tone: "is-import",
    hint: "Module import dependency only; does not prove runtime user flow.",
  },
  "inferred-grouping": {
    label: "Inferred Grouping",
    tone: "is-inferred",
    hint: "Grouped by route domain, directory, or schema naming — not a verified execution chain.",
  },
  unknown: {
    label: "Unresolved / Unknown",
    tone: "is-unknown",
    hint: "Includes unresolved fetches, dynamic routes, or unverified boundaries.",
  },
};

function areaIcon(iconKey: FunctionalAreaNode["iconKey"]) {
  switch (iconKey) {
    case "auth":
      return "shield" as const;
    case "analytics":
      return "coverage" as const;
    case "health":
      return "trace" as const;
    case "data":
      return "database" as const;
    case "ui":
      return "overview" as const;
    case "commerce":
    case "users":
    default:
      return "layers" as const;
  }
}

export function UnderstandWorkspace({
  dataset,
  model,
  onExploreArea,
  onInspectNode,
  onFilterLayerJump,
  onOpenInvestigate,
}: UnderstandWorkspaceProps) {
  const { identity, applicationMap, overview, features, gettingStarted } = model;

  const [selectedAreaId, setSelectedAreaId] = useState<string | null>(
    () => applicationMap.areas[0]?.id ?? null,
  );
  const [aiResponse, setAiResponse] = useState<AiUnderstandResponse | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [allowReadmeExcerpt, setAllowReadmeExcerpt] = useState(false);

  const selectedArea = useMemo(
    () => applicationMap.areas.find((a) => a.id === selectedAreaId) ?? applicationMap.areas[0] ?? null,
    [applicationMap.areas, selectedAreaId],
  );

  const aiNarrativeByFeatureId = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of aiResponse?.enhancement.featureNarratives ?? []) {
      map.set(item.featureId, item.summary);
    }
    return map;
  }, [aiResponse]);

  async function requestAiExplanation() {
    setAiLoading(true);
    setAiError(null);
    const payload: AiUnderstandingEvidenceRequest = {
      repositoryId: dataset.repository.id,
      owner: identity.owner,
      name: identity.name,
      commitSha: identity.commitSha,
      description: identity.description,
      applicationType: identity.applicationType,
      languages: identity.languages.map((lang) => `${lang.label} (${lang.count})`),
      frameworks: identity.frameworks.map((fw) => fw.name),
      characteristics: identity.architecturalCharacteristics,
      uncertaintyNotes: identity.analysisStatus.uncertaintyNotes,
      features: features.map((feature) => ({
        id: feature.id,
        name: feature.name,
        confidence: feature.confidence,
        entryPoints: feature.frontendEntryPoints.map((n) => n.label),
        endpoints: feature.apiEndpoints.map((n) => n.label),
        models: feature.databaseModels.map((n) => n.label),
        gaps: feature.unresolvedGaps,
      })),
      includeOptionalSnippetConsent: allowReadmeExcerpt,
      ...(allowReadmeExcerpt && identity.readmeSummary
        ? { consentedReadmeExcerpt: identity.readmeSummary }
        : {}),
    };

    try {
      const response = await fetch("/api/understand", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = (await response.json()) as AiUnderstandResponse;
      setAiResponse(data);
    } catch (error) {
      setAiError(error instanceof Error ? error.message : "Could not generate explanation.");
    } finally {
      setAiLoading(false);
    }
  }

  return (
    <div className="cs-understand-page" data-testid="understand-workspace">
      {/* A. Project Identity Hero Card */}
      <section className="cs-u-section cs-u-identity" data-testid="project-identity-section" aria-label="Project Identity">
        <div className="cs-u-identity-main">
          <div className="cs-u-badges-row">
            <span className={`cs-u-status-pill is-${identity.analysisStatus.tone}`} data-testid="analysis-status-badge">
              <span className="cs-u-status-dot" aria-hidden="true" />
              <span>{identity.analysisStatus.label}</span>
            </span>
            <span className="cs-u-type-pill">{identity.applicationType}</span>
            {identity.defaultBranch ? (
              <span className="cs-u-meta-chip">
                <ExplorerIcon name="branch" size={12} />
                {identity.defaultBranch}
              </span>
            ) : null}
            <code className="cs-u-sha-chip" title={identity.commitSha}>
              {identity.commitSha.slice(0, 7)}
            </code>
          </div>

          <div className="cs-u-headline-block">
            <h1>
              {identity.owner} / <span>{identity.name}</span>
            </h1>
            {identity.description ? (
              <p className="cs-u-repo-description" data-testid="project-description">
                {identity.description}
                <span className="cs-u-source-hint"> · via {identity.descriptionSource}</span>
              </p>
            ) : (
              <p className="cs-u-repo-description cs-muted">
                No GitHub or manifest description was provided for this repository.
              </p>
            )}
          </div>

          {/* Evidence-backed Summary + Optional Gemini Enhancement */}
          <div className="cs-u-summary-box" data-testid="ai-understanding-card">
            <div className="cs-u-summary-head">
              {aiResponse?.mode === "ai" ? (
                <span className="cs-u-provenance-tag is-ai" data-testid="summary-provenance-badge">
                  <ExplorerIcon name="sparkles" size={13} />
                  <span>AI Explanation ({aiResponse.model ?? "Gemini"}) · Derived from static evidence</span>
                </span>
              ) : (
                <span className="cs-u-provenance-tag is-static" data-testid="summary-provenance-badge">
                  <ExplorerIcon name="check" size={13} />
                  <span>Verified Static Analysis Summary</span>
                </span>
              )}

              <div className="cs-u-ai-controls">
                {identity.readmeSummary ? (
                  <label className="cs-u-consent-check" title="Optionally allow sharing the sanitized README intro paragraph when generating AI explanation">
                    <input
                      type="checkbox"
                      checked={allowReadmeExcerpt}
                      onChange={(event) => setAllowReadmeExcerpt(event.target.checked)}
                    />
                    <span>Include README summary</span>
                  </label>
                ) : null}
                <button
                  type="button"
                  className="cs-btn cs-btn-secondary cs-small"
                  onClick={() => void requestAiExplanation()}
                  disabled={aiLoading}
                  data-testid="generate-ai-summary-btn"
                >
                  <ExplorerIcon name="sparkles" size={14} />
                  <span>{aiLoading ? "Synthesizing…" : aiResponse ? "Refresh Explanation" : "Explain with AI"}</span>
                </button>
              </div>
            </div>

            <p className="cs-u-summary-copy" data-testid="project-plain-summary">
              {aiResponse ? aiResponse.enhancement.projectSummary : identity.plainEnglishSummary}
            </p>

            {aiResponse?.notice ? (
              <p className="cs-u-ai-notice" data-testid="ai-fallback-notice">
                {aiResponse.notice}
              </p>
            ) : null}
            {aiError ? <p className="cs-u-ai-notice is-error">Explanation request error: {aiError}</p> : null}

            {aiResponse ? (
              <div className="cs-u-ai-extra">
                <span className="cs-u-ai-extra-label">Suggested Start:</span>{" "}
                <span>{aiResponse.enhancement.startingRecommendation}</span>
              </div>
            ) : null}
          </div>

          {identity.analysisStatus.uncertaintyNotes.length > 0 ? (
            <div className="cs-u-uncertainty-box" role="note" data-testid="uncertainty-notes">
              <ExplorerIcon name="alert" size={15} />
              <div>
                <strong>Scope & Uncertainty Notes</strong>
                <ul>
                  {identity.analysisStatus.uncertaintyNotes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : null}
        </div>

        <aside className="cs-u-identity-aside" aria-label="Detected technologies and architectural traits">
          <div className="cs-u-meta-panel">
            <h3>Frameworks & Stack</h3>
            <div className="cs-u-chip-grid" data-testid="detected-frameworks-list">
              {identity.frameworks.length > 0 ? (
                identity.frameworks.map((fw) => (
                  <span key={fw.name} className={`cs-u-tech-chip is-${fw.category}`} title={`Detected from ${fw.source}`}>
                    <span>{fw.name}</span>
                    <small>{fw.source === "manifest" ? "pkg" : "ast"}</small>
                  </span>
                ))
              ) : (
                <span className="cs-small cs-muted">No recognized JS/TS web framework detected.</span>
              )}
            </div>
          </div>

          <div className="cs-u-meta-panel">
            <h3>Primary Languages</h3>
            <div className="cs-u-chip-grid" data-testid="detected-languages-list">
              {identity.languages.slice(0, 6).map((lang) => (
                <span key={lang.id} className="cs-u-lang-chip">
                  <span>{lang.label}</span>
                  <strong>{lang.count}</strong>
                </span>
              ))}
            </div>
          </div>

          <div className="cs-u-meta-panel">
            <h3>Architectural Characteristics</h3>
            <ul className="cs-u-traits-list">
              {identity.architecturalCharacteristics.map((trait) => (
                <li key={trait}>
                  <ExplorerIcon name="check" size={13} />
                  <span>{trait}</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </section>

      {/* B. Visual Application Map */}
      <section className="cs-u-section" data-testid="visual-application-map" aria-labelledby="app-map-heading">
        <div className="cs-u-section-header">
          <div>
            <span className="cs-u-eyebrow">VISUAL APPLICATION MAP</span>
            <h2 id="app-map-heading">Functional Areas & Confirmed Connections</h2>
            <p className="cs-muted cs-small">
              Repository components grouped into understandable product areas rather than hundreds of raw source files. Select an area to inspect how its layers connect.
            </p>
          </div>
          <div className="cs-u-section-actions">
            <button type="button" className="cs-btn cs-btn-secondary cs-small" onClick={() => onExploreArea(selectedArea?.id)}>
              <ExplorerIcon name="explore" size={14} />
              <span>User Journeys</span>
            </button>
            <button
              type="button"
              className="cs-btn cs-btn-primary cs-small"
              onClick={() => onOpenInvestigate("architecture")}
              data-testid="jump-investigate-graph-btn"
            >
              <ExplorerIcon name="investigate" size={14} />
              <span>Full Technical Graph</span>
            </button>
          </div>
        </div>

        <div className="cs-u-relationship-legend" aria-label="Relationship truth legend">
          {(Object.keys(RELATIONSHIP_LABELS) as RelationshipClassification[]).map((kind) => (
            <span key={kind} className={`cs-u-legend-pill ${RELATIONSHIP_LABELS[kind].tone}`} title={RELATIONSHIP_LABELS[kind].hint}>
              <span className="cs-u-legend-dot" aria-hidden="true" />
              {RELATIONSHIP_LABELS[kind].label}
            </span>
          ))}
        </div>

        <div className="cs-u-map-workspace">
          <div className="cs-u-area-diagram">
            {applicationMap.areas.map((area, index) => {
              const isSelected = selectedArea?.id === area.id;
              const rel = RELATIONSHIP_LABELS[area.relationshipKind];
              return (
                <div key={area.id} className="cs-u-area-sequence-item">
                  <button
                    type="button"
                    className={`cs-u-area-card ${isSelected ? "is-selected" : ""}`}
                    onClick={() => setSelectedAreaId(area.id)}
                    aria-pressed={isSelected}
                    data-testid={`app-area-card-${area.slug}`}
                  >
                    <div className="cs-u-area-card-top">
                      <span className="cs-u-area-icon">
                        <ExplorerIcon name={areaIcon(area.iconKey)} size={16} />
                      </span>
                      <span className={`cs-u-rel-badge ${rel.tone}`}>{area.confidenceLabel}</span>
                    </div>
                    <h3>{area.title}</h3>
                    <p>{area.description}</p>
                    <div className="cs-u-area-counts">
                      {area.frontendEntryPoints.length > 0 ? <span>UI: {area.frontendEntryPoints.length}</span> : null}
                      {area.apiConnections.length > 0 ? <span>Calls: {area.apiConnections.length}</span> : null}
                      {area.backendComponents.length > 0 ? <span>Backend: {area.backendComponents.length}</span> : null}
                      {area.databaseModels.length > 0 ? <span>DB: {area.databaseModels.length}</span> : null}
                      {area.allNodeIds.length === 0 ? <span>Files: {area.representativeFiles.length}</span> : null}
                    </div>
                  </button>

                  {index < applicationMap.areas.length - 1 ? (
                    <div className="cs-u-area-flow-connector" aria-hidden="true">
                      <span className="cs-u-connector-line" />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {selectedArea ? (
            <aside className="cs-u-area-detail" data-testid="area-detail-drawer" aria-label="Selected functional area details">
              <div className="cs-u-area-detail-head">
                <div>
                  <span className={`cs-u-rel-badge ${RELATIONSHIP_LABELS[selectedArea.relationshipKind].tone}`}>
                    {RELATIONSHIP_LABELS[selectedArea.relationshipKind].label}
                  </span>
                  <h3>{selectedArea.title}</h3>
                </div>
                <button type="button" className="cs-btn cs-btn-secondary cs-small" onClick={() => onExploreArea(selectedArea.id)}>
                  <span>Trace journeys</span>
                  <ExplorerIcon name="arrow" size={13} />
                </button>
              </div>

              <p className="cs-small cs-muted">{selectedArea.relationshipNote}</p>

              <div className="cs-u-area-layers-list">
                <div>
                  <h4>Frontend Entry Points</h4>
                  {selectedArea.frontendEntryPoints.length > 0 ? (
                    <ul>
                      {selectedArea.frontendEntryPoints.map((node) => (
                        <li key={node.id}>
                          <button type="button" className="cs-u-node-link" onClick={() => onInspectNode(node.id)}>
                            <LayerShapeIcon kind={node.kind} />
                            <span>{node.label}</span>
                            <code>{node.source.path}</code>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="cs-tiny cs-muted">None verified in this area</span>
                  )}
                </div>

                <div>
                  <h4>API & Backend Logic</h4>
                  {selectedArea.apiConnections.length + selectedArea.backendComponents.length > 0 ? (
                    <ul>
                      {[...selectedArea.apiConnections, ...selectedArea.backendComponents].map((node) => (
                        <li key={node.id}>
                          <button type="button" className="cs-u-node-link" onClick={() => onInspectNode(node.id)}>
                            <LayerShapeIcon kind={node.kind} />
                            <span>{node.label}</span>
                            <code>{node.kind}</code>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="cs-tiny cs-muted">No HTTP endpoints or handlers detected</span>
                  )}
                </div>

                <div>
                  <h4>Database Involvement</h4>
                  {selectedArea.databaseModels.length > 0 ? (
                    <ul>
                      {selectedArea.databaseModels.map((node) => (
                        <li key={node.id}>
                          <button type="button" className="cs-u-node-link" onClick={() => onInspectNode(node.id)}>
                            <LayerShapeIcon kind={node.kind} />
                            <span>{node.label}</span>
                            <code>{node.source.path}</code>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="cs-tiny cs-muted">No connected Prisma model confirmed</span>
                  )}
                </div>
              </div>

              {selectedArea.unresolved.length > 0 ? (
                <div className="cs-u-area-gaps">
                  <strong>Unresolved boundaries ({selectedArea.unresolved.length}):</strong>
                  <p>{selectedArea.unresolved[0]?.explanation}</p>
                </div>
              ) : null}
            </aside>
          ) : null}
        </div>

        <p className="cs-u-honesty-caption" data-testid="ui-navigation-note">
          <ExplorerIcon name="shield" size={14} />
          <span>{applicationMap.uiNavigationNote}</span>
        </p>
      </section>

      {/* C. Application Overview Layers */}
      <section className="cs-u-section" data-testid="application-overview-layers" aria-labelledby="layer-overview-heading">
        <div className="cs-u-section-header">
          <div>
            <span className="cs-u-eyebrow">APPLICATION ARCHITECTURE OVERVIEW</span>
            <h2 id="layer-overview-heading">Core Stack Layers</h2>
          </div>
        </div>

        <div className="cs-u-layer-grid">
          <article className="cs-u-layer-card is-frontend">
            <div className="cs-u-layer-head">
              <span className="cs-u-layer-icon">
                <ExplorerIcon name="overview" size={16} />
              </span>
              <h3>Frontend</h3>
              <strong>{overview.frontend.pages.length}</strong>
            </div>
            <p>{overview.frontend.summary}</p>
            <div className="cs-u-layer-items">
              {overview.frontend.pages.slice(0, 4).map((pageNode) => (
                <button key={pageNode.id} type="button" className="cs-u-layer-pill" onClick={() => onInspectNode(pageNode.id)}>
                  {pageNode.label}
                </button>
              ))}
            </div>
            <button type="button" className="cs-u-layer-jump" onClick={() => onFilterLayerJump("component")}>
              Filter UI in Graph →
            </button>
          </article>

          <article className="cs-u-layer-card is-api">
            <div className="cs-u-layer-head">
              <span className="cs-u-layer-icon">
                <ExplorerIcon name="link" size={16} />
              </span>
              <h3>API Surface</h3>
              <strong>{overview.api.routes.length}</strong>
            </div>
            <p>{overview.api.summary}</p>
            <div className="cs-u-layer-items">
              {overview.api.routes.slice(0, 4).map((route) => (
                <button key={route.id} type="button" className="cs-u-layer-pill" onClick={() => onInspectNode(route.id)}>
                  {route.label}
                </button>
              ))}
            </div>
            <button type="button" className="cs-u-layer-jump" onClick={() => onFilterLayerJump("route")}>
              Filter API Routes →
            </button>
          </article>

          <article className="cs-u-layer-card is-backend">
            <div className="cs-u-layer-head">
              <span className="cs-u-layer-icon">
                <ExplorerIcon name="server" size={16} />
              </span>
              <h3>Backend Logic</h3>
              <strong>{overview.backend.middleware.length + overview.backend.handlers.length + overview.backend.services.length}</strong>
            </div>
            <p>{overview.backend.summary}</p>
            <div className="cs-u-layer-items">
              {[...overview.backend.services, ...overview.backend.handlers, ...overview.backend.middleware]
                .slice(0, 4)
                .map((node) => (
                  <button key={node.id} type="button" className="cs-u-layer-pill" onClick={() => onInspectNode(node.id)}>
                    {node.label}
                  </button>
                ))}
            </div>
            <button type="button" className="cs-u-layer-jump" onClick={() => onFilterLayerJump("service")}>
              Filter Services & Handlers →
            </button>
          </article>

          <article className="cs-u-layer-card is-database">
            <div className="cs-u-layer-head">
              <span className="cs-u-layer-icon">
                <ExplorerIcon name="database" size={16} />
              </span>
              <h3>Database</h3>
              <strong>{overview.database.models.length}</strong>
            </div>
            <p>{overview.database.summary}</p>
            <div className="cs-u-layer-items">
              {overview.database.models.slice(0, 4).map((modelNode) => (
                <button key={modelNode.id} type="button" className="cs-u-layer-pill" onClick={() => onInspectNode(modelNode.id)}>
                  {modelNode.modelName}
                </button>
              ))}
            </div>
            <button type="button" className="cs-u-layer-jump" onClick={() => onFilterLayerJump("prisma-model")}>
              Filter Prisma Models →
            </button>
          </article>
        </div>
      </section>

      {/* D. Main Features Explorer */}
      <section className="cs-u-section" data-testid="main-features-explorer" aria-labelledby="features-heading">
        <div className="cs-u-section-header">
          <div>
            <span className="cs-u-eyebrow">MAIN FEATURES EXPLORER</span>
            <h2 id="features-heading">Capabilities Detected From Evidence</h2>
            <p className="cs-muted cs-small">
              Capabilities are synthesized only where endpoints, UI entry points, backend services, or database schemas provide static proof.
            </p>
          </div>
        </div>

        {features.length === 0 ? (
          <div className="cs-u-empty-card">
            <p>
              No high-confidence application features could be assembled from static Next.js, Express, or Prisma symbols in this snapshot. Use{" "}
              <button type="button" className="cs-link-btn" onClick={() => onOpenInvestigate("coverage")}>
                Investigate → Coverage
              </button>{" "}
              to inspect retained files and skipped patterns.
            </p>
          </div>
        ) : (
          <div className="cs-u-features-grid">
            {features.map((feature) => (
              <article key={feature.id} className="cs-u-feature-card" data-testid={`feature-card-${feature.id}`}>
                <div className="cs-u-feature-head">
                  <h3>{feature.name}</h3>
                  <span className={`cs-u-confidence-pill is-${feature.confidence}`}>{feature.confidenceText}</span>
                </div>
                <p className="cs-u-feature-desc">
                  {aiNarrativeByFeatureId.get(feature.id) ?? feature.description}
                </p>

                <dl className="cs-u-feature-specs">
                  <div>
                    <dt>UI Entry Points</dt>
                    <dd>
                      {feature.frontendEntryPoints.length > 0
                        ? feature.frontendEntryPoints.map((n) => n.label).join(", ")
                        : "None statically linked"}
                    </dd>
                  </div>
                  <div>
                    <dt>API Endpoints</dt>
                    <dd>
                      {feature.apiEndpoints.length > 0
                        ? feature.apiEndpoints.map((n) => n.label).join(", ")
                        : "None detected"}
                    </dd>
                  </div>
                  <div>
                    <dt>Backend Logic</dt>
                    <dd>
                      {feature.backendComponents.length > 0
                        ? feature.backendComponents.map((n) => n.label).join(", ")
                        : "Inline / none separated"}
                    </dd>
                  </div>
                  <div>
                    <dt>Database Models</dt>
                    <dd>
                      {feature.databaseModels.length > 0
                        ? feature.databaseModels.map((n) => n.label).join(", ")
                        : "None connected"}
                    </dd>
                  </div>
                </dl>

                {feature.unresolvedGaps.length > 0 ? (
                  <p className="cs-u-feature-gap">Gap: {feature.unresolvedGaps[0]}</p>
                ) : null}

                <div className="cs-u-feature-footer">
                  <button type="button" className="cs-link-btn" onClick={() => onExploreArea(feature.areaId)}>
                    Trace feature user journey →
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* E. Project Getting Started Guide */}
      <section className="cs-u-section" data-testid="getting-started-guide" aria-labelledby="getting-started-heading">
        <div className="cs-u-section-header">
          <div>
            <span className="cs-u-eyebrow">GETTING STARTED GUIDE</span>
            <h2 id="getting-started-heading">Where To Begin Exploring This Codebase</h2>
            <p className="cs-muted cs-small">
              Key entry points curated for contributors, pinned to commit{" "}
              <code className="cs-inline-code">{identity.commitSha.slice(0, 7)}</code>.
            </p>
          </div>
        </div>

        <div className="cs-u-onboarding-grid">
          <div className="cs-u-entrypoints-list">
            {gettingStarted.entryPoints.map((entry) => (
              <div key={entry.id} className="cs-u-entry-row" data-testid="getting-started-entry">
                <div className="cs-u-entry-role">{entry.role}</div>
                <div className="cs-u-entry-main">
                  <code>{entry.path}</code>
                  <p>{entry.whyItMatters}</p>
                </div>
                <div className="cs-u-entry-actions">
                  {entry.nodeId ? (
                    <button type="button" className="cs-btn cs-btn-secondary cs-small" onClick={() => onInspectNode(entry.nodeId!)}>
                      Inspect
                    </button>
                  ) : null}
                  {entry.githubUrl ? (
                    <a
                      href={entry.githubUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cs-btn cs-btn-secondary cs-small"
                    >
                      <span>GitHub</span>
                      <ExplorerIcon name="external" size={12} />
                    </a>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          <aside className="cs-u-onboarding-sidebar">
            <div className="cs-u-side-block">
              <h3>Important Directories</h3>
              <ul className="cs-u-dir-list">
                {gettingStarted.keyDirectories.map((dir) => (
                  <li key={dir.path}>
                    <div>
                      <code>{dir.path}</code>
                      <span>{dir.fileCount} files</span>
                    </div>
                    <p>{dir.purpose}</p>
                  </li>
                ))}
              </ul>
            </div>

            <div className="cs-u-side-block">
              <h3>Contributor Checklist</h3>
              <ol className="cs-u-checklist">
                {gettingStarted.contributorChecklist.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              {gettingStarted.scripts.length > 0 ? (
                <div className="cs-u-scripts-row">
                  <span>Manifest scripts:</span>
                  {gettingStarted.scripts.map((script) => (
                    <code key={script}>{script}</code>
                  ))}
                </div>
              ) : null}
            </div>
          </aside>
        </div>
      </section>
    </div>
  );
}
