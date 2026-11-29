import type { GraphEdge, SourceReference } from "@codescope/analysis-engine";
import type { ExplorerDataset } from "../data/types";
import {
  classifyEdgeVisualStatus,
  edgeVisualStatusLabel,
  LAYER_META_BY_KIND,
} from "../model/graph-projection";
import { SourceReferenceList, type TaggedSourceReference } from "./SourceReferenceList";

interface EdgeInspectorProps {
  readonly dataset: ExplorerDataset;
  readonly edge: GraphEdge;
  readonly onSelectNode: (nodeId: string) => void;
}

function sameSourceRef(a: SourceReference, b: SourceReference): boolean {
  return (
    a.fileId === b.fileId &&
    a.path === b.path &&
    a.range.start.offset === b.range.start.offset &&
    a.range.end.offset === b.range.end.offset
  );
}

function formatCandidateReason(reason: "multiple-route-matches" | "incomplete-dispatch" | "conditional-origin"): string {
  switch (reason) {
    case "multiple-route-matches":
      return "multiple-route-matches (Multiple Express route registrations match this fetch)";
    case "incomplete-dispatch":
      return "incomplete-dispatch (Matched route has an incomplete Express middleware dispatch chain)";
    case "conditional-origin":
      return "The request origin depends on a proxy, fallback setting, or implicit host.";
  }
}

export function EdgeInspector({ dataset, edge, onSelectNode }: EdgeInspectorProps) {
  const sourceNode = dataset.indexes.nodesById.get(edge.sourceId);
  const targetNode = dataset.indexes.nodesById.get(edge.targetId);
  const visualStatus = classifyEdgeVisualStatus(edge);
  const statusLabel = edgeVisualStatusLabel(visualStatus);

  const taggedEvidence: TaggedSourceReference[] = edge.evidence.map((reference) => {
    const matchesSource = sourceNode && sameSourceRef(reference, sourceNode.source);
    const matchesTarget = targetNode && sameSourceRef(reference, targetNode.source);
    const roleLabel =
      matchesSource && matchesTarget
        ? "Source & Target anchor"
        : matchesSource
          ? "Source anchor"
          : matchesTarget
            ? "Target anchor"
            : "Intermediate / Supporting evidence";
    return { reference, roleLabel };
  });

  const intermediateEvidenceCount = taggedEvidence.filter(
    (item) => item.roleLabel === "Intermediate / Supporting evidence",
  ).length;

  return (
    <div className="cs-inspector-body" data-testid="edge-inspector">
      <div className="cs-inspector-hero">
        <div className="cs-inspector-badges">
          <span className={`cs-badge cs-badge-${visualStatus}`} data-testid="edge-status-badge">
            {statusLabel}
          </span>
          <span className="cs-badge cs-badge-neutral">{edge.relationship}</span>
          <span className="cs-badge cs-badge-neutral">confidence: {edge.confidence}</span>
        </div>
        <h2 className="cs-inspector-title">
          {sourceNode?.label ?? edge.sourceId} → {targetNode?.label ?? edge.targetId}
        </h2>
        <p className="cs-small">{edge.explanation}</p>
      </div>

      <section className="cs-section">
        <h3>Endpoints</h3>
        <div className="cs-endpoint-pair">
          <button
            type="button"
            className="cs-endpoint-card"
            onClick={() => onSelectNode(edge.sourceId)}
          >
            <span className="cs-tiny cs-muted">
              Source · {sourceNode ? LAYER_META_BY_KIND[sourceNode.kind].label : "Node"}
            </span>
            <span className="cs-strong">{sourceNode?.label ?? edge.sourceId}</span>
            <span className="cs-tiny cs-mono">{sourceNode?.source.path}</span>
          </button>

          <button
            type="button"
            className="cs-endpoint-card"
            onClick={() => onSelectNode(edge.targetId)}
          >
            <span className="cs-tiny cs-muted">
              Target · {targetNode ? LAYER_META_BY_KIND[targetNode.kind].label : "Node"}
            </span>
            <span className="cs-strong">{targetNode?.label ?? edge.targetId}</span>
            <span className="cs-tiny cs-mono">{targetNode?.source.path}</span>
          </button>
        </div>
      </section>

      <details className="cs-inspector-properties">
        <summary>Technical details</summary>
        <dl className="cs-kv-list">
          <div>
            <dt>Visual Classification</dt>
            <dd>{statusLabel}</dd>
          </div>
          <div>
            <dt>Engine Resolution</dt>
            <dd className="cs-mono">{edge.resolution}</dd>
          </div>
          <div>
            <dt>Confidence</dt>
            <dd className="cs-mono">{edge.confidence}</dd>
          </div>
          {edge.resolution === "candidate" ? (
            <div>
              <dt>Candidate Reason</dt>
              <dd className="cs-mono cs-small">
                {edge.candidateReason ? formatCandidateReason(edge.candidateReason) : "None"}
              </dd>
            </div>
          ) : null}
          <div>
            <dt>Commit SHA</dt>
            <dd className="cs-mono cs-tiny" data-testid="edge-commit-sha">{edge.commitSha}</dd>
          </div>
          <div>
            <dt>Edge ID</dt>
            <dd className="cs-mono cs-tiny">{edge.id}</dd>
          </div>
        </dl>
      </details>

      <section className="cs-section">
        <h3>
          Source Evidence ({taggedEvidence.length})
        </h3>
        <p className="cs-muted cs-small">
          {intermediateEvidenceCount > 0
            ? `Includes ${intermediateEvidenceCount} intermediate reference(s) (imports, router mounts, listeners, aliases, or schema/client bindings) alongside endpoint anchors.`
            : "All recorded source anchors for this connection:"}
        </p>
        <SourceReferenceList repository={dataset.repository} items={taggedEvidence} />
      </section>
    </div>
  );
}
