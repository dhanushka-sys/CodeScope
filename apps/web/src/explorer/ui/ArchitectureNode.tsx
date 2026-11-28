import { memo } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { GraphNode, UnresolvedConnection } from "@codescope/analysis-engine";
import { LAYER_META_BY_KIND } from "../model/graph-projection";
import { LayerShapeIcon } from "./LayerShapeIcon";

export interface ArchitectureNodeData extends Record<string, unknown> {
  readonly graphNode: GraphNode;
  readonly subtitle: string;
  readonly unresolvedConnections: readonly UnresolvedConnection[];
  readonly traceState: "none" | "active" | "dimmed";
  readonly onSelectUnresolved?: (nodeId: string) => void;
}

export type ArchitectureFlowNode = Node<ArchitectureNodeData, "architecture">;

function ArchitectureNodeComponent({ data, selected, sourcePosition, targetPosition }: NodeProps<ArchitectureFlowNode>) {
  const { graphNode, unresolvedConnections, traceState, onSelectUnresolved } = data;
  const meta = LAYER_META_BY_KIND[graphNode.kind];
  const cleanLocation = `${graphNode.source.path}:${graphNode.source.range.start.line}`;

  return (
    <div
      className={[
        "cs-flow-node",
        `cs-flow-node--${graphNode.kind}`,
        selected ? "is-selected" : "",
        traceState === "active" ? "is-trace-active" : "",
        traceState === "dimmed" ? "is-trace-dimmed" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-testid={`graph-node-${graphNode.kind}`}
      data-node-id={graphNode.id}
    >
      <Handle type="target" position={targetPosition ?? Position.Left} className="cs-flow-handle" isConnectable={false} />

      <div className="cs-flow-node-header">
        <span className={`cs-node-kind-pill cs-node-kind-pill--${graphNode.kind}`}>
          <LayerShapeIcon kind={graphNode.kind} />
          <span>{meta.label}</span>
        </span>
        {graphNode.kind === "route" ? (
          <span className="cs-method-chip">{graphNode.method}</span>
        ) : graphNode.kind === "api-call" && graphNode.method ? (
          <span className="cs-method-chip">{graphNode.method}</span>
        ) : graphNode.kind === "prisma-model" && graphNode.mappedTable ? (
          <span className="cs-method-chip">DB</span>
        ) : (
          <span className="cs-coord-chip">L{graphNode.source.range.start.line}</span>
        )}
      </div>

      <div className="cs-flow-node-title" title={graphNode.label}>
        {graphNode.label}
      </div>

      <div className="cs-flow-node-subtitle" title={cleanLocation}>
        {cleanLocation}
      </div>

      {unresolvedConnections.length > 0 ? (
        <button
          type="button"
          className="cs-unresolved-callout nodrag nopan"
          onClick={(event) => {
            event.stopPropagation();
            onSelectUnresolved?.(graphNode.id);
          }}
          title={unresolvedConnections.map((item) => item.explanation).join(" | ")}
          data-testid="unresolved-callout"
        >
          <span className="cs-unresolved-symbol" aria-hidden="true">
            ⊘
          </span>
          <span>
            Unresolved ({unresolvedConnections.length})
          </span>
        </button>
      ) : null}

      <Handle type="source" position={sourcePosition ?? Position.Right} className="cs-flow-handle" isConnectable={false} />
    </div>
  );
}

export const ArchitectureNode = memo(ArchitectureNodeComponent);
