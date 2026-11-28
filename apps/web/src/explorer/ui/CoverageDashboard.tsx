import { useMemo, useState } from "react";
import type { AnalysisIssueStatus, AnalysisLayer } from "@codescope/analysis-engine";
import type { AssociatedGraphItem, ExplorerDataset } from "../data/types";
import {
  ANALYSIS_ISSUE_STATUSES,
  ANALYSIS_LAYERS,
  buildCoverageReport,
  COVERAGE_STATUS_DESCRIPTORS,
} from "../model/coverage";
import { SourceReferenceList } from "./SourceReferenceList";

interface CoverageDashboardProps {
  readonly dataset: ExplorerDataset;
  readonly onNavigateGraphItem: (item: AssociatedGraphItem) => void;
}

export function CoverageDashboard({ dataset, onNavigateGraphItem }: CoverageDashboardProps) {
  const report = useMemo(() => buildCoverageReport(dataset), [dataset]);
  const [layerFilter, setLayerFilter] = useState<AnalysisLayer | "all">("all");
  const [statusFilter, setStatusFilter] = useState<AnalysisIssueStatus | "all">("all");

  const filteredIssues = useMemo(() => {
    return report.issues.filter(({ issue }) => {
      if (layerFilter !== "all" && issue.layer !== layerFilter) return false;
      if (statusFilter !== "all" && issue.status !== statusFilter) return false;
      return true;
    });
  }, [report.issues, layerFilter, statusFilter]);

  return (
    <div className="cs-inspector-body" data-testid="coverage-dashboard">
      <section className="cs-section">
        <h3>Summary</h3>
        <p className="cs-small">{report.apiCallCount
          ? `${report.callsWithConfirmedRoute} of ${report.apiCallCount} discovered frontend API calls have a confirmed route.`
          : "No frontend API calls were discovered."}</p>
        <p className="cs-small">{report.routeCount
          ? `${report.completeRouteChains} of ${report.routeCount} discovered Express routes have a complete static dispatch chain.`
          : "No Express routes were discovered."}</p>
      </section>
      <section className="cs-section">
        <h3>Files & Links</h3>
        {report.summaryMismatch && <p className="cs-trace-alert cs-trace-alert--warning" role="status">
          The imported summary and the included records disagree. The counts below reproduce the supplied summary.
        </p>}
        <div className="cs-coverage-grid">
          <div className="cs-metric-card">
            <span className="cs-tiny cs-muted">Snapshot Files</span>
            <strong data-testid="cov-snapshot-files">{report.totals.snapshotFiles}</strong>
          </div>
          <div className="cs-metric-card">
            <span className="cs-tiny cs-muted">Parsed Code Files</span>
            <strong data-testid="cov-parsed-files">{report.totals.parsedCodeFiles}</strong>
          </div>
          <div className="cs-metric-card">
            <span className="cs-tiny cs-muted">Resolved Edges</span>
            <strong data-testid="cov-resolved-edges">{report.totals.resolvedEdges}</strong>
          </div>
          <div className="cs-metric-card">
            <span className="cs-tiny cs-muted">Candidate Edges</span>
            <strong data-testid="cov-candidate-edges">{report.totals.candidateEdges}</strong>
          </div>
          <div className="cs-metric-card">
            <span className="cs-tiny cs-muted">Unresolved Connections</span>
            <strong data-testid="cov-unresolved-connections">{report.totals.unresolvedConnections}</strong>
          </div>
          <div className="cs-metric-card">
            <span className="cs-tiny cs-muted">Skipped Analysis Items</span>
            <strong data-testid="cov-skipped-issues">{report.totals.skippedAnalysisItems}</strong>
          </div>
          <div className="cs-metric-card">
            <span className="cs-tiny cs-muted">Unsupported Patterns</span>
            <strong data-testid="cov-unsupported-issues">{report.totals.unsupportedPatterns}</strong>
          </div>
          <div className="cs-metric-card">
            <span className="cs-tiny cs-muted">Ambiguous Cases</span>
            <strong data-testid="cov-ambiguous-issues">{report.totals.ambiguousCases}</strong>
          </div>
        </div>
      </section>

      <section className="cs-section" data-testid="archive-metrics-section">
        <h3>Other Files Skipped</h3>
        {report.archiveMetrics ? (
          <div className="cs-archive-card">
            <div className="cs-coverage-grid">
              <div className="cs-metric-card">
                <span className="cs-tiny cs-muted">Excluded or oversized files</span>
                <strong data-testid="archive-skipped-files">{report.archiveMetrics.skippedFileCount}</strong>
              </div>
              <div className="cs-metric-card">
                <span className="cs-tiny cs-muted">Source Files Kept</span>
                <strong>{report.archiveMetrics.retainedFileCount}</strong>
              </div>
            </div>
            <details className="cs-inspector-properties">
              <summary>{report.archiveMetrics.source === "git-tree" ? "Source download details" : "Archive details"}</summary>
              <div className="cs-coverage-grid">
                <div className="cs-metric-card">
                  <span className="cs-tiny cs-muted">Total Entries</span>
                  <strong>{report.archiveMetrics.entryCount}</strong>
                </div>
                <div className="cs-metric-card">
                  <span className="cs-tiny cs-muted">{report.archiveMetrics.source === "git-tree" ? "Source bytes kept" : "Expanded Bytes"}</span>
                  <strong>{report.archiveMetrics.expandedBytes.toLocaleString()}</strong>
                </div>
              </div>
            </details>
          </div>
        ) : (
          <p className="cs-muted cs-small">
            Skipped file counts are only shown for live GitHub repository scans.
          </p>
        )}
      </section>

      <details className="cs-inspector-properties">
        <summary>Status definitions & layer breakdown</summary>
        <div className="cs-inspector-body" style={{ marginTop: "0.75rem" }}>
          <div className="cs-status-guide">
            {ANALYSIS_ISSUE_STATUSES.map((status) => {
              const desc = COVERAGE_STATUS_DESCRIPTORS[status];
              return (
                <div key={status} className="cs-status-guide-card">
                  <span className={`cs-badge cs-badge-issue-${status}`}>{desc.title}</span>
                  <p className="cs-tiny cs-muted">{desc.meaning}</p>
                </div>
              );
            })}
          </div>

          <div className="cs-table-wrap">
            <table className="cs-table">
              <thead>
                <tr>
                  <th>Layer</th>
                  <th>Unsupported</th>
                  <th>Skipped</th>
                  <th>Ambiguous</th>
                  <th>Unresolved</th>
                </tr>
              </thead>
              <tbody>
                {ANALYSIS_LAYERS.map((layer) => {
                  const counts = report.issueCounts[layer];
                  return (
                    <tr key={layer}>
                      <td className="cs-mono">{layer}</td>
                      <td>{counts.unsupported}</td>
                      <td>{counts.skipped}</td>
                      <td>{counts.ambiguous}</td>
                      <td>{counts.unresolved}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </details>

      <section className="cs-section">
        <div className="cs-issues-header">
          <h3>Issue Details ({filteredIssues.length} of {report.issues.length})</h3>
          <div className="cs-filter-row">
            <select
              aria-label="Filter issues by analyzer layer"
              className="cs-select cs-select-compact"
              value={layerFilter}
              onChange={(event) => setLayerFilter(event.target.value as AnalysisLayer | "all")}
            >
              <option value="all">All layers</option>
              {ANALYSIS_LAYERS.map((layer) => (
                <option key={layer} value={layer}>
                  {layer}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter issues by status"
              className="cs-select cs-select-compact"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as AnalysisIssueStatus | "all")}
            >
              <option value="all">All statuses</option>
              {ANALYSIS_ISSUE_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </div>
        </div>

        {filteredIssues.length === 0 ? (
          <p className="cs-muted cs-small">No coverage issues match the selected filters.</p>
        ) : (
          <ul className="cs-connection-list" data-testid="coverage-issue-list">
            {filteredIssues.map(({ index, issue, associatedGraphItem }) => {
              const descriptor = COVERAGE_STATUS_DESCRIPTORS[issue.status];
              return (
                <li key={index} className="cs-connection-card" data-testid="coverage-issue-item">
                  <div className="cs-connection-top">
                    <span className="cs-badge cs-badge-neutral">{issue.layer}</span>
                    <span className={`cs-badge cs-badge-issue-${issue.status}`}>
                      {issue.status} · {descriptor.title}
                    </span>
                  </div>
                  <p className="cs-small">{issue.reason}</p>
                  {associatedGraphItem ? (
                    <div className="cs-associated-item">
                      <span className="cs-tiny cs-muted">Associated graph {associatedGraphItem.kind}:</span>{" "}
                      <button
                        type="button"
                        className="cs-link-btn cs-small"
                        onClick={() => onNavigateGraphItem(associatedGraphItem)}
                      >
                        {associatedGraphItem.label}
                      </button>
                    </div>
                  ) : null}
                  <SourceReferenceList
                    repository={dataset.repository}
                    items={issue.evidence.map((reference) => ({ reference }))}
                    emptyMessage="No source references attached to this issue."
                  />
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
