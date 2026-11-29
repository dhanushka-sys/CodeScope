"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { useRouter } from "next/navigation";

import "@xyflow/react/dist/style.css";
import "./explorer.css";
import type { AnalysisDataSource, AssociatedGraphItem, ExplorerDataset, VisualEdgeStatus } from "../data/types";
import type { XYPosition } from "@xyflow/react";
import type { GitHubAccessibleRepository } from "@codescope/analysis-engine";
import { loadExplorerDataset } from "../data/adapter";
import { createGitHubRepositoryDataSource, GitHubAnalysisRequestError } from "../data/loader";
import { AnalysisValidationError } from "../data/validate";
import { InvalidGitHubUrlError } from "../model/github-url";
import {
  ARCHITECTURE_LAYERS,
  filterProjectedGraph,
  projectArchitectureGraph,
  type NodeLayerKind,
} from "../model/graph-projection";
import { buildProjectUnderstanding } from "../model/project-understanding";
import { buildUserJourneys, type UserJourney } from "../model/user-journeys";
import { traceRequestFromEntry } from "../model/request-trace";

import { ArchitectureOverview } from "./ArchitectureOverview";
import { CoverageDashboard } from "./CoverageDashboard";
import { DatabaseExplorer } from "./DatabaseExplorer";
import { EdgeInspector } from "./EdgeInspector";
import { ExploreJourneysWorkspace, type JourneySelection } from "./ExploreJourneysWorkspace";
import { ExplorerIcon } from "./ExplorerIcon";
import { GitHubConnectDialog } from "./GitHubConnectDialog";
import { GitHubAccountControl } from "./GitHubAccountControl";
import { notifyGitHubSessionChanged, useGitHubSession } from "./useGitHubSession";
import { LayerShapeIcon } from "./LayerShapeIcon";
import { NodeInspector } from "./NodeInspector";
import { RepositoryDialog } from "./RepositoryDialog";
import { SimpleOverview, SnapshotMetrics } from "./RepositoryOverview";
import { RepositoryStart, type SampleView } from "./RepositoryStart";
import { RequestTracePanel } from "./RequestTracePanel";
import { ThemeSwitcher, type ThemeMode } from "./ThemeSwitcher";
import { UnderstandWorkspace } from "./UnderstandWorkspace";
import logo from "../../../../../resources/logo.png";

const ArchitectureGraphCanvas = dynamic(
  () => import("./ArchitectureGraphCanvas").then((module) => module.ArchitectureGraphCanvas),
  { loading: () => <p role="status">Loading map…</p> },
);

const EXPERIENCES = [
  { id: "understand", label: "Understand", subtitle: "Overview, map & guide" },
  { id: "explore", label: "Explore", subtitle: "User journeys" },
  { id: "investigate", label: "Investigate", subtitle: "AST graph & diagnostics" },
] as const;

const INVESTIGATE_VIEWS = [
  { id: "architecture", label: "Architecture map", simple: true },
  { id: "database", label: "Database schema", simple: true },
  { id: "overview", label: "Layer summary", simple: true },
  { id: "trace", label: "Request trace", simple: false },
  { id: "coverage", label: "Coverage", simple: false },
] as const;

type TopExperience = (typeof EXPERIENCES)[number]["id"];
type WorkspaceView = TopExperience | (typeof INVESTIGATE_VIEWS)[number]["id"];
type InvestigateView = (typeof INVESTIGATE_VIEWS)[number]["id"];
type DetailMode = "simple" | "detailed";

type MobileSplitPane = "graph" | "panel";

const THEME_PREFERENCE_KEY = "codescope.theme";

function initialThemePreference(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(THEME_PREFERENCE_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch (error) {
    console.warn("CodeScope could not read the saved color theme; using the system preference.", error);
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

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

function isGitHubAccessibleRepository(value: unknown): value is GitHubAccessibleRepository {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const repository = value as Record<string, unknown>;
  return typeof repository.id === "number" &&
    Number.isSafeInteger(repository.id) &&
    repository.id > 0 &&
    typeof repository.owner === "string" &&
    typeof repository.name === "string" &&
    typeof repository.fullName === "string" &&
    typeof repository.url === "string" &&
    typeof repository.private === "boolean" &&
    (typeof repository.defaultBranch === "string" || repository.defaultBranch === null);
}

export function ExplorerShell() {
  const router = useRouter();
  const loadSequence = useRef(0);
  const initializedFromQuery = useRef(false);

  const [repoUrlInput, setRepoUrlInput] = useState("");
  const [includeImports, setIncludeImports] = useState(false);
  const [choosingRepo, setChoosingRepo] = useState(false);
  const [githubDialogOpen, setGithubDialogOpen] = useState(false);
  const { session, refresh } = useGitHubSession();
  const [githubRepositories, setGithubRepositories] = useState<readonly GitHubAccessibleRepository[]>([]);
  const [githubRepositoriesTruncated, setGithubRepositoriesTruncated] = useState(false);
  const [githubLoadingRepositories, setGithubLoadingRepositories] = useState(false);
  const [githubDisconnecting, setGithubDisconnecting] = useState(false);
  const [githubError, setGithubError] = useState<string | null>(null);

  const [dataset, setDataset] = useState<ExplorerDataset | null>(null);
  const [loadingLabel, setLoadingLabel] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<LoadErrorState | null>(null);

  const [primaryView, setPrimaryView] = useState<WorkspaceView>("understand");
  const [detailMode, setDetailMode] = useState<DetailMode>("simple");
  const [themeMode, setThemeMode] = useState<ThemeMode>("light");
  const [journeySelection, setJourneySelection] = useState<JourneySelection>({ areaId: "all", query: "", journeyId: null });
  const [highlightedJourney, setHighlightedJourney] = useState<{
    visitedNodeIds: ReadonlySet<string>; visitedEdgeIds: ReadonlySet<string>;
  } | null>(null);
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
  const [layoutPref, setLayoutPref] = useState<"compact" | "horizontal">("compact");
  const searchInput = useRef<HTMLInputElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    setThemeMode(initialThemePreference());
  }, []);

  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 740px)");
    const update = () => setVerticalGraph(narrow.matches);
    update();
    narrow.addEventListener("change", update);
    return () => narrow.removeEventListener("change", update);
  }, []);

  const applyLoadedDataset = useCallback((loaded: ExplorerDataset, view: WorkspaceView, imports: boolean) => {
    setDataset(loaded);
    setChoosingRepo(false);
    setPrimaryView(view);
    setErrorState(null);
    setSearchQuery("");
    setEnabledLayers(new Set(ARCHITECTURE_LAYERS.map((layer) => layer.kind)));
    setEnabledEdgeStatuses(new Set(ALL_EDGE_STATUSES));
    setSelectedNodeId(loaded.result.nodes.find((node) => node.kind === "route")?.id ?? loaded.result.nodes[0]?.id ?? null);
    setSelectedEdgeId(null);
    setJourneySelection({ areaId: "all", query: "", journeyId: null });
    setHighlightedJourney(null);
    setMobilePane(view === "trace" ? "panel" : "graph");
    const entry =
      loaded.result.nodes.find((node) => node.kind === "api-call") ??
      loaded.result.nodes.find((node) => node.kind === "route");
    setTraceEntryId(entry?.id ?? null);
    setFiltersOpen(false);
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

  const handleLoadError = useCallback(
    (target: string, error: unknown) => {
      const code = formatErrorCode(error);
      const message = error instanceof Error ? error.message : "Could not analyze the GitHub repository.";
      if (dataset) {
        setChoosingRepo(true);
      }
      setErrorState({ target, code, message });
    },
    [dataset],
  );

  const loadSource = useCallback(
    async (source: AnalysisDataSource, view: WorkspaceView, imports = false) => {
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
        const source = createGitHubRepositoryDataSource(rawUrl, {
          includeImports: importsFlag,
        });
        void loadSource(source, "understand", importsFlag);
      } catch (error) {
        loadSequence.current += 1;
        setLoadingLabel(null);
        handleLoadError(rawUrl.trim() || "(empty URL)", error);
      }
    },
    [loadSource, handleLoadError],
  );

  const githubAccess = session.status === "connected" ? session.access : null;
  const githubLogin = session.status === "connected" ? session.profile?.login : null;
  useEffect(() => {
    if (!githubDialogOpen || session.status !== "connected") return;
    const controller = new AbortController();
    async function loadGitHubRepositories() {
      setGithubLoadingRepositories(true);
      setGithubError(null);
      try {
        const response = await fetch("/api/github/repositories", {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        let payload: unknown;
        try {
          payload = await response.json();
        } catch (error) {
          throw new Error(`GitHub returned an unreadable response (HTTP ${response.status}).`, { cause: error });
        }
        if (controller.signal.aborted) return;
        if (!response.ok) {
          const record = payload !== null && typeof payload === "object" && !Array.isArray(payload)
            ? payload as Record<string, unknown>
            : undefined;
          if (response.status === 401) {
            void refresh();
          }
          throw new Error(typeof record?.error === "string" ? record.error : `GitHub connection failed (HTTP ${response.status}).`);
        }
        if (
          payload === null ||
          typeof payload !== "object" ||
          !Array.isArray((payload as Record<string, unknown>).repositories) ||
          typeof (payload as Record<string, unknown>).truncated !== "boolean"
        ) {
          throw new Error("GitHub returned an invalid repository list.");
        }

        const repositories = (payload as { repositories: unknown[] }).repositories;
        if (!repositories.every(isGitHubAccessibleRepository)) {
          throw new Error("GitHub returned an invalid repository record.");
        }

        setGithubRepositories(repositories);
        setGithubRepositoriesTruncated((payload as { truncated: boolean }).truncated);
      } catch (error) {
        if (!controller.signal.aborted) setGithubError(error instanceof Error ? error.message : "Could not connect to GitHub.");
      } finally {
        if (!controller.signal.aborted) setGithubLoadingRepositories(false);
      }
    }
    void loadGitHubRepositories();
    return () => controller.abort();
  }, [githubDialogOpen, githubLogin, githubAccess, session.status, refresh]);

  const disconnectGitHub = useCallback(async () => {
    setGithubDisconnecting(true);
    setGithubError(null);
    try {
      const response = await fetch("/api/github/session", {
        method: "DELETE",
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`Could not disconnect GitHub (HTTP ${response.status}).`);
      setGithubDialogOpen(false);
      notifyGitHubSessionChanged();
      void refresh();
      setGithubRepositories([]);
      setGithubRepositoriesTruncated(false);
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : "Could not disconnect GitHub.");
    } finally {
      setGithubDisconnecting(false);
    }
  }, [refresh]);

  const selectGitHubRepository = useCallback((url: string) => {
    setGithubDialogOpen(false);
    setRepoUrlInput(url);
    analyzeGitHubRepo(url, includeImports);
  }, [analyzeGitHubRepo, includeImports]);

  const loadBundledDemoSnapshot = useCallback(
    (view: SampleView) => {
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
    },
    [loadSource],
  );

  const openGitHubDialog = useCallback(() => {
    setChoosingRepo(false);
    setGithubRepositories([]);
    setGithubRepositoriesTruncated(false);
    setGithubLoadingRepositories(true);
    setGithubError(null);
    setGithubDialogOpen(true);
  }, []);

  useEffect(() => {
    if (session.status === "checking") return;
    if (session.status !== "connected") setGithubDialogOpen(false);
    const url = new URL(window.location.href);
    const previousReturn = url.searchParams.get("github");
    if (previousReturn && (previousReturn !== "connected" || session.status !== "connected")) {
      // Support bookmarks and callbacks from the previous connection flow.
      window.location.replace(`/connect/github?github=${encodeURIComponent(previousReturn)}`);
      return;
    }
    if (previousReturn === "connected" || url.searchParams.get("repositories") === "1") {
      url.searchParams.delete("github");
      url.searchParams.delete("repositories");
      window.history.replaceState(window.history.state, "", url);
      if (session.status === "connected") openGitHubDialog();
    }
  }, [session.status, openGitHubDialog]);

  useEffect(() => {
    if (initializedFromQuery.current || typeof window === "undefined") return;
    initializedFromQuery.current = true;
    const params = new URLSearchParams(window.location.search);
    const repoParam = params.get("repo");
    const sampleParam = params.get("sample");
    const importsParam = params.get("imports") === "1";
    if (importsParam) setIncludeImports(true);
    if (repoParam && repoParam.trim()) {
      setRepoUrlInput(repoParam.trim());
      analyzeGitHubRepo(repoParam.trim(), importsParam);
    } else if (sampleParam === "products") {
      loadBundledDemoSnapshot("understand");
    }
  }, [analyzeGitHubRepo, loadBundledDemoSnapshot]);

  const graphView = primaryView === "architecture" || primaryView === "trace";
  const needsUnderstanding = primaryView === "understand" || primaryView === "explore";
  const needsJourneys = primaryView === "explore";
  const understandingModel = useMemo(() => {
    return dataset && needsUnderstanding ? buildProjectUnderstanding(dataset) : null;
  }, [dataset, needsUnderstanding]);

  const journeyCatalog = useMemo(() => {
    return dataset && needsJourneys && understandingModel ? buildUserJourneys(dataset, understandingModel) : null;
  }, [dataset, needsJourneys, understandingModel]);

  const handleAnalyzeSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (window.location.pathname === "/") {
      try {
        const repository = createGitHubRepositoryDataSource(repoUrlInput, {
          includeImports,
        });
        const params = new URLSearchParams({ repo: repository.label });
        if (includeImports) params.set("imports", "1");
        router.push(`/explore?${params.toString()}`);
        return;
      } catch (error) {
        if (!(error instanceof InvalidGitHubUrlError)) throw error;
      }
    }
    analyzeGitHubRepo(repoUrlInput, includeImports);
  };

  const graphLayout = verticalGraph ? "vertical" : layoutPref;
  const savedCardPositions = useMemo(() => {
    return { compact: new Map<string, XYPosition>(), horizontal: new Map<string, XYPosition>(), vertical: new Map<string, XYPosition>() };
  }, [dataset]);

  const projectedGraph = useMemo(() => {
    return dataset && graphView ? projectArchitectureGraph(dataset, graphLayout) : null;
  }, [dataset, graphView, graphLayout]);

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

  const switchView = (view: WorkspaceView) => {
    setPrimaryView(view === "investigate" ? "architecture" : view);
    setFiltersOpen(false);
    setMobilePane(view === "trace" || view === "database" ? "panel" : "graph");
  };

  const activeExperience: TopExperience =
    primaryView === "understand" ? "understand" : primaryView === "explore" ? "explore" : "investigate";

  const activeInvestigateView: InvestigateView =
    primaryView === "understand" || primaryView === "explore" || primaryView === "investigate"
      ? "architecture"
      : primaryView;

  const selectNode = useCallback((nodeId: string) => {
    setPrimaryView("architecture");
    setSelectedNodeId(nodeId);
    setSelectedEdgeId(null);
    setMobilePane("panel");
  }, []);

  const inspectJourney = useCallback((journey: UserJourney) => {
    setHighlightedJourney({
      visitedNodeIds: new Set(journey.steps.flatMap(({ nodeId }) => nodeId ? [nodeId] : [])),
      visitedEdgeIds: new Set(journey.steps.flatMap(({ edgeId }) => edgeId ? [edgeId] : [])),
    });
    selectNode(journey.entryNodeId);
  }, [selectNode]);

  const selectEdge = useCallback((edgeId: string) => {
    setPrimaryView("architecture");
    setSelectedEdgeId(edgeId);
    setSelectedNodeId(null);
    setMobilePane("panel");
  }, []);

  const clearSelection = useCallback(() => {
    setHighlightedJourney(null);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
  }, []);

  const startTrace = useCallback((entryNodeId: string) => {
    setHighlightedJourney(null);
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

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || choosingRepo) return;
      if (event.key === "Escape") setFiltersOpen(false);
      if (
        event.key !== "/" ||
        !graphView ||
        !searchInput.current ||
        (event.target instanceof HTMLElement &&
          (event.target.isContentEditable || event.target.closest("input, textarea, select")))
      ) {
        return;
      }
      event.preventDefault();
      searchInput.current.focus();
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [choosingRepo, graphView]);

  const closeRepositoryDialog = useCallback(() => {
    loadSequence.current += 1;
    setLoadingLabel(null);
    setErrorState(null);
    setChoosingRepo(false);
  }, []);

  const feedbackNode = (
    <>
      {loadingLabel ? (
        <div className="cs-load-status" role="status" data-testid="explorer-loading-state">
          <span className="cs-load-spinner" aria-hidden="true" />
          <div className="cs-load-copy">
            <strong>Analyzing {loadingLabel}…</strong>
            <span>Fetching archive & tracing static AST relationships</span>
          </div>
        </div>
      ) : null}
      {errorState ? (
        <div className="cs-error" id="analysis-error" role="alert" data-testid="explorer-error-state">
          <div className="cs-error-head">
            <strong>{errorState.target}</strong>
            <span className="cs-error-code">{errorState.code}</span>
          </div>
          <p data-testid="error-message">{errorState.message}</p>
          {dataset ? (
            <button type="button" className="cs-btn cs-btn-secondary cs-small" onClick={closeRepositoryDialog}>
              Restore Previous Repository
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );

  const githubAccountControl = <GitHubAccountControl session={session} onBrowse={openGitHubDialog} />;
  const changeTheme = useCallback((mode: ThemeMode) => {
    setThemeMode(mode);
    try {
      window.localStorage.setItem(THEME_PREFERENCE_KEY, mode);
    } catch (error) {
      console.warn("CodeScope could not save the color theme preference.", error);
    }
  }, []);
  const githubPicker = githubDialogOpen && session.status === "connected" ? (
    <GitHubConnectDialog
      profile={session.profile}
      accountAccess={session.access === "account"}
      loading={githubLoadingRepositories}
      disconnecting={githubDisconnecting}
      error={githubError}
      repositories={githubRepositories}
      truncated={githubRepositoriesTruncated}
      onDisconnect={disconnectGitHub}
      onSelectRepository={selectGitHubRepository}
      onClose={() => setGithubDialogOpen(false)}
    />
  ) : null;

  if (!dataset) {
    return (
      <div className="cs-start-shell" data-theme={themeMode}>
        <RepositoryStart
          onBrowsePrivate={session.status === "connected" ? openGitHubDialog : undefined}
          repoUrl={repoUrlInput}
          includeImports={includeImports}
          isLoading={loadingLabel !== null}
          githubAccountControl={githubAccountControl}
          themeMode={themeMode}
          onThemeChange={changeTheme}
          onUrlChange={setRepoUrlInput}
          onToggleImports={() => setIncludeImports((previous) => !previous)}
          onSubmit={handleAnalyzeSubmit}
          onSample={loadBundledDemoSnapshot}
          invalid={errorState?.code === "INVALID_URL"}
          feedback={feedbackNode}
        />
        {githubPicker}
      </div>
    );
  }

  return (
    <div
      className={`cs-workbench-shell ${graphView ? "is-graph-mode" : ""}`}
      data-theme={themeMode}
    >
      {/* Unified Top SaaS Workspace Header */}
      <header className="cs-topbar">
        <div className="cs-topbar-left">
          <a href="/" className="cs-brand" aria-label="CodeScope home">
            <span className="cs-brand-mark">
              <Image src={logo} alt="" width={30} height={30} className="cs-brand-image" priority />
            </span>
            <span className="cs-brand-wordmark">CodeScope</span>
          </a>

          <nav className="cs-view-nav" aria-label="Workspace experiences">
            {EXPERIENCES.map((exp) => (
              <button
                type="button"
                key={exp.id}
                aria-current={activeExperience === exp.id ? "page" : undefined}
                onClick={() => switchView(exp.id)}
                data-testid={`nav-tab-${exp.id}`}
                title={exp.subtitle}
              >
                <ExplorerIcon name={exp.id} size={15} />
                <span>{exp.label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="cs-topbar-right">
          <div className="cs-repo-pill" title={`${dataset.repository.owner}/${dataset.repository.name} @ ${dataset.repository.commitSha}`}>
            <ExplorerIcon name="github" size={14} />
            <span className="cs-repo-slug" data-testid="repo-name">
              {dataset.repository.owner}/{dataset.repository.name}
            </span>
            {dataset.repository.defaultBranch ? (
              <span className="cs-repo-branch">
                <ExplorerIcon name="branch" size={12} />
                {dataset.repository.defaultBranch}
              </span>
            ) : null}
            <code className="cs-repo-sha" title={dataset.repository.commitSha} data-testid="repo-commit-sha">
              {dataset.repository.commitSha}
            </code>
            {dataset.sourceKind === "inline-payload" ? (
              <span className="cs-sample-tag">Sample</span>
            ) : null}
          </div>

          <ThemeSwitcher mode={themeMode} onChange={changeTheme} />

          <button
            className="cs-btn cs-btn-primary cs-small"
            type="button"
            onClick={() => {
              setErrorState(null);
              setChoosingRepo(true);
            }}
            data-testid="open-repository"
          >
            <ExplorerIcon name="plus" size={14} />
            <span>Change repository</span>
          </button>
          {githubAccountControl}
        </div>
      </header>

      {activeExperience === "investigate" ? (
        <div className="cs-investigate-subbar">
          <nav className="cs-investigate-tabs" aria-label="Investigation tools">
            {INVESTIGATE_VIEWS.filter((view) => detailMode === "detailed" || view.simple).map((view) => (
              <button
                type="button"
                key={view.id}
                className={`cs-investigate-tab ${activeInvestigateView === view.id ? "is-active" : ""}`}
                aria-current={activeInvestigateView === view.id ? "page" : undefined}
                onClick={() => switchView(view.id)}
                data-testid={`nav-tab-${view.id}`}
              >
                <ExplorerIcon name={view.id} size={14} />
                <span>{view.label}</span>
              </button>
            ))}
          </nav>

          <div className="cs-mode-switch" role="group" aria-label="Detail mode">
            <button
              type="button"
              className={detailMode === "simple" ? "is-active" : ""}
              onClick={() => {
                setDetailMode("simple");
                if (primaryView === "coverage" || primaryView === "trace") {
                  setPrimaryView("architecture");
                }
              }}
              data-testid="mode-simple-btn"
            >
              Simple
            </button>
            <button
              type="button"
              className={detailMode === "detailed" ? "is-active" : ""}
              onClick={() => setDetailMode("detailed")}
              data-testid="mode-detailed-btn"
            >
              Detailed
            </button>
          </div>
        </div>
      ) : null}

      <main className={`cs-workbench-main ${graphView ? "is-full-height" : ""}`}>
        {primaryView === "understand" && understandingModel ? (
          <UnderstandWorkspace
            key={`${dataset.repository.id}:${dataset.repository.commitSha}:${dataset.result.edges.length}`}
            dataset={dataset}
            model={understandingModel}
            onExploreArea={(areaId) => {
              setJourneySelection({ areaId: areaId ?? "all", query: "", journeyId: null });
              setPrimaryView("explore");
            }}
            onInspectNode={selectNode}
            onFilterLayerJump={(kind) => {
              setEnabledLayers(new Set([kind]));
              setPrimaryView("architecture");
            }}
            onOpenInvestigate={(view) => {
              if (view === "coverage") setDetailMode("detailed");
              setPrimaryView(view);
            }}
          />
        ) : primaryView === "explore" && understandingModel && journeyCatalog ? (
          <ExploreJourneysWorkspace
            dataset={dataset}
            understanding={understandingModel}
            catalog={journeyCatalog}
            selection={journeySelection}
            onSelection={setJourneySelection}
            onInspectNode={selectNode}
            onInspectJourney={inspectJourney}
            onInspectEdge={selectEdge}
            onStartTrace={startTrace}
          />
        ) : primaryView === "overview" ? (
          <div className="cs-page-container">
            <header className="cs-page-heading">
              <div>
                <h1>
                  {dataset.repository.owner}/{dataset.repository.name}
                </h1>
              </div>
              <div className="cs-page-heading-meta">
                <span>
                  Commit{" "}
                  <code className="cs-inline-code">{dataset.repository.commitSha.slice(0, 7)}</code>
                </span>
              </div>
            </header>

            <SnapshotMetrics dataset={dataset} />

            {detailMode === "simple" ? (
              <SimpleOverview
                dataset={dataset}
                onOpenGraph={() => switchView("architecture")}
                onOpenTrace={() => switchView("trace")}
                onInspectNode={selectNode}
                onSwitchDetailed={() => setDetailMode("detailed")}
              />
            ) : (
              <ArchitectureOverview
                dataset={dataset}
                onOpenGraph={() => switchView("architecture")}
                onOpenTrace={() => switchView("trace")}
                onInspectNode={selectNode}
                onInspect={selectEdge}
                onFilterLayerJump={(kind) => {
                  setEnabledLayers(new Set([kind]));
                  switchView("architecture");
                }}
              />
            )}
          </div>
        ) : primaryView === "database" ? (
          <DatabaseExplorer dataset={dataset} onInspectNode={selectNode} />
        ) : primaryView === "coverage" ? (
          <div className="cs-page-container">
            <header className="cs-page-heading">
              <div>
                <h1>Coverage & Health</h1>
              </div>
              <SnapshotMetrics dataset={dataset} />
            </header>
            <section className="cs-coverage-stage">
              <CoverageDashboard dataset={dataset} onNavigateGraphItem={navigateFromCoverage} />
            </section>
          </div>
        ) : filteredGraph && projectedGraph ? (
          <div className={`cs-ide-workbench ${primaryView === "trace" ? "is-trace" : ""}`}>
            {/* Toolbar Bar above Graph + Inspector */}
            <div className="cs-graph-toolbar">
              <div className="cs-graph-toolbar-left">
                <h2>
                  <ExplorerIcon name={primaryView === "trace" ? "trace" : "architecture"} size={16} />
                  <span>{primaryView === "trace" ? "Request flow" : "Architecture map"}</span>
                </h2>
                {activeFiltersApplied ? (
                  <div className="cs-filter-readout">
                    <span data-testid="hidden-counts-badge">
                      Hidden by filters: {filteredGraph.hiddenNodeCount} nodes, {filteredGraph.hiddenEdgeCount} edges
                    </span>
                    <button
                      type="button"
                      className="cs-link-btn"
                      onClick={resetFilters}
                      data-testid="reset-filters-button"
                    >
                      Reset filters
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="cs-graph-tools">
                <label className="cs-search-field">
                  <ExplorerIcon name="search" size={14} />
                  <input
                    ref={searchInput}
                    type="search"
                    aria-label="Search architecture elements"
                    placeholder="Find node, route, model…"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    data-testid="search-input"
                  />
                  <kbd>/</kbd>
                </label>

                {!verticalGraph ? (
                  <button
                    type="button"
                    className="cs-btn cs-btn-secondary cs-small"
                    onClick={() => setLayoutPref((prev) => (prev === "compact" ? "horizontal" : "compact"))}
                    title="Toggle compact vs wide lane layout"
                  >
                    {layoutPref === "compact" ? "Wide lanes" : "Compact"}
                  </button>
                ) : null}

                <button
                  type="button"
                  className="cs-filter-trigger"
                  aria-expanded={filtersOpen}
                  aria-controls="graph-filters"
                  onClick={() => setFiltersOpen(!filtersOpen)}
                >
                  <ExplorerIcon name="settings" size={14} />
                  <span>Layers</span>
                  {activeFiltersApplied ? <i aria-hidden="true" /> : null}
                </button>
              </div>
            </div>

            {/* Mobile Split Pane Switcher */}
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

            {/* 3-Column IDE Grid: [Left Layer Rail] + [Graph Canvas] + [Side Inspector/Trace] */}
            <div className="cs-ide-grid">
              <aside
                id="graph-filters"
                className={`cs-rail-panel ${filtersOpen ? "is-mobile-open" : ""}`}
                aria-label="Graph layer and status filters"
              >
                <div className="cs-rail-group">
                  <h3 className="cs-rail-label">Architecture Layers</h3>
                  <div className="cs-rail-list" role="group" aria-label="Filter graph layers">
                    {ARCHITECTURE_LAYERS.filter((layer) => layerCounts.has(layer.kind)).map((layer) => (
                      <button
                        type="button"
                        key={layer.kind}
                        className="cs-layer-filter"
                        data-kind={layer.kind}
                        aria-pressed={enabledLayers.has(layer.kind)}
                        onClick={() => toggleLayer(layer.kind)}
                        data-testid={`layer-filter-${layer.kind}`}
                      >
                        <span className="cs-layer-dot" />
                        <LayerShapeIcon kind={layer.kind} />
                        <span>{layer.label}</span>
                        <span className="cs-layer-total">{layerCounts.get(layer.kind)}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {detailMode === "detailed" ? (
                  <div className="cs-rail-group">
                    <h3 className="cs-rail-label">Edge Confidence</h3>
                    <div className="cs-rail-list" role="group" aria-label="Filter edge status">
                      {ALL_EDGE_STATUSES.map((status) => (
                        <button
                          key={status}
                          type="button"
                          className={`cs-status-filter is-${status}`}
                          aria-pressed={enabledEdgeStatuses.has(status)}
                          onClick={() => toggleEdgeStatus(status)}
                          data-testid={`edge-filter-${status}`}
                        >
                          <span className={`cs-status-swatch is-${status}`} aria-hidden="true" />
                          <span>{edgeStatusPillLabel(status)}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </aside>

              <section
                className={`cs-canvas-pane ${mobilePane === "graph" ? "is-mobile-visible" : ""}`}
                aria-label="Architecture Graph"
              >
                <ArchitectureGraphCanvas
                  key={`${dataset.repository.id}:${dataset.repository.commitSha}`}
                  projectedNodes={projectedGraph.nodes}
                  savedPositions={savedCardPositions[graphLayout]}
                  vertical={verticalGraph}
                  filtered={filteredGraph}
                  selectedNodeId={selectedNodeId}
                  selectedEdgeId={selectedEdgeId}
                  activeTrace={highlightedJourney ?? activeTrace}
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
                <div className="cs-panel-heading">
                  <ExplorerIcon name={primaryView === "trace" ? "trace" : "inspector"} size={16} />
                  <h2>{primaryView === "trace" ? "Request Path Trace" : "Source Inspector"}</h2>
                  <div className="cs-panel-heading-tabs">
                    <button
                      type="button"
                      className={`cs-mini-tab ${primaryView === "architecture" ? "is-active" : ""}`}
                      onClick={() => switchView("architecture")}
                    >
                      Inspect
                    </button>
                    <button
                      type="button"
                      className={`cs-mini-tab ${primaryView === "trace" ? "is-active" : ""}`}
                      onClick={() => switchView("trace")}
                    >
                      Trace
                    </button>
                  </div>
                </div>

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
                    <EdgeInspector dataset={dataset} edge={selectedEdge} onSelectNode={selectNode} />
                  ) : (
                    <div className="cs-inspector-empty" data-testid="inspector-empty">
                      <h2>Select a node or edge</h2>
                      <p className="cs-muted cs-small">Drag cards to arrange the map. Select a card or link to inspect its source.</p>
                    </div>
                  )}
                </div>
              </aside>
            </div>
          </div>
        ) : null}
      </main>

      {choosingRepo ? (
        <RepositoryDialog
          repoUrl={repoUrlInput}
          includeImports={includeImports}
          busy={loadingLabel !== null}
          hasActiveDataset={Boolean(dataset)}
          onUrlChange={setRepoUrlInput}
          onToggleImports={() => setIncludeImports((previous) => !previous)}
          onSubmit={handleAnalyzeSubmit}
          onSample={loadBundledDemoSnapshot}
          githubAccountControl={githubAccountControl}
          onClose={closeRepositoryDialog}
          invalid={errorState?.code === "INVALID_URL"}
          feedback={feedbackNode}
        />
      ) : null}
      {githubPicker}
    </div>
  );
}
