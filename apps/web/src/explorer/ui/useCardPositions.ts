import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { OnNodesChange, XYPosition } from "@xyflow/react";
import type { ProjectedNode } from "../model/graph-projection";
import type { ArchitectureFlowNode } from "./ArchitectureNode";

export function useCardPositions(
  nodes: readonly ProjectedNode[],
  saved: Map<string, XYPosition>,
  fitLayout: (duration: number) => void,
) {
  const [resetCount, setResetCount] = useState(0);
  const targets = useMemo(
    () => new Map(nodes.map((node) => [node.id, saved.get(node.id) ?? node.position])),
    [nodes, saved, resetCount],
  );
  const [positions, setPositions] = useState(targets);
  const current = useRef(positions);
  const frame = useRef(0);
  const [arranging, setArranging] = useState(false);

  const display = useCallback((next: Map<string, XYPosition>) => {
    current.current = next;
    setPositions(next);
  }, []);

  useLayoutEffect(() => {
    const start = current.current;
    if (start === targets) return;
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 300;
    const began = performance.now();
    function tick(now: number) {
      const progress = duration ? Math.min(1, (now - began) / duration) : 1;
      if (progress >= 1) {
        display(targets);
        setArranging(false);
        frame.current = requestAnimationFrame(() => fitLayout(duration));
        return;
      }
      const ease = 1 - (1 - progress) ** 3;
      const next = new Map<string, XYPosition>();
      for (const [id, to] of targets) {
        const from = start.get(id) ?? to;
        next.set(id, { x: from.x + (to.x - from.x) * ease, y: from.y + (to.y - from.y) * ease });
      }
      display(next);
      frame.current = requestAnimationFrame(tick);
    }
    setArranging(true);
    tick(began);
    return () => cancelAnimationFrame(frame.current);
  }, [targets, display, fitLayout]);

  const moveCards: OnNodesChange<ArchitectureFlowNode> = useCallback((changes) => {
    let next: Map<string, XYPosition> | undefined;
    for (const change of changes) {
      if (change.type !== "position" || !change.position) continue;
      next ??= new Map(current.current);
      next.set(change.id, change.position);
      saved.set(change.id, change.position);
    }
    if (next) display(next);
  }, [display, saved]);

  function resetPositions() {
    saved.clear();
    setResetCount((count) => count + 1);
  }

  return { positions, arranging, moveCards, resetPositions };
}
