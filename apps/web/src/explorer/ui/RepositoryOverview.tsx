import { useMemo } from "react";
import type { ExplorerDataset } from "../data/types";
import { buildCoverageReport } from "../model/coverage";
import { classifyEdgeVisualStatus, edgeVisualStatusLabel } from "../model/graph-projection";
import { ExplorerIcon } from "./ExplorerIcon";

interface RepositoryOverviewProps {
  readonly dataset: ExplorerDataset;
  readonly onOpenGraph: () => void;
  readonly onInspect: (id: string) => void;
}

export function RepositoryOverview({ dataset, onOpenGraph, onInspect }: RepositoryOverviewProps) {
  const report = useMemo(() => buildCoverageReport(dataset), [dataset]);
  const routeCoverage = report.routeCount > 0
    ? `${Math.round(100 * report.completeRouteChains / report.routeCount)}%`
    : "—";
  const metrics = [
    { label: "Graph nodes", value: dataset.result.nodes.length, testId: "overview-total-nodes" },
    { label: "Confirmed connections", value: report.totals.resolvedEdges, testId: "kpi-confirmed-edges" },
    { label: "Complete route chains", value: routeCoverage, testId: "kpi-route-coverage" },
    { label: "Parsed / snapshot files", value: `${report.totals.parsedCodeFiles}/${report.totals.snapshotFiles}`, testId: "kpi-parsed-files" },
  ];
  const edges = dataset.result.edges.slice(0, 6);

  return (
    <section className="cs-snapshot" data-testid="snapshot-overview" aria-label="Repository overview">
      <dl className="cs-metrics">
        {metrics.map((item) => <div key={item.testId}><dt>{item.label}</dt><dd data-testid={item.testId}>{item.value}</dd></div>)}
      </dl>
      <section className="cs-connections">
        <div className="cs-section-heading"><h2>Connections</h2>
          <button type="button" className="cs-sample-link" onClick={onOpenGraph} data-testid="expand-architecture-btn">
            Open graph <ExplorerIcon name="arrow" size={16} />
          </button>
        </div>
        {edges.length === 0 ? <p className="cs-muted">No connections were found in this snapshot.</p> : (
          <div className="cs-table-wrap"><table className="cs-table" data-testid="overview-connections-table">
            <thead><tr><th>Source</th><th>Relation</th><th>Target</th><th>Status</th></tr></thead>
            <tbody>{edges.map((edge) => {
              const status = classifyEdgeVisualStatus(edge);
              return <tr key={edge.id}>
                <td>{dataset.indexes.nodesById.get(edge.sourceId)?.label ?? edge.sourceId}</td>
                <td><button type="button" className="cs-link-btn" onClick={() => onInspect(edge.id)}
                  aria-label={`Inspect ${edge.relationship} from ${dataset.indexes.nodesById.get(edge.sourceId)?.label} to ${dataset.indexes.nodesById.get(edge.targetId)?.label}`}>{edge.relationship}</button></td>
                <td>{dataset.indexes.nodesById.get(edge.targetId)?.label ?? edge.targetId}</td>
                <td><span className={`cs-badge cs-badge-${status}`}>{edgeVisualStatusLabel(status)}</span></td>
              </tr>;
            })}</tbody>
          </table></div>
        )}
      </section>
    </section>
  );
}
