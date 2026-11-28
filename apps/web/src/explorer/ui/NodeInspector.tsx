import type { GraphEdge, GraphNode } from "@codescope/analysis-engine";
import type { ExplorerDataset } from "../data/types";
import {
  classifyEdgeVisualStatus,
  edgeVisualStatusLabel,
  LAYER_META_BY_KIND,
} from "../model/graph-projection";
import { LayerShapeIcon } from "./LayerShapeIcon";
import { SourceReferenceList } from "./SourceReferenceList";

interface NodeInspectorProps {
  readonly dataset: ExplorerDataset;
  readonly node: GraphNode;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onSelectEdge: (edgeId: string) => void;
  readonly onStartTrace: (entryNodeId: string) => void;
}

function describeNodeDetails(node: GraphNode): { readonly label: string; readonly value: string }[] {
  switch (node.kind) {
    case "component":
    case "service":
    case "handler":
    case "middleware":
      return [{ label: "Symbol", value: node.symbol }];
    case "route":
      return [
        { label: "HTTP Method", value: node.method },
        { label: "Route Path", value: node.routePath },
        { label: "Mount Context", value: node.mountContext },
        { label: "Registration Key", value: node.registrationKey },
      ];
    case "api-call":
      return [
        { label: "Enclosing Symbol", value: node.enclosingSymbol },
        { label: "Method", value: node.method ?? "(unresolved)" },
        { label: "Destination", value: node.destination ?? "(unresolved)" },
        { label: "Call Key", value: node.callKey },
      ];
    case "prisma-model":
      return [
        { label: "Model Name", value: node.modelName },
        { label: "Mapped Table", value: node.mappedTable ?? "(default Prisma table mapping)" },
      ];
    case "file":
      return [{ label: "File Path", value: node.source.path }];
  }
}

function confidenceSummary(
  incoming: readonly GraphEdge[],
  outgoing: readonly GraphEdge[],
  unresolvedCount: number,
): string {
  const all = [...incoming, ...outgoing];
  if (all.length === 0 && unresolvedCount === 0) {
    return "No connected edges or unresolved calls recorded for this node.";
  }
  const confirmed = all.filter((edge) => edge.resolution === "resolved").length;
  const candidate = all.filter((edge) => edge.resolution === "candidate" && !edge.candidateReason).length;
  const ambiguous = all.filter((edge) => edge.resolution === "candidate" && Boolean(edge.candidateReason)).length;
  const parts: string[] = [];
  if (confirmed > 0) parts.push(`${confirmed} confirmed (high confidence)`);
  if (candidate > 0) parts.push(`${candidate} candidate (medium/low confidence)`);
  if (ambiguous > 0) parts.push(`${ambiguous} ambiguous candidate`);
  if (unresolvedCount > 0) parts.push(`${unresolvedCount} unresolved outgoing callout${unresolvedCount > 1 ? "s" : ""}`);
  return parts.join(" · ");
}

export function NodeInspector({
  dataset,
  node,
  onSelectNode,
  onSelectEdge,
  onStartTrace,
}: NodeInspectorProps) {
  const meta = LAYER_META_BY_KIND[node.kind];
  const incoming = dataset.indexes.incomingEdgesByNodeId.get(node.id) ?? [];
  const outgoing = dataset.indexes.outgoingEdgesByNodeId.get(node.id) ?? [];
  const unresolved = dataset.indexes.unresolvedBySourceId.get(node.id) ?? [];
  const issues = dataset.indexes.issuesByGraphItemId.get(node.id) ?? [];
  const details = describeNodeDetails(node);

  const routeChain =
    node.kind === "route"
      ? dataset.indexes.expressRoutesById.get(node.id)
      : undefined;
  const participatingChains =
    node.kind === "middleware" || node.kind === "handler"
      ? dataset.indexes.expressRoutesByStepNodeId.get(node.id) ?? []
      : [];

  return (
    <div className="cs-inspector-body" data-testid="node-inspector">
      <div className="cs-inspector-hero">
        <div className="cs-inspector-badges">
          <span className={`cs-node-kind-pill cs-node-kind-pill--${node.kind}`}>
            <LayerShapeIcon kind={node.kind} />
            <span>{meta.label}</span>
          </span>
          <span className="cs-badge cs-badge-neutral">{meta.shapeLabel}</span>
        </div>
        <h2 className="cs-inspector-title">{node.label}</h2>
        <p className="cs-muted cs-small">
          Source file: <code className="cs-inline-code">{node.source.path}</code>
        </p>

        {node.kind === "api-call" || node.kind === "route" ? (
          <button
            type="button"
            className="cs-btn cs-btn-primary"
            onClick={() => onStartTrace(node.id)}
            data-testid="trace-from-node-btn"
          >
            Trace Confirmed Request →
          </button>
        ) : null}
      </div>

      <section className="cs-section">
        <h3>Element Details</h3>
        <dl className="cs-kv-list">
          <div>
            <dt>Node Type</dt>
            <dd>{meta.label} ({node.kind})</dd>
          </div>
          <div>
            <dt>Node ID</dt>
            <dd className="cs-mono cs-tiny">{node.id}</dd>
          </div>
          {details.map((item) => (
            <div key={item.label}>
              <dt>{item.label}</dt>
              <dd className="cs-mono cs-small">{item.value}</dd>
            </div>
          ))}
          <div>
            <dt>Confidence Summary</dt>
            <dd>{confidenceSummary(incoming, outgoing, unresolved.length)}</dd>
          </div>
        </dl>
      </section>

      <section className="cs-section">
        <h3>Source Location</h3>
        <SourceReferenceList
          repository={dataset.repository}
          items={[{ reference: node.source, roleLabel: "Declaration / Anchor" }]}
        />
      </section>

      {unresolved.length > 0 ? (
        <section className="cs-section">
          <h3>Unresolved Connections ({unresolved.length})</h3>
          <p className="cs-muted cs-small">
            Attached directly to this source node. No destination node is fabricated.
          </p>
          <ul className="cs-connection-list">
            {unresolved.map((item, idx) => (
              <li key={idx} className="cs-unresolved-detail-card" data-testid="unresolved-detail-card">
                <div className="cs-connection-top">
                  <span className="cs-badge cs-badge-unresolved">⊘ Unresolved · {item.relationship}</span>
                </div>
                <p className="cs-small">{item.explanation}</p>
                <SourceReferenceList
                  repository={dataset.repository}
                  items={item.evidence.map((reference) => ({ reference }))}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {routeChain ? (
        <section className="cs-section">
          <h3>Express Dispatch Chain</h3>
          <p className="cs-small">
            Status:{" "}
            <span className={`cs-badge ${routeChain.complete ? "cs-badge-confirmed" : "cs-badge-ambiguous"}`}>
              {routeChain.complete ? "Complete Chain" : "Incomplete Middleware Chain"}
            </span>
          </p>
          <ol className="cs-step-list">
            {routeChain.steps.map((step, idx) => (
              <li key={idx} className="cs-step-item">
                <span className="cs-badge cs-badge-neutral">{step.kind}</span>
                {step.nodeId ? (
                  <button type="button" className="cs-link-btn" onClick={() => onSelectNode(step.nodeId!)}>
                    {step.label}
                  </button>
                ) : (
                  <span>{step.label} (inline / external step)</span>
                )}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {participatingChains.length > 0 ? (
        <section className="cs-section">
          <h3>Route Dispatch Membership ({participatingChains.length})</h3>
          <ul className="cs-connection-list">
            {participatingChains.map((chain) => {
              const routeNode = dataset.indexes.nodesById.get(chain.routeId);
              return (
                <li key={chain.routeId} className="cs-connection-card">
                  <button type="button" className="cs-link-btn" onClick={() => onSelectNode(chain.routeId)}>
                    {routeNode?.label ?? chain.routeId}
                  </button>
                  <span className={`cs-badge ${chain.complete ? "cs-badge-confirmed" : "cs-badge-ambiguous"}`}>
                    {chain.complete ? "Complete" : "Incomplete"}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className="cs-section">
        <h3>Related Connections ({incoming.length + outgoing.length})</h3>
        {incoming.length + outgoing.length === 0 ? (
          <p className="cs-muted cs-small">No graph edges connect to this node.</p>
        ) : (
          <div className="cs-connection-groups">
            {outgoing.length > 0 ? (
              <div>
                <h4 className="cs-subheading">Outgoing ({outgoing.length})</h4>
                <ul className="cs-connection-list">
                  {outgoing.map((edge) => {
                    const target = dataset.indexes.nodesById.get(edge.targetId);
                    const visualStatus = classifyEdgeVisualStatus(edge);
                    return (
                      <li key={edge.id} className="cs-connection-card">
                        <div className="cs-connection-top">
                          <span className={`cs-badge cs-badge-${visualStatus}`}>
                            {edgeVisualStatusLabel(visualStatus)} · {edge.relationship}
                          </span>
                          <span className="cs-tiny cs-muted">confidence: {edge.confidence}</span>
                        </div>
                        <div className="cs-connection-actions">
                          <button type="button" className="cs-link-btn" onClick={() => onSelectEdge(edge.id)}>
                            Inspect edge → {target?.label ?? edge.targetId}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}

            {incoming.length > 0 ? (
              <div>
                <h4 className="cs-subheading">Incoming ({incoming.length})</h4>
                <ul className="cs-connection-list">
                  {incoming.map((edge) => {
                    const source = dataset.indexes.nodesById.get(edge.sourceId);
                    const visualStatus = classifyEdgeVisualStatus(edge);
                    return (
                      <li key={edge.id} className="cs-connection-card">
                        <div className="cs-connection-top">
                          <span className={`cs-badge cs-badge-${visualStatus}`}>
                            {edgeVisualStatusLabel(visualStatus)} · {edge.relationship}
                          </span>
                          <span className="cs-tiny cs-muted">confidence: {edge.confidence}</span>
                        </div>
                        <div className="cs-connection-actions">
                          <button type="button" className="cs-link-btn" onClick={() => onSelectEdge(edge.id)}>
                            Inspect edge ← {source?.label ?? edge.sourceId}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {issues.length > 0 ? (
        <section className="cs-section">
          <h3>Associated Coverage Issues ({issues.length})</h3>
          <ul className="cs-connection-list">
            {issues.map((issue, idx) => (
              <li key={idx} className="cs-connection-card">
                <span className={`cs-badge cs-badge-issue-${issue.status}`}>
                  {issue.layer} · {issue.status}
                </span>
                <p className="cs-small">{issue.reason}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
