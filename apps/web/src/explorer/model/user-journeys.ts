import type { GraphNode } from "@codescope/analysis-engine";
import type { ExplorerDataset } from "../data/types";
import { classifyEdgeVisualStatus } from "./graph-projection";
import type { ProjectUnderstandingModel } from "./project-understanding";
import { buildGitHubSourceLink } from "./source-links";

export type JourneyStepStage = "ui" | "api-call" | "route" | "middleware" | "backend" | "database" | "gap";
export type JourneyEvidenceStatus = "confirmed" | "candidate" | "ambiguous" | "unresolved" | "inferred";

export interface UserJourneyStep {
  readonly id: string;
  readonly order: number;
  readonly stage: JourneyStepStage;
  readonly stageLabel: string;
  readonly title: string;
  readonly detail: string;
  readonly nodeId?: string;
  readonly filePath?: string;
  readonly line?: number;
  readonly githubUrl?: string;
  readonly evidenceStatus: JourneyEvidenceStatus;
}

export interface UserJourney {
  readonly id: string;
  readonly areaId: string;
  readonly areaTitle: string;
  readonly title: string;
  readonly status: "complete" | "partial" | "unresolved";
  readonly statusLabel: string;
  readonly entryNodeId: string;
  readonly traceTargetNodeId?: string;
  readonly summary: string;
  readonly steps: readonly UserJourneyStep[];
  readonly gaps: readonly string[];
}

export interface UserJourneyCatalog {
  readonly journeys: readonly UserJourney[];
  readonly hasUiNavigationGraph: boolean;
  readonly limitationSummary: string;
}

function stageMetaForNode(node: GraphNode): { stage: JourneyStepStage; stageLabel: string } {
  switch (node.kind) {
    case "component":
      return { stage: "ui", stageLabel: "UI Screen / Component" };
    case "api-call":
      return { stage: "api-call", stageLabel: "Frontend API Request" };
    case "route":
      return { stage: "route", stageLabel: "HTTP Endpoint" };
    case "middleware":
      return { stage: "middleware", stageLabel: "Middleware" };
    case "handler":
      return { stage: "backend", stageLabel: "Route Handler" };
    case "service":
      return { stage: "backend", stageLabel: "Backend Logic" };
    case "prisma-model":
      return { stage: "database", stageLabel: "Database Model" };
    default:
      return { stage: "backend", stageLabel: "Module" };
  }
}

function describeNodeStep(node: GraphNode): string {
  switch (node.kind) {
    case "component":
      return `React/Next component "${node.label}" executes on this screen or entry point.`;
    case "api-call":
      return `Calls ${node.method ?? "HTTP"} ${node.destination ?? "(dynamic destination)"} inside ${node.enclosingSymbol}.`;
    case "route":
      return `Matches Express route ${node.method} ${node.routePath}.`;
    case "middleware":
      return `Passes through Express middleware "${node.label}".`;
    case "handler":
      return `Executes route handler "${node.label}".`;
    case "service":
      return `Invokes backend function "${node.label}".`;
    case "prisma-model":
      return `Reads or writes PostgreSQL data via Prisma model "${node.modelName}".`;
    default:
      return `Source symbol "${node.label}".`;
  }
}

function findAreaForNode(
  understanding: ProjectUnderstandingModel,
  nodeId: string,
): { areaId: string; areaTitle: string } {
  const area = understanding.applicationMap.areas.find((a) => a.allNodeIds.includes(nodeId));
  return area ? { areaId: area.id, areaTitle: area.title } : { areaId: "area:general", areaTitle: "Application Core" };
}

/**
 * Reconstructs step-by-step static user & request journeys purely from verified AST paths.
 * Explicitly calls out missing steps, unresolved URLs, candidate/ambiguous stops, and UI navigation limits.
 */
export function buildUserJourneys(
  dataset: ExplorerDataset,
  understanding: ProjectUnderstandingModel,
): UserJourneyCatalog {
  const journeys: UserJourney[] = [];
  const hasUiNavigationGraph = dataset.result.edges.some(
    (edge) => edge.relationship === "renders" && edge.resolution === "resolved",
  );

  const visitedRoutesCoveredByFrontend = new Set<string>();
  const components = dataset.result.nodes.filter((n) => n.kind === "component");

  function walkChainFrom(
    startNode: GraphNode,
    steps: UserJourneyStep[],
    gaps: string[],
    seen: Set<string>,
    traceTarget?: string,
  ): { reachedDb: boolean; reachedRoute: boolean; hasUnresolved: boolean; traceTarget?: string } {
    let reachedDb = startNode.kind === "prisma-model";
    let reachedRoute = startNode.kind === "route";
    let hasUnresolved = false;
    let resolvedTraceTarget =
      traceTarget ?? (startNode.kind === "api-call" || startNode.kind === "route" ? startNode.id : undefined);

    const unresolvedList = dataset.indexes.unresolvedBySourceId.get(startNode.id) ?? [];
    for (const unresolved of unresolvedList) {
      hasUnresolved = true;
      gaps.push(unresolved.explanation);
      steps.push({
        id: `gap:${startNode.id}:${steps.length}`,
        order: steps.length + 1,
        stage: "gap",
        stageLabel: "Unresolved Boundary",
        title: `Stopped at unresolved ${unresolved.relationship}`,
        detail: unresolved.explanation,
        nodeId: startNode.id,
        filePath: startNode.source.path,
        line: startNode.source.range.start.line,
        evidenceStatus: "unresolved",
      });
    }

    const outgoing = (dataset.indexes.outgoingEdgesByNodeId.get(startNode.id) ?? []).filter(
      (edge) => edge.relationship !== "imports" && edge.relationship !== "relates",
    );

    for (const edge of outgoing) {
      const target = dataset.indexes.nodesById.get(edge.targetId);
      if (!target || seen.has(target.id)) continue;

      const visualStatus = classifyEdgeVisualStatus(edge);
      const ghLink = buildGitHubSourceLink(dataset.repository, target.source);
      const { stage, stageLabel } = stageMetaForNode(target);

      if (visualStatus !== "confirmed") {
        gaps.push(
          `${visualStatus === "ambiguous" ? "Ambiguous" : "Candidate"} connection to ${target.label}: ${edge.explanation}`,
        );
        steps.push({
          id: `step:${edge.id}:${target.id}`,
          order: steps.length + 1,
          stage,
          stageLabel,
          title: `${target.label} (${visualStatus})`,
          detail: `${edge.explanation} Automatic flow stops here until inspected.`,
          nodeId: target.id,
          filePath: target.source.path,
          line: target.source.range.start.line,
          ...(ghLink.ok ? { githubUrl: ghLink.url } : {}),
          evidenceStatus: visualStatus,
        });
        continue;
      }

      if (target.kind === "route") {
        visitedRoutesCoveredByFrontend.add(target.id);
        reachedRoute = true;
      }
      if (target.kind === "prisma-model") {
        reachedDb = true;
      }
      if (!resolvedTraceTarget && (target.kind === "api-call" || target.kind === "route")) {
        resolvedTraceTarget = target.id;
      }

      seen.add(target.id);
      steps.push({
        id: `step:${edge.id}:${target.id}`,
        order: steps.length + 1,
        stage,
        stageLabel,
        title: target.label,
        detail: describeNodeStep(target),
        nodeId: target.id,
        filePath: target.source.path,
        line: target.source.range.start.line,
        ...(ghLink.ok ? { githubUrl: ghLink.url } : {}),
        evidenceStatus: "confirmed",
      });

      const sub = walkChainFrom(target, steps, gaps, seen, resolvedTraceTarget);
      if (sub.reachedDb) reachedDb = true;
      if (sub.reachedRoute) reachedRoute = true;
      if (sub.hasUnresolved) hasUnresolved = true;
      if (sub.traceTarget && !resolvedTraceTarget) resolvedTraceTarget = sub.traceTarget;
    }

    return { reachedDb, reachedRoute, hasUnresolved, traceTarget: resolvedTraceTarget };
  }

  // 1. Start from every Frontend component entrypoint
  for (const component of components) {
    const { areaId, areaTitle } = findAreaForNode(understanding, component.id);
    const ghLink = buildGitHubSourceLink(dataset.repository, component.source);
    const steps: UserJourneyStep[] = [
      {
        id: `step:root:${component.id}`,
        order: 1,
        stage: "ui",
        stageLabel: "UI Screen / Component",
        title: component.label,
        detail: describeNodeStep(component),
        nodeId: component.id,
        filePath: component.source.path,
        line: component.source.range.start.line,
        ...(ghLink.ok ? { githubUrl: ghLink.url } : {}),
        evidenceStatus: "confirmed",
      },
    ];
    const gaps: string[] = [];
    const seen = new Set<string>([component.id]);
    const outcome = walkChainFrom(component, steps, gaps, seen);

    if (steps.length === 1 && gaps.length === 0) {
      gaps.push("No static fetch call or sub-component render leaves this component inside the analyzed snapshot.");
      steps.push({
        id: `gap:no-outgoing:${component.id}`,
        order: 2,
        stage: "gap",
        stageLabel: "Missing Downstream Link",
        title: "No statically linked API request",
        detail: "Static analysis could not prove which endpoint or user action triggers downstream requests from this UI file.",
        nodeId: component.id,
        evidenceStatus: "unresolved",
      });
    }

    const status: UserJourney["status"] =
      outcome.hasUnresolved && !outcome.reachedRoute
        ? "unresolved"
        : outcome.reachedRoute && outcome.reachedDb && gaps.length === 0
          ? "complete"
          : "partial";

    journeys.push({
      id: `journey:${component.id}`,
      areaId,
      areaTitle,
      title: `${component.label} Flow`,
      status,
      statusLabel:
        status === "complete"
          ? "Confirmed End-to-End Flow"
          : status === "unresolved"
            ? "Contains Unresolved Steps"
            : "Partial Static Flow",
      entryNodeId: component.id,
      ...(outcome.traceTarget ? { traceTargetNodeId: outcome.traceTarget } : {}),
      summary:
        status === "complete"
          ? `Follows verified static path from ${component.label} through Express routing into Prisma database operations.`
          : gaps[0] ?? `Follows ${steps.length} statically observable step(s) starting from ${component.label}.`,
      steps,
      gaps: [...new Set(gaps)],
    });
  }

  // 2. Include backend Express routes or API calls not already reached from a component
  const remainingEntries = dataset.result.nodes.filter(
    (node) =>
      (node.kind === "route" && !visitedRoutesCoveredByFrontend.has(node.id)) ||
      (node.kind === "api-call" &&
        !(dataset.indexes.incomingEdgesByNodeId.get(node.id) ?? []).some(
          (e) => dataset.indexes.nodesById.get(e.sourceId)?.kind === "component",
        )),
  );

  for (const entry of remainingEntries) {
    const { areaId, areaTitle } = findAreaForNode(understanding, entry.id);
    const ghLink = buildGitHubSourceLink(dataset.repository, entry.source);
    const { stage, stageLabel } = stageMetaForNode(entry);
    const steps: UserJourneyStep[] = [
      {
        id: `step:root:${entry.id}`,
        order: 1,
        stage,
        stageLabel,
        title: entry.label,
        detail: describeNodeStep(entry),
        nodeId: entry.id,
        filePath: entry.source.path,
        line: entry.source.range.start.line,
        ...(ghLink.ok ? { githubUrl: ghLink.url } : {}),
        evidenceStatus: "confirmed",
      },
    ];
    const gaps: string[] = [];
    if (entry.kind === "route") {
      gaps.push("No confirmed frontend caller linked to this backend route in the snapshot.");
    }
    const seen = new Set<string>([entry.id]);
    const outcome = walkChainFrom(entry, steps, gaps, seen, entry.id);
    const status: UserJourney["status"] = outcome.hasUnresolved ? "unresolved" : outcome.reachedDb ? "complete" : "partial";

    journeys.push({
      id: `journey:${entry.id}`,
      areaId,
      areaTitle,
      title: `${entry.label} (${entry.kind === "route" ? "Backend Route" : "API Call"})`,
      status,
      statusLabel:
        status === "complete"
          ? "Confirmed Backend Chain"
          : status === "unresolved"
            ? "Unresolved Boundary"
            : "Partial Chain",
      entryNodeId: entry.id,
      traceTargetNodeId: entry.id,
      summary:
        entry.kind === "route"
          ? `Server-side flow starting at ${entry.label} (no frontend caller matched statically).`
          : `Outbound API call ${entry.label} with ${gaps.length > 0 ? "resolution boundaries" : "downstream trace"}.`,
      steps,
      gaps: [...new Set(gaps)],
    });
  }

  return {
    journeys,
    hasUiNavigationGraph,
    limitationSummary: hasUiNavigationGraph
      ? "Static JSX render relationships were detected between components, though runtime client-side router transitions and button click state still depend on runtime execution."
      : "No inter-screen UI click or router navigation links can be reconstructed statically from this snapshot; journeys show verified code execution and HTTP request chains only.",
  };
}
