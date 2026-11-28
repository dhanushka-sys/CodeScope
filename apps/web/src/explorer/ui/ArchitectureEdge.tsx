import { memo } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import type { CandidateReason, GraphEdge } from "@codescope/analysis-engine";
import type { VisualEdgeStatus } from "../data/types";

export interface ArchitectureEdgeData extends Record<string, unknown> {
  readonly graphEdge: GraphEdge;
  readonly visualStatus: VisualEdgeStatus;
  readonly statusLabel: "Confirmed" | "Candidate" | "Ambiguous";
  readonly candidateReason?: CandidateReason;
  readonly traceState: "none" | "active" | "dimmed";
  readonly onSelectEdge?: (edgeId: string) => void;
}

export type ArchitectureFlowEdge = Edge<ArchitectureEdgeData, "architecture">;

function edgeStatusGlyph(status: VisualEdgeStatus): string {
  switch (status) {
    case "confirmed":
      return "✓";
    case "candidate":
      return "?";
    case "ambiguous":
      return "!";
  }
}

function ArchitectureEdgeComponent({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  selected,
  data,
}: EdgeProps<ArchitectureFlowEdge>) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  });

  const visualStatus = data?.visualStatus ?? "confirmed";
  const statusLabel = data?.statusLabel ?? "Confirmed";
  const relationship = data?.graphEdge.relationship ?? "calls";
  const traceState = data?.traceState ?? "none";

  const strokeColor =
    visualStatus === "confirmed"
      ? selected || traceState === "active"
        ? "#059669"
        : "#10b981"
      : visualStatus === "ambiguous"
        ? selected
          ? "#be123c"
          : "#e11d48"
        : selected
          ? "#b45309"
          : "#d97706";

  const strokeDasharray =
    visualStatus === "confirmed"
      ? traceState === "active"
        ? "10 6"
        : undefined
      : visualStatus === "candidate"
        ? "8 5"
        : "2 5";

  const strokeWidth = selected || traceState === "active" ? 3 : 2;
  const opacity = traceState === "dimmed" ? 0.28 : 1;

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        className={traceState === "active" ? "cs-trace-edge-animated" : undefined}
        style={{
          stroke: strokeColor,
          strokeWidth,
          strokeDasharray,
          strokeLinecap: visualStatus === "ambiguous" ? "round" : "butt",
          opacity,
        }}
      />
      <EdgeLabelRenderer>
        <div
          style={{
            position: "absolute",
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            pointerEvents: "all",
            opacity,
          }}
          className="nodrag nopan"
        >
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              data?.onSelectEdge?.(id);
            }}
            className={[
              "cs-edge-label",
              `cs-edge-label--${visualStatus}`,
              selected ? "is-selected" : "",
              traceState === "active" ? "is-trace-active" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            data-testid={`edge-label-${visualStatus}`}
            data-edge-id={id}
            title={`${statusLabel}: ${relationship}`}
          >
            <span className="cs-edge-glyph" aria-hidden="true">
              {edgeStatusGlyph(visualStatus)}
            </span>
            <span>
              {visualStatus === "confirmed" ? relationship : `${statusLabel} · ${relationship}`}
            </span>
          </button>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

export const ArchitectureEdge = memo(ArchitectureEdgeComponent);
