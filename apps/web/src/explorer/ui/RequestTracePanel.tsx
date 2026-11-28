import type { GraphNode } from "@codescope/analysis-engine";
import type { ExplorerDataset } from "../data/types";
import { LAYER_META_BY_KIND } from "../model/graph-projection";
import type { ConfirmedRequestTrace, TraceStepNode } from "../model/request-trace";
import { SourceReferenceList } from "./SourceReferenceList";

interface RequestTracePanelProps {
  readonly dataset: ExplorerDataset;
  readonly entryNodes: readonly GraphNode[];
  readonly selectedEntryId: string | null;
  readonly trace: ConfirmedRequestTrace | null;
  readonly onSelectEntry: (nodeId: string) => void;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onSelectEdge: (edgeId: string) => void;
  readonly onResetFilters: () => void;
}

function TraceBranchView({
  dataset,
  step,
  depth,
  branchLabel,
  onSelectNode,
  onSelectEdge,
}: {
  readonly dataset: ExplorerDataset;
  readonly step: TraceStepNode;
  readonly depth: number;
  readonly branchLabel?: string;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onSelectEdge: (edgeId: string) => void;
}) {
  const meta = LAYER_META_BY_KIND[step.node.kind];

  return (
    <div className="cs-trace-step" style={{ marginLeft: depth > 0 && depth < 5 ? "0.75rem" : 0 }}>
      {branchLabel ? <div className="cs-trace-branch-tag">{branchLabel}</div> : null}

      {step.incomingEdge ? (
        <div className="cs-trace-edge-row">
          <button
            type="button"
            className="cs-trace-edge-btn"
            onClick={() => onSelectEdge(step.incomingEdge!.id)}
          >
            <span className="cs-badge cs-badge-confirmed">Confirmed · {step.incomingEdge.relationship}</span>
            <span className="cs-tiny cs-muted">Inspect edge evidence</span>
          </button>
          {step.hiddenIncomingEdgeByFilter ? (
            <span className="cs-badge cs-badge-warning">Edge hidden by filter</span>
          ) : null}
        </div>
      ) : null}

      <div className="cs-trace-node-card">
        <div className="cs-trace-node-top">
          <span className={`cs-node-kind-pill cs-node-kind-pill--${step.node.kind}`}>
            {meta.label}
          </span>
          <button
            type="button"
            className="cs-link-btn cs-strong"
            onClick={() => onSelectNode(step.node.id)}
          >
            {step.node.label}
          </button>
          {step.hiddenNodeByFilter ? (
            <span className="cs-badge cs-badge-warning">Hidden by filter</span>
          ) : null}
          {step.cycleDetected ? (
            <span className="cs-badge cs-badge-ambiguous">Cycle detected · stopped</span>
          ) : null}
        </div>

        <div className="cs-tiny cs-mono cs-muted">
          {step.node.source.path}:{step.node.source.range.start.line}:{step.node.source.range.start.column}
        </div>

        {step.incompleteMiddlewareChain ? (
          <div className="cs-trace-alert cs-trace-alert--warning" role="status">
            <strong>Incomplete Express middleware chain:</strong> {step.incompleteMiddlewareChain.explanation}
          </div>
        ) : null}

        {step.inlineExpressSteps.length > 0 ? (
          <div className="cs-trace-inline-steps">
            <span className="cs-tiny cs-muted">Express dispatch steps without node targets:</span>
            <ul>
              {step.inlineExpressSteps.map((inlineStep, idx) => (
                <li key={idx} className="cs-tiny">
                  <span className="cs-badge cs-badge-neutral">{inlineStep.kind}</span>{" "}
                  <code>{inlineStep.label}</code>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {step.incomingEdge ? (
          <details className="cs-trace-evidence-details">
            <summary className="cs-tiny">
              Source evidence ({step.incomingEdge.evidence.length} reference{step.incomingEdge.evidence.length === 1 ? "" : "s"})
            </summary>
            <SourceReferenceList
              repository={dataset.repository}
              items={step.incomingEdge.evidence.map((reference) => ({ reference }))}
            />
          </details>
        ) : (
          <details className="cs-trace-evidence-details">
            <summary className="cs-tiny">Request entry source</summary>
            <SourceReferenceList
              repository={dataset.repository}
              items={[{ reference: step.node.source, roleLabel: "Entry point" }]}
            />
          </details>
        )}

        {step.stoppedBoundaries.length > 0 ? (
          <div className="cs-trace-stops">
            {step.stoppedBoundaries.map((stop, idx) =>
              stop.kind === "unresolved" ? (
                <div key={idx} className="cs-trace-alert cs-trace-alert--unresolved">
                  <div className="cs-strong cs-small">
                    ⊘ Stopped at unresolved {stop.connection.relationship}
                  </div>
                  <p className="cs-small">{stop.connection.explanation}</p>
                  <SourceReferenceList
                    repository={dataset.repository}
                    items={stop.connection.evidence.map((reference) => ({ reference }))}
                  />
                </div>
              ) : (
                <div key={idx} className="cs-trace-alert cs-trace-alert--ambiguous">
                  <div className="cs-strong cs-small">
                    ! Excluded {stop.visualStatus} connection → {stop.targetNode.label}
                  </div>
                  <p className="cs-small">
                    {stop.edge.explanation} (Only confirmed connections participate in confirmed request tracing.)
                  </p>
                  <button
                    type="button"
                    className="cs-link-btn cs-small"
                    onClick={() => onSelectEdge(stop.edge.id)}
                  >
                    Inspect excluded edge
                  </button>
                </div>
              ),
            )}
          </div>
        ) : null}
      </div>

      {step.branches.length > 0 ? (
        <div className="cs-trace-children">
          {step.branches.map((branch, idx) => (
            <TraceBranchView
              key={branch.key}
              dataset={dataset}
              step={branch}
              depth={depth + 1}
              branchLabel={step.branches.length > 1 ? `Confirmed branch ${idx + 1} of ${step.branches.length}` : undefined}
              onSelectNode={onSelectNode}
              onSelectEdge={onSelectEdge}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function RequestTracePanel({
  dataset,
  entryNodes,
  selectedEntryId,
  trace,
  onSelectEntry,
  onSelectNode,
  onSelectEdge,
  onResetFilters,
}: RequestTracePanelProps) {
  if (entryNodes.length === 0) {
    return (
      <div className="cs-inspector-body" data-testid="request-trace-panel">
        <p className="cs-strong">No request entry points discovered</p>
        <p className="cs-muted cs-small">
          A trace starts at a frontend API call or an Express route. See Coverage for analysis details.
        </p>
      </div>
    );
  }

  return (
    <div className="cs-inspector-body" data-testid="request-trace-panel">
      <div className="cs-section">
        <label htmlFor="trace-entry-select" className="cs-label">
          Request entry point
        </label>
        <select
          id="trace-entry-select"
          className="cs-select"
          value={selectedEntryId ?? ""}
          onChange={(event) => {
            if (event.target.value) onSelectEntry(event.target.value);
          }}
        >
          <option value="" disabled>
            Select an entry point
          </option>
          {entryNodes.map((node) => (
            <option key={node.id} value={node.id}>
              {node.label} ({node.source.path}:{node.source.range.start.line})
            </option>
          ))}
        </select>
      </div>

      {!trace ? (
        <p className="cs-muted cs-small">
          Choose a frontend API call or an Express route to inspect its confirmed relationships.
        </p>
      ) : (
        <div className="cs-trace-results" data-testid="confirmed-trace-results">
          <div className="cs-trace-summary-grid">
            <div className="cs-stat-pill">
              <span className="cs-tiny cs-muted">Confirmed Nodes</span>
              <strong>{trace.visitedNodeIds.size}</strong>
            </div>
            <div className="cs-stat-pill">
              <span className="cs-tiny cs-muted">Confirmed Edges</span>
              <strong>{trace.visitedEdgeIds.size}</strong>
            </div>
            <div className="cs-stat-pill">
              <span className="cs-tiny cs-muted">Prisma Models</span>
              <strong>{trace.reachedPrismaModels.length}</strong>
            </div>
            <div className="cs-stat-pill">
              <span className="cs-tiny cs-muted">Stopped Boundaries</span>
              <strong>{trace.stoppedBoundaryCount}</strong>
            </div>
          </div>

          {trace.hiddenByFilterItems.length > 0 ? (
            <div className="cs-trace-alert cs-trace-alert--warning" role="status" data-testid="trace-hidden-warning">
              <div>
                <strong>Graph filters hide {trace.hiddenByFilterItems.length} item(s) of this confirmed trace:</strong>
                <ul className="cs-compact-list">
                  {trace.hiddenByFilterItems.map((item) => (
                    <li key={`${item.kind}:${item.id}`}>{item.label}</li>
                  ))}
                </ul>
              </div>
              <button type="button" className="cs-btn cs-btn-secondary cs-small" onClick={onResetFilters}>
                Show Hidden Trace Steps
              </button>
            </div>
          ) : null}

          {trace.hasIncompleteMiddlewareChain ? (
            <div className="cs-trace-alert cs-trace-alert--warning" role="status">
              One or more Express routes in this trace have an incomplete middleware chain.
            </div>
          ) : null}

          {trace.truncated ? (
            <p className="cs-trace-alert cs-trace-alert--warning" role="status">
              Partial trace. This view shows up to 300 steps across 48 levels. Counts describe the displayed portion.
            </p>
          ) : null}
          {trace.hasBranches ? (
            <div className="cs-trace-alert cs-trace-alert--info" role="status">
              The trace branches where a node has several confirmed outgoing relationships.
            </div>
          ) : null}

          {trace.hasCycles ? (
            <div className="cs-trace-alert cs-trace-alert--warning" role="status">
              A cycle was detected in confirmed edges and halted safely without infinite traversal.
            </div>
          ) : null}

          <TraceBranchView
            dataset={dataset}
            step={trace.root}
            depth={0}
            onSelectNode={onSelectNode}
            onSelectEdge={onSelectEdge}
          />
        </div>
      )}
    </div>
  );
}
