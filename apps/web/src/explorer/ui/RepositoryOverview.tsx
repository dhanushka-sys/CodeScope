import { useMemo } from "react";
import type { ExplorerDataset } from "../data/types";
import { buildCoverageReport } from "../model/coverage";
import { LAYER_META_BY_KIND, type NodeLayerKind } from "../model/graph-projection";
import { ExplorerIcon } from "./ExplorerIcon";
import { LayerShapeIcon } from "./LayerShapeIcon";

interface SimpleOverviewProps {
  readonly dataset: ExplorerDataset;
  readonly onOpenGraph: () => void;
  readonly onOpenTrace: () => void;
  readonly onInspectNode: (id: string) => void;
  readonly onSwitchDetailed: () => void;
}

const MAIN_GROUPS = [
  {
    id: "ui",
    title: "Frontend Pages",
    subtitle: "UI components & API calls",
    kinds: ["component", "api-call"] as readonly NodeLayerKind[],
    accent: "#2563eb",
  },
  {
    id: "routes",
    title: "API Routes",
    subtitle: "Endpoints & handlers",
    kinds: ["route", "handler", "middleware"] as readonly NodeLayerKind[],
    accent: "#0d9468",
  },
  {
    id: "services",
    title: "Backend Logic",
    subtitle: "Services & functions",
    kinds: ["service"] as readonly NodeLayerKind[],
    accent: "#7c3aed",
  },
  {
    id: "data",
    title: "Database Models",
    subtitle: "Prisma tables & schemas",
    kinds: ["prisma-model"] as readonly NodeLayerKind[],
    accent: "#db2777",
  },
] as const;

export function SimpleOverview({
  dataset,
  onOpenGraph,
  onOpenTrace,
  onInspectNode,
  onSwitchDetailed,
}: SimpleOverviewProps) {
  const { nodes, edges } = dataset.result;

  const grouped = useMemo(() => {
    return MAIN_GROUPS.map((group) => {
      const items = nodes.filter((node) => group.kinds.includes(node.kind));
      return { ...group, items };
    });
  }, [nodes]);

  const topFlows = useMemo(() => edges.slice(0, 6), [edges]);

  return (
    <section className="cs-simple-overview" data-testid="snapshot-overview" aria-label="Repository summary">
      <div className="cs-simple-banner">
        <div>
          <h2>Main parts of this repository</h2>
          <p className="cs-muted cs-small">
            Showing the core pages, routes, services, and database models. Switch to Detailed mode anytime for full diagnostics.
          </p>
        </div>
        <div className="cs-simple-banner-actions">
          <button type="button" className="cs-btn cs-btn-secondary cs-small" onClick={onSwitchDetailed}>
            Switch to Detailed mode
          </button>
          <button type="button" className="cs-btn cs-btn-secondary cs-small" onClick={onOpenTrace}>
            Trace a request
          </button>
          <button
            type="button"
            className="cs-btn cs-btn-primary cs-small"
            onClick={onOpenGraph}
            data-testid="expand-architecture-btn"
          >
            Open Architecture map <ExplorerIcon name="arrow" size={14} />
          </button>
        </div>
      </div>

      <div className="cs-simple-cards">
        {grouped.map((group) => (
          <article key={group.id} className="cs-simple-card" style={{ borderTopColor: group.accent }}>
            <div className="cs-simple-card-head">
              <div>
                <h3>{group.title}</h3>
                <span className="cs-tiny cs-muted">{group.subtitle}</span>
              </div>
              <strong className="cs-simple-count">{group.items.length}</strong>
            </div>

            {group.items.length === 0 ? (
              <p className="cs-tiny cs-muted" style={{ marginTop: "0.4rem" }}>
                None discovered
              </p>
            ) : (
              <ul className="cs-simple-list">
                {group.items.slice(0, 4).map((node) => (
                  <li key={node.id}>
                    <button
                      type="button"
                      className="cs-simple-item-btn"
                      onClick={() => onInspectNode(node.id)}
                      title={`${LAYER_META_BY_KIND[node.kind].label}: ${node.label}`}
                    >
                      <span className={`cs-node-kind-pill cs-node-kind-pill--${node.kind}`}>
                        <LayerShapeIcon kind={node.kind} />
                      </span>
                      <span className="cs-simple-item-label">{node.label}</span>
                      <span className="cs-simple-item-file">
                        {node.source.path.split("/").pop()}:{node.source.range.start.line}
                      </span>
                    </button>
                  </li>
                ))}
                {group.items.length > 4 ? (
                  <li className="cs-tiny cs-muted" style={{ paddingLeft: "0.25rem" }}>
                    +{group.items.length - 4} more in Architecture map
                  </li>
                ) : null}
              </ul>
            )}
          </article>
        ))}
      </div>

      {topFlows.length > 0 ? (
        <div className="cs-simple-flows">
          <div className="cs-simple-flows-head">
            <h3>Key Connections</h3>
            <span className="cs-tiny cs-muted">{edges.length} total connections</span>
          </div>
          <div className="cs-simple-flow-pills">
            {topFlows.map((edge) => {
              const source = dataset.indexes.nodesById.get(edge.sourceId);
              const target = dataset.indexes.nodesById.get(edge.targetId);
              return (
                <button
                  key={edge.id}
                  type="button"
                  className="cs-simple-flow-chip"
                  onClick={() => onInspectNode(edge.sourceId)}
                >
                  <span className="cs-strong">{source?.label ?? edge.sourceId}</span>
                  <span className="cs-simple-flow-arrow">→ {edge.relationship} →</span>
                  <span className="cs-strong">{target?.label ?? edge.targetId}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function SnapshotMetrics({ dataset }: { dataset: ExplorerDataset }) {
  const report = useMemo(() => buildCoverageReport(dataset), [dataset]);
  const routeCoverage =
    report.routeCount > 0 ? `${Math.round((100 * report.completeRouteChains) / report.routeCount)}%` : "—";

  const metrics = [
    {
      icon: "architecture" as const,
      label: "Main parts",
      value: dataset.result.nodes.length,
      detail: "pages, routes, services & models",
      testId: "overview-total-nodes",
    },
    {
      icon: "link" as const,
      label: "Connections",
      value: report.totals.resolvedEdges,
      detail: "verified links across layers",
      testId: "kpi-confirmed-edges",
    },
    {
      icon: "coverage" as const,
      label: "Route coverage",
      value: routeCoverage,
      detail: `${report.completeRouteChains} of ${report.routeCount} routes complete`,
      testId: "kpi-route-coverage",
    },
    {
      icon: "file" as const,
      label: "Files checked",
      value: `${report.totals.parsedCodeFiles}/${report.totals.snapshotFiles}`,
      detail: "source files scanned",
      testId: "kpi-parsed-files",
    },
  ];

  return (
    <dl className="cs-metrics" aria-label="Snapshot metrics">
      {metrics.map((item) => (
        <div key={item.testId} className="cs-metric-tile">
          <dt>
            <span className="cs-metric-icon">
              <ExplorerIcon name={item.icon} size={15} />
            </span>
            <span>{item.label}</span>
          </dt>
          <dd data-testid={item.testId}>{item.value}</dd>
          <span className="cs-metric-detail">{item.detail}</span>
        </div>
      ))}
    </dl>
  );
}
