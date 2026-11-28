import { useMemo } from "react";
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  type EdgeTypes,
  type NodeTypes,
} from "@xyflow/react";
import type { FilteredGraphView } from "../model/graph-projection";
import type { ConfirmedRequestTrace } from "../model/request-trace";
import { ArchitectureEdge, type ArchitectureFlowEdge } from "./ArchitectureEdge";
import { ArchitectureNode, type ArchitectureFlowNode, type ArchitectureNodeData } from "./ArchitectureNode";

const nodeTypes: NodeTypes = {
  architecture: ArchitectureNode,
};

const edgeTypes: EdgeTypes = {
  architecture: ArchitectureEdge,
};

interface ArchitectureGraphCanvasProps {
  readonly vertical: boolean;
  readonly filtered: FilteredGraphView;
  readonly selectedNodeId: string | null;
  readonly selectedEdgeId: string | null;
  readonly activeTrace: ConfirmedRequestTrace | null;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onSelectEdge: (edgeId: string) => void;
  readonly onSelectUnresolved: (nodeId: string) => void;
  readonly onClearSelection: () => void;
}

export function ArchitectureGraphCanvas({
  vertical,
  filtered,
  selectedNodeId,
  selectedEdgeId,
  activeTrace,
  onSelectNode,
  onSelectEdge,
  onSelectUnresolved,
  onClearSelection,
}: ArchitectureGraphCanvasProps) {
  const flowNodes = useMemo<ArchitectureFlowNode[]>(() => {
    return filtered.visibleNodes.map((projected) => {
      const traceState = activeTrace
        ? activeTrace.visitedNodeIds.has(projected.id)
          ? "active"
          : "dimmed"
        : "none";

      return {
        id: projected.id,
        type: "architecture",
        position: projected.position,
        sourcePosition: vertical ? Position.Bottom : Position.Right,
        targetPosition: vertical ? Position.Top : Position.Left,
        selected: selectedNodeId === projected.id,
        draggable: false,
        connectable: false,
        deletable: false,
        data: {
          graphNode: projected.node,
          subtitle: projected.subtitle,
          unresolvedConnections: projected.unresolvedConnections,
          traceState,
          onSelectUnresolved,
        },
      };
    });
  }, [filtered.visibleNodes, selectedNodeId, activeTrace, onSelectUnresolved, vertical]);

  const flowEdges = useMemo<ArchitectureFlowEdge[]>(() => {
    return filtered.visibleEdges.map((projected) => {
      const traceState = activeTrace
        ? activeTrace.visitedEdgeIds.has(projected.id)
          ? "active"
          : "dimmed"
        : "none";

      const markerColor =
        projected.visualStatus === "confirmed"
          ? "#10b981"
          : projected.visualStatus === "ambiguous"
            ? "#e11d48"
            : "#d97706";

      return {
        id: projected.id,
        source: projected.sourceId,
        target: projected.targetId,
        type: "architecture",
        selected: selectedEdgeId === projected.id,
        deletable: false,
        markerEnd: {
          type: projected.visualStatus === "confirmed" ? MarkerType.ArrowClosed : MarkerType.Arrow,
          width: 18,
          height: 18,
          color: markerColor,
        },
        data: {
          graphEdge: projected.edge,
          visualStatus: projected.visualStatus,
          statusLabel: projected.statusLabel,
          ...(projected.candidateReason === undefined ? {} : { candidateReason: projected.candidateReason }),
          traceState,
          onSelectEdge,
        },
      };
    });
  }, [filtered.visibleEdges, selectedEdgeId, activeTrace, onSelectEdge]);

  return (
    <div className="cs-canvas-wrapper" data-testid="architecture-graph-canvas">
      <ReactFlow
        fitView
        fitViewOptions={{ padding: 0.16 }}
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        edgesReconnectable={false}
        onlyRenderVisibleElements={filtered.visibleNodes.length > 100}
        elementsSelectable
        deleteKeyCode={null}
        panOnDrag
        zoomOnScroll
        minZoom={0.2}
        maxZoom={2}
        onNodeClick={(_event, node) => onSelectNode(node.id)}
        onEdgeClick={(_event, edge) => onSelectEdge(edge.id)}
        onPaneClick={onClearSelection}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={22} size={1.2} color="#43474e" />
        <Controls showInteractive={false} />
        <MiniMap
          className="cs-minimap"
          nodeColor={(node) => {
            const kind = (node.data as ArchitectureNodeData | undefined)?.graphNode?.kind;
            switch (kind) {
              case "api-call":
              case "route":
                return "#df9969";
              default:
                return "#8c979e";
            }
          }}
          maskColor="rgba(15, 16, 18, 0.7)"
        />
      </ReactFlow>
      <div className="cs-canvas-legend" role="group" aria-label="Connection status legend">
        <span className="cs-legend-item">
          <span className="cs-legend-line cs-legend-line--confirmed" aria-hidden="true" />
          <span>Confirmed (solid)</span>
        </span>
        <span className="cs-legend-item">
          <span className="cs-legend-line cs-legend-line--candidate" aria-hidden="true" />
          <span>Candidate (dashed)</span>
        </span>
        <span className="cs-legend-item">
          <span className="cs-legend-line cs-legend-line--ambiguous" aria-hidden="true" />
          <span>Ambiguous (dotted)</span>
        </span>
        <span className="cs-legend-item">
          <span className="cs-legend-callout" aria-hidden="true">⊘</span>
          <span>Unresolved (callout)</span>
        </span>
      </div>

      {filtered.visibleNodes.length === 0 ? (
        <div className="cs-canvas-empty-overlay" role="status">
          <p className="cs-strong">{filtered.totalNodeCount ? "No architecture elements match the active filters." : "No architecture elements discovered."}</p>
          <p className="cs-muted cs-small">
            {filtered.totalNodeCount === 0
              ? "This analysis result contains zero graph nodes. Check the Coverage tab for skipped or unsupported files."
              : `${filtered.hiddenNodeCount} nodes and ${filtered.hiddenEdgeCount} edges are currently hidden by filters.`}
          </p>
        </div>
      ) : null}
    </div>
  );
}
