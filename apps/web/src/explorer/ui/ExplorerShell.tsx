"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import "@xyflow/react/dist/style.css";
import "./explorer.css";
import type { AnalysisDataSource, AssociatedGraphItem, ExplorerDataset, VisualEdgeStatus } from "../data/types";
import { loadExplorerDataset } from "../data/adapter";
import { createGitHubRepositoryDataSource, GitHubAnalysisRequestError } from "../data/loader";
import { AnalysisValidationError } from "../data/validate";
import { InvalidGitHubUrlError } from "../model/github-url";
import {
  ARCHITECTURE_LAYERS,
  filterProjectedGraph,
  LAYER_META_BY_KIND,
  projectArchitectureGraph,
  type NodeLayerKind,
} from "../model/graph-projection";
import { traceRequestFromEntry } from "../model/request-trace";
import { ExplorerIcon } from "./ExplorerIcon";
import { ArchitectureGraphCanvas } from "./ArchitectureGraphCanvas";
import { CoverageDashboard } from "./CoverageDashboard";
import { EdgeInspector } from "./EdgeInspector";
import { RepositoryStart, type SampleView } from "./RepositoryStart";
import { LayerShapeIcon } from "./LayerShapeIcon";
import { NodeInspector } from "./NodeInspector";
import { RepositoryOverview } from "./RepositoryOverview";
import { RequestTracePanel } from "./RequestTracePanel";

type MobileSplitPane = "graph" | "panel";

interface LoadErrorState {
  readonly target: string;
  readonly code: string;
  readonly message: string;
}

const ALL_EDGE_STATUSES: readonly VisualEdgeStatus[] = ["confirmed", "candidate", "ambiguous"];

function edgeStatusPillLabel(status: VisualEdgeStatus): string {
  switch (status) {
    case "confirmed":
      return "Confirmed";
    case "candidate":
      return "Candidate";
    case "ambiguous":
      return "Ambiguous";
  }
}

function formatErrorCode(error: unknown): string {
  if (error instanceof InvalidGitHubUrlError) return "INVALID_URL";
  if (error instanceof GitHubAnalysisRequestError) return error.code;
  if (error instanceof AnalysisValidationError) return error.code;
  return "ANALYSIS_ERROR";
}

export function ExplorerShell() {
  const loadSequence = useRef(0);
  const initializedFromQuery = useRef(false);

  const [repoUrlInput, setRepoUrlInput] = useState("");
  const [includeImports, setIncludeImports] = useState(false);
  const [choosingRepo, setChoosingRepo] = useState(false);

  const [dataset, setDataset] = useState<ExplorerDataset | null>(null);
  const [loadingLabel, setLoadingLabel] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<LoadErrorState | null>(null);

  const [primaryView, setPrimaryView] = useState<SampleView>("overview");
  const [mobilePane, setMobilePane] = useState<MobileSplitPane>("graph");
  const [searchQuery, setSearchQuery] = useState("");
  const [enabledLayers, setEnabledLayers] = useState<ReadonlySet<NodeLayerKind>>(
    () => new Set(ARCHITECTURE_LAYERS.map((layer) => layer.kind)),
  );
  const [enabledEdgeStatuses, setEnabledEdgeStatuses] = useState<ReadonlySet<VisualEdgeStatus>>(
    () => new Set(ALL_EDGE_STATUSES),
  );

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [traceEntryId, setTraceEntryId] = useState<string | null>(null);
  const [verticalGraph, setVerticalGraph] = useState(false);
  const resultHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 740px)");
    const update = () => setVerticalGraph(narrow.matches);
    update();
    narrow.addEventListener("change", update);
    return () => narrow.removeEventListener("change", update);
  }, []);

  const applyLoadedDataset = useCallback((loaded: ExplorerDataset, view: SampleView, imports: boolean) => {
    setDataset(loaded);
    setChoosingRepo(false);
    setPrimaryView(view);
    setErrorState(null);
    setSearchQuery("");
    setEnabledLayers(new Set(ARCHITECTURE_LAYERS.map((layer) => layer.kind)));
    setEnabledEdgeStatuses(new Set(ALL_EDGE_STATUSES));
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setMobilePane(view === "trace" ? "panel" : "graph");
    const entry = loaded.result.nodes.find((node) => node.kind === "api-call")
      ?? loaded.result.nodes.find((node) => node.kind === "route");
    setTraceEntryId(entry?.id ?? null);
    const url = new URL(window.location.href);
    if (loaded.sourceKind === "inline-payload") {
      url.searchParams.set("sample", "products");
      url.searchParams.delete("repo");
      url.searchParams.delete("imports");
    } else {
      setRepoUrlInput(loaded.sourceLabel);
      url.searchParams.set("repo", loaded.sourceLabel);
      url.searchParams.delete("sample");
      if (imports) url.searchParams.set("imports", "1");
      else url.searchParams.delete("imports");
    }
    window.history.replaceState(window.history.state, "", url);
  }, []);

  const handleLoadError = useCallback((target: string, error: unknown) => {
    const code = formatErrorCode(error);
    const message = error instanceof Error ? error.message : "Could not analyze the GitHub repository.";
    setErrorState({ target, code, message });
  }, []);

  const loadSource = useCallback(
    async (source: AnalysisDataSource, view: SampleView, imports = false) => {
      const sequence = ++loadSequence.current;
      setLoadingLabel(source.label);
      setErrorState(null);
      try {
        const loaded = await loadExplorerDataset(source);
        if (sequence === loadSequence.current) {
          applyLoadedDataset(loaded, view, imports);
        }
      } catch (error) {
        if (sequence === loadSequence.current) {
          handleLoadError(source.label, error);
        }
      } finally {
        if (sequence === loadSequence.current) {
          setLoadingLabel(null);
        }
      }
    },
    [applyLoadedDataset, handleLoadError],
  );

  const analyzeGitHubRepo = useCallback(
    (rawUrl: string, importsFlag: boolean) => {
      try {
        const source = createGitHubRepositoryDataSource(rawUrl, { includeImports: importsFlag });
        void loadSource(source, "overview", importsFlag);
      } catch (error) {
        loadSequence.current += 1;
        setLoadingLabel(null);
        handleLoadError(rawUrl.trim() || "(empty URL)", error);
      }
    },
    [loadSource, handleLoadError],
  );

  const loadBundledDemoSnapshot = useCallback((view: SampleView) => {
    const demoSource: AnalysisDataSource = {
      kind: "inline-payload",
      label: "codescope-fixtures/products (bundled snapshot)",
      async load() {
        const response = await fetch("/samples/next-express-prisma.json");
        if (!response.ok) {
          throw new Error(`Could not load bundled demo snapshot (HTTP ${response.status}).`);
        }
        return response.json();
      },
    };
    void loadSource(demoSource, view);
  }, [loadSource]);

  useEffect(() => {
    if (initializedFromQuery.current || typeof window === "undefined") return;
    initializedFromQuery.current = true;
    const params = new URLSearchParams(window.location.search);
    const repoParam = params.get("repo");
    const importsParam = params.get("imports") === "1";
    if (importsParam) setIncludeImports(true);
    if (repoParam && repoParam.trim()) {
      setRepoUrlInput(repoParam.trim());
      analyzeGitHubRepo(repoParam.trim(), importsParam);
    } else if (params.get("sample") === "products") {
      loadBundledDemoSnapshot("overview");
    }
  }, [analyzeGitHubRepo, loadBundledDemoSnapshot]);

  const handleAnalyzeSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    analyzeGitHubRepo(repoUrlInput, includeImports);
  };

  // Search and selection keep the positions of the loaded graph.
  const projectedGraph = useMemo(() => {
    return dataset ? projectArchitectureGraph(dataset, verticalGraph) : null;
  }, [dataset, verticalGraph]);

  // Filter visibility without re-running layout.
  const filteredGraph = useMemo(() => {
    if (!projectedGraph) return null;
    return filterProjectedGraph(projectedGraph, {
      enabledLayers,
      searchQuery,
      enabledEdgeStatuses,
    });
  }, [projectedGraph, enabledLayers, searchQuery, enabledEdgeStatuses]);

  const entryNodes = useMemo(() => {
    return dataset ? dataset.result.nodes.filter((node) => node.kind === "api-call" || node.kind === "route") : [];
  }, [dataset]);

  const activeTrace = useMemo(() => {
    if (!dataset || !traceEntryId || !filteredGraph || primaryView !== "trace") return null;
    return traceRequestFromEntry(dataset, traceEntryId, {
      visibleNodeIds: filteredGraph.visibleNodeIds,
      visibleEdgeIds: filteredGraph.visibleEdgeIds,
    });
  }, [dataset, traceEntryId, filteredGraph, primaryView]);

  const layerCounts = useMemo(() => {
    const counts = new Map<NodeLayerKind, number>();
    if (!dataset) return counts;
    for (const node of dataset.result.nodes) {
      counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1);
    }
    return counts;
  }, [dataset]);

  const selectedNode = useMemo(() => {
    return dataset && selectedNodeId ? dataset.indexes.nodesById.get(selectedNodeId) ?? null : null;
  }, [dataset, selectedNodeId]);

  const selectedEdge = useMemo(() => {
    return dataset && selectedEdgeId ? dataset.indexes.edgesById.get(selectedEdgeId) ?? null : null;
  }, [dataset, selectedEdgeId]);

  const toggleLayer = useCallback((kind: NodeLayerKind) => {
    setEnabledLayers((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  }, []);

  const toggleEdgeStatus = useCallback((status: VisualEdgeStatus) => {
    setEnabledEdgeStatuses((prev) => {
      const next = new Set(prev);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });
  }, []);

  const resetFilters = useCallback(() => {
    setSearchQuery("");
    setEnabledLayers(new Set(ARCHITECTURE_LAYERS.map((layer) => layer.kind)));
    setEnabledEdgeStatuses(new Set(ALL_EDGE_STATUSES));
  }, []);

  const switchView = (view: SampleView) => {
    setPrimaryView(view);
    setMobilePane(view === "trace" ? "panel" : "graph");
  };

  const selectNode = useCallback((nodeId: string) => {
    setPrimaryView("architecture");
    setSelectedNodeId(nodeId);
    setSelectedEdgeId(null);
    setMobilePane("panel");
  }, []);

  const selectEdge = useCallback((edgeId: string) => {
    setPrimaryView("architecture");
    setSelectedEdgeId(edgeId);
    setSelectedNodeId(null);
    setMobilePane("panel");
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
  }, []);

  const startTrace = useCallback((entryNodeId: string) => {
    setTraceEntryId(entryNodeId);
    setSelectedNodeId(entryNodeId);
    setSelectedEdgeId(null);
    setPrimaryView("trace");
    setMobilePane("panel");
  }, []);

  const navigateFromCoverage = useCallback(
    (item: AssociatedGraphItem) => {
      if (item.kind === "node") {
        selectNode(item.id);
      } else {
        selectEdge(item.id);
      }
    },
    [selectNode, selectEdge],
  );

  const activeFiltersApplied =
    searchQuery.trim().length > 0 ||
    enabledLayers.size !== ARCHITECTURE_LAYERS.length ||
    enabledEdgeStatuses.size !== ALL_EDGE_STATUSES.length;

  const showStart = !dataset || choosingRepo;
  useEffect(() => {
    if (!showStart) {
      window.scrollTo(0, 0);
      resultHeading.current?.focus({ preventScroll: true });
    }
  }, [showStart]);
  const returnToSnapshot = () => {
    loadSequence.current += 1;
    setLoadingLabel(null);
    setErrorState(null);
    setChoosingRepo(false);
  };

  return (
    <div className="cs-shell">
      <header className="cs-masthead">
        <div className="cs-header-inner">
          <div className="cs-brand-group">
            <a href="/" className="cs-brand" aria-label="CodeScope home">
              <span className="cs-brand-icon"><ExplorerIcon name="layers" size={27} /></span>CodeScope
            </a>
            <span className="cs-header-divider" aria-hidden="true" />
            <span className="cs-workspace-label">Workspace</span>
          </div>
          <a href="https://github.com/dhanushka-sys/CodeScope" target="_blank" rel="noreferrer" className="cs-github">
            <ExplorerIcon name="github" size={16} /> GitHub <ExplorerIcon name="external" size={13} />
          </a>
        </div>
      </header>

      <div className="cs-body">
        {showStart ? (
          <RepositoryStart repoUrl={repoUrlInput} includeImports={includeImports}
            onUrlChange={setRepoUrlInput} onToggleImports={() => setIncludeImports((prev) => !prev)}
            onSubmit={handleAnalyzeSubmit} onSample={loadBundledDemoSnapshot}
            invalid={errorState?.code === "INVALID_URL" && repoUrlInput.trim() === errorState.target}
            feedback={<>
              {loadingLabel && <p className="cs-load-status" role="status" data-testid="explorer-loading-state">
                <span className="cs-scanner" aria-hidden="true" />Loading analysis for {loadingLabel}…
              </p>}
              {errorState && <div className="cs-error" id="analysis-error" role="alert" data-testid="explorer-error-state">
                <strong>{errorState.target}</strong><p data-testid="error-message">{errorState.message}</p>
              </div>}
              {dataset && <button className="cs-sample-link cs-return" type="button" onClick={returnToSnapshot}>
                {errorState ? "Restore Previous Repository" : "Return to current analysis"} <ExplorerIcon name="arrow" size={14} />
              </button>}
            </>}
          />
        ) : (
          <main className="cs-results">
            <div className="cs-result-heading">
              <div>
                <p className="cs-eyebrow"><span className="cs-signal-bars" aria-hidden="true" />
                  {dataset.sourceKind === "inline-payload" ? "Sample snapshot" : "Repository snapshot"}</p>
                <h1 ref={resultHeading} tabIndex={-1} data-testid="repo-name">{dataset.repository.owner}/{dataset.repository.name}</h1>
                <div className="cs-revision"><ExplorerIcon name="branch" size={14} />
                  <code title={dataset.repository.commitSha} data-testid="repo-commit-sha">{dataset.repository.commitSha}</code>
                </div>
              </div>
              <button className="cs-btn cs-btn-secondary" type="button" onClick={() => setChoosingRepo(true)}>
                Change repository <ExplorerIcon name="arrow" size={15} />
              </button>
            </div>
            <nav className="cs-view-nav" aria-label="Analysis views">
              {(["overview", "architecture", "trace", "coverage"] as const).map((id) =>
                <button key={id} type="button" aria-current={primaryView === id ? "page" : undefined}
                  className={primaryView === id ? "is-active" : ""} onClick={() => switchView(id)} data-testid={`nav-tab-${id}`}>
                  {id === "trace" ? "Request trace" : id.charAt(0).toUpperCase() + id.slice(1)}
                </button>
              )}
            </nav>
            {primaryView === "overview" ? (
              <RepositoryOverview dataset={dataset} onOpenGraph={() => switchView("architecture")} onInspect={selectEdge} />
            ) : primaryView === "coverage" ? (
              <section className="cs-coverage-stage">
                <CoverageDashboard dataset={dataset} onNavigateGraphItem={navigateFromCoverage} />
              </section>
            ) : filteredGraph && (
              <div className="cs-workspace-stage">
                {/* Search & Layer Filter Bar */}
                <section className="cs-filter-toolbar" aria-label="Graph search and layer filters">
                  <div className="cs-search-group">
                    <label htmlFor="architecture-search" className="cs-visually-hidden">
                      Search architecture elements
                    </label>
                    <input
                      id="architecture-search"
                      type="search"
                      className="cs-search-input"
                      placeholder="Search components, routes, handlers, services, models, paths…"
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                      data-testid="search-input"
                    />
                    <div className="cs-filter-summary" data-testid="filter-count-summary">
                      Showing {filteredGraph.visibleNodes.length} of {filteredGraph.totalNodeCount} nodes ·{" "}
                      {filteredGraph.visibleEdges.length} of {filteredGraph.totalEdgeCount} edges
                      {filteredGraph.hiddenNodeCount > 0 || filteredGraph.hiddenEdgeCount > 0 ? (
                        <span className="cs-hidden-pill" data-testid="hidden-counts-badge">
                          Hidden by filters: {filteredGraph.hiddenNodeCount} nodes, {filteredGraph.hiddenEdgeCount} edges
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="cs-filter-chips-row">
                    <div className="cs-chip-group" role="group" aria-label="Filter by architecture layer">
                      {ARCHITECTURE_LAYERS.filter(
                        (meta) => meta.kind !== "file" || (layerCounts.get("file") ?? 0) > 0,
                      ).map((meta) => {
                        const active = enabledLayers.has(meta.kind);
                        const count = layerCounts.get(meta.kind) ?? 0;
                        return (
                          <button
                            key={meta.kind}
                            type="button"
                            aria-pressed={active}
                            className={`cs-filter-chip ${active ? "is-active" : ""}`}
                            onClick={() => toggleLayer(meta.kind)}
                            data-testid={`layer-filter-${meta.kind}`}
                          >
                            <LayerShapeIcon kind={meta.kind} />
                            <span>{meta.label}</span>
                            <span className="cs-chip-count">{count}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="cs-chip-group" role="group" aria-label="Filter by edge status">
                      {ALL_EDGE_STATUSES.map((status) => {
                        const active = enabledEdgeStatuses.has(status);
                        return (
                          <button
                            key={status}
                            type="button"
                            aria-pressed={active}
                            className={`cs-filter-chip ${active ? "is-active" : ""}`}
                            onClick={() => toggleEdgeStatus(status)}
                            data-testid={`edge-filter-${status}`}
                          >
                            <span>{edgeStatusPillLabel(status)}</span>
                          </button>
                        );
                      })}

                      {activeFiltersApplied ? (
                        <button
                          type="button"
                          className="cs-btn cs-btn-secondary cs-small"
                          onClick={resetFilters}
                          data-testid="reset-filters-button"
                        >
                          Reset Filters
                        </button>
                      ) : null}
                    </div>
                  </div>
                </section>

                {/* Mobile View Toggle */}
                <nav className="cs-mobile-tabs" aria-label="Mobile Explorer views">
                  <button
                    type="button"
                    className={`cs-tab-btn ${mobilePane === "graph" ? "is-active" : ""}`}
                    aria-pressed={mobilePane === "graph"}
                    onClick={() => setMobilePane("graph")}
                    data-testid="mobile-tab-graph"
                  >
                    Graph Canvas
                  </button>
                  <button
                    type="button"
                    className={`cs-tab-btn ${mobilePane === "panel" ? "is-active" : ""}`}
                    aria-pressed={mobilePane === "panel"}
                    onClick={() => setMobilePane("panel")}
                    data-testid="mobile-tab-panel"
                  >
                    {primaryView === "trace" ? "Request Trace" : "Inspector"}
                  </button>
                </nav>

                <div className="cs-workspace">
                  <section
                    className={`cs-canvas-pane ${mobilePane === "graph" ? "is-mobile-visible" : ""}`}
                    aria-label="Architecture Graph"
                  >
                    <ArchitectureGraphCanvas
                      key={verticalGraph ? "vertical" : "horizontal"}
                      vertical={verticalGraph}
                      filtered={filteredGraph}
                      selectedNodeId={selectedNodeId}
                      selectedEdgeId={selectedEdgeId}
                      activeTrace={activeTrace}
                      onSelectNode={selectNode}
                      onSelectEdge={selectEdge}
                      onSelectUnresolved={selectNode}
                      onClearSelection={clearSelection}
                    />
                  </section>

                  <aside
                    className={`cs-side-pane ${mobilePane === "panel" ? "is-mobile-visible" : ""}`}
                    aria-label="Inspector and Request Trace"
                  >
                    <div className="cs-side-content">
                      {primaryView === "trace" ? (
                        <RequestTracePanel
                          dataset={dataset}
                          entryNodes={entryNodes}
                          selectedEntryId={traceEntryId}
                          trace={activeTrace}
                          onSelectEntry={setTraceEntryId}
                          onSelectNode={selectNode}
                          onSelectEdge={selectEdge}
                          onResetFilters={resetFilters}
                        />
                      ) : selectedNode ? (
                        <NodeInspector
                          dataset={dataset}
                          node={selectedNode}
                          onSelectNode={selectNode}
                          onSelectEdge={selectEdge}
                          onStartTrace={startTrace}
                        />
                      ) : selectedEdge ? (
                        <EdgeInspector
                          dataset={dataset}
                          edge={selectedEdge}
                          onSelectNode={selectNode}
                        />
                      ) : (
                        <div className="cs-inspector-empty" data-testid="inspector-empty">
                          <h2>Select a node or edge</h2>
                          <p className="cs-muted cs-small">
                            Select a graph item to see its source lines and supporting evidence.
                          </p>
                          <div className="cs-quick-jump">
                            <h3>Quick Jump ({filteredGraph.visibleNodes.length} visible)</h3>
                            <ul className="cs-quick-jump-list">
                              {filteredGraph.visibleNodes.slice(0, 14).map((item) => (
                                <li key={item.id}>
                                  <button
                                    type="button"
                                    className="cs-quick-jump-btn"
                                    onClick={() => selectNode(item.id)}
                                  >
                                    <span className="cs-badge cs-badge-neutral">
                                      {LAYER_META_BY_KIND[item.kind].label}
                                    </span>
                                    <span>{item.node.label}</span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      )}
                    </div>
                  </aside>
                </div>
              </div>
            )}
          </main>
        )}
      </div>
    </div>
  );
}

