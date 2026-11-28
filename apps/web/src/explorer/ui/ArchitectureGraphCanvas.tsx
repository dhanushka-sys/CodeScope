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
import { ArchitectureNode, type ArchitectureFlowNode } from "./ArchitectureNode";

const port = { left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom };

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
        sourcePosition: projected.sourceSide ? port[projected.sourceSide] : vertical ? Position.Bottom : Position.Right,
        targetPosition: projected.targetSide ? port[projected.targetSide] : vertical ? Position.Top : Position.Left,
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
          ? "#7189ff"
          : projected.visualStatus === "ambiguous"
            ? "#be123c"
            : "#b45309";

      return {
        id: projected.id,
        source: projected.sourceId,
        target: projected.targetId,
        type: "architecture",
        selected: selectedEdgeId === projected.id,
        deletable: false,
        markerEnd: {
          type: projected.visualStatus === "confirmed" ? MarkerType.ArrowClosed : MarkerType.Arrow,
          width: 17,
          height: 17,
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
        fitViewOptions={{ padding: 0.22, maxZoom: 1.12 }}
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
      >
        <Background gap={20} size={1} color="#dce2ec" />
        <Controls showInteractive={false} />
        {filtered.totalNodeCount > 12 ? (
          <MiniMap
            className="cs-minimap"
            nodeColor="#64748b"
            maskColor="rgba(241, 245, 249, 0.72)"
          />
        ) : null}
      </ReactFlow>

      <div className="cs-canvas-legend" role="group" aria-label="Connection status legend">
        <span className="cs-filter-summary" data-testid="filter-count-summary">
          Showing {filtered.visibleNodes.length} of {filtered.totalNodeCount} nodes ·{" "}
          {filtered.visibleEdges.length} of {filtered.totalEdgeCount} edges
        </span>
        <span className="cs-legend-item">
          <span className="cs-legend-line cs-legend-line--confirmed" aria-hidden="true" />
          <span>Confirmed</span>
        </span>
        <span className="cs-legend-item">
          <span className="cs-legend-line cs-legend-line--candidate" aria-hidden="true" />
          <span>Candidate</span>
        </span>
        <span className="cs-legend-item">
          <span className="cs-legend-line cs-legend-line--ambiguous" aria-hidden="true" />
          <span>Ambiguous</span>
        </span>
        <span className="cs-legend-item">
          <span className="cs-legend-callout" aria-hidden="true">⊘</span>
          <span>Unresolved</span>
        </span>
      </div>

      {filtered.visibleNodes.length === 0 ? (
        <div className="cs-canvas-empty-overlay" role="status">
          <p className="cs-strong">
            {filtered.totalNodeCount
              ? "No architecture elements match the active filters."
              : "No architecture elements discovered."}
          </p>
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
