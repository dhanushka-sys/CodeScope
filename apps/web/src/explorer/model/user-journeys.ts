import type { ExpressRouteChain, GraphEdge, GraphNode, SourceReference } from "@codescope/analysis-engine";
import type { ExplorerDataset } from "../data/types";
import { classifyEdgeVisualStatus } from "./graph-projection";
import type { ProjectUnderstandingModel } from "./project-understanding";
import { buildGitHubSourceLink } from "./source-links";

export type JourneyStepStage = "ui" | "event" | "api-call" | "route" | "middleware" | "backend" | "database" | "gap";
export type JourneyEvidenceStatus = "confirmed" | "candidate" | "ambiguous" | "unresolved" | "inferred";

export interface UserJourneyStep {
  readonly id: string;
  readonly order: number;
  readonly stage: JourneyStepStage;
  readonly stageLabel: string;
  readonly title: string;
  readonly detail: string;
  readonly nodeId?: string;
  readonly edgeId?: string;
  readonly evidence?: readonly SourceReference[];
  readonly filePath?: string;
  readonly line?: number;
  readonly githubUrl?: string;
  readonly evidenceStatus: JourneyEvidenceStatus;
}

export interface UserJourney {
  readonly id: string;
  readonly areaId: string;
  readonly areaIds: readonly string[];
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
  readonly areas: readonly { readonly id: string; readonly title: string; readonly count: number }[];
  readonly hasUiNavigationGraph: boolean;
  readonly limitationSummary: string;
}

export function filterUserJourneys(catalog: UserJourneyCatalog, areaId: string, query: string): readonly UserJourney[] {
  const terms = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  return catalog.journeys.filter((journey) => {
    if (areaId !== "all" && !journey.areaIds.includes(areaId)) return false;
    if (!terms.length) return true;
    const searchable = [journey.title, journey.areaTitle,
      ...journey.steps.flatMap((step) => [step.title, step.filePath, step.detail, ...step.evidence?.map(({ path }) => path) ?? []]),
      ...catalog.areas.filter((area) => journey.areaIds.includes(area.id)).map((area) => area.title),
    ].join(" ").toLowerCase();
    return terms.every((term) => searchable.includes(term));
  });
}

function stageMetaForNode(node: GraphNode): { stage: JourneyStepStage; stageLabel: string } {
  switch (node.kind) {
    case "event-hook":
      return { stage: "event", stageLabel: "OpenClaw Lifecycle Event" };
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
      return { stage: "backend", stageLabel: "Local Function" };
    case "prisma-model":
      return { stage: "database", stageLabel: "Database Model" };
    default:
      return { stage: "backend", stageLabel: "Module" };
  }
}

function describeNodeStep(node: GraphNode): string {
  switch (node.kind) {
    case "event-hook":
      return `OpenClaw registers the "${node.eventName}" lifecycle event in ${node.source.path}.`;
    case "component":
      return `Component defined in ${node.source.path}.`;
    case "api-call":
      return `Request expression for ${node.method ?? "HTTP"} ${node.destination ?? "(dynamic destination)"}.`;
    case "route":
      return `Matches Express route ${node.method} ${node.routePath}.`;
    case "middleware":
      return `Passes through Express middleware "${node.label}".`;
    case "handler":
      return `Registers "${node.label}" as a route handler.`;
    case "service":
      return `Local callable "${node.label}".`;
    case "prisma-model":
      return `Prisma model defined in ${node.source.path}.`;
    default:
      return `Source symbol "${node.label}".`;
  }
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
  const areasByNode = new Map<string, { areaId: string; areaTitle: string }[]>();
  const generalArea = { areaId: "area:general", areaTitle: "Application Core" };
  for (const area of understanding.applicationMap.areas) {
    const info = { areaId: area.id, areaTitle: area.title };
    for (const id of area.allNodeIds) {
      const areas = areasByNode.get(id) ?? [];
      areas.push(info);
      areasByNode.set(id, areas);
    }
  }
  function journeyAreas(nodeId: string) {
    const areas = areasByNode.get(nodeId) ?? [generalArea];
    return { ...areas[0]!, areaIds: areas.map(({ areaId }) => areaId) };
  }
  const hasUiNavigationGraph = dataset.result.edges.some(
    (edge) => edge.relationship === "renders" && edge.resolution === "resolved",
  );

  const coveredEntries = new Set<string>();
  const components = dataset.result.nodes.filter((n) => n.kind === "component");

  function walkChainFrom(
    startNode: GraphNode,
    steps: UserJourneyStep[],
    gaps: string[],
    seen: Set<string>,
    traceTarget?: string,
    depth = 0,
  ): { reachedDb: boolean; reachedRoute: boolean; hasUnresolved: boolean; traceTarget?: string } {
    let reachedDb = startNode.kind === "prisma-model";
    let reachedRoute = startNode.kind === "route";
    let hasUnresolved = false;
    let resolvedTraceTarget =
      traceTarget ?? (startNode.kind === "api-call" || startNode.kind === "route" ? startNode.id : undefined);
    if (depth >= 48 || steps.length >= 300) {
      gaps.push("Flow display reached its traversal limit. Inspect the graph for additional evidence.");
      return { reachedDb, reachedRoute, hasUnresolved: true, traceTarget: resolvedTraceTarget };
    }

    const unresolvedList = dataset.indexes.unresolvedBySourceId.get(startNode.id) ?? [];
    for (const unresolved of unresolvedList) {
      if (steps.length >= 300) break;
      hasUnresolved = true;
      gaps.push(unresolved.explanation);
      const proof = unresolved.evidence[1] ?? unresolved.evidence[0] ?? startNode.source;
      const ghLink = buildGitHubSourceLink(dataset.repository, proof);
      steps.push({
        id: `gap:${startNode.id}:${steps.length}`,
        order: steps.length + 1,
        stage: "gap",
        stageLabel: "Unresolved Boundary",
        title: `Stopped at unresolved ${unresolved.relationship}`,
        detail: unresolved.explanation,
        nodeId: startNode.id,
        filePath: proof.path,
        line: proof.range.start.line,
        ...(ghLink.ok ? { githubUrl: ghLink.url } : {}),
        evidence: unresolved.evidence,
        evidenceStatus: "unresolved",
      });
    }

    const outgoing = (dataset.indexes.outgoingEdgesByNodeId.get(startNode.id) ?? []).filter(
      (edge) => edge.relationship !== "imports" && edge.relationship !== "relates",
    );

    const dispatch = dataset.indexes.expressRoutesById.get(startNode.id);
    const items: (GraphEdge | ExpressRouteChain["steps"][number])[] = [];
    const included = new Set<string>();
    for (const step of dispatch?.steps ?? []) {
      if (!step.nodeId) items.push(step);
      else {
        const edge = outgoing.find(({ targetId }) => targetId === step.nodeId);
        if (edge && !included.has(edge.id)) {
          items.push(edge);
          included.add(edge.id);
        }
      }
    }
    items.push(...outgoing.filter(({ id }) => !included.has(id)));
    for (const item of items) {
      if (steps.length >= 300) {
        gaps.push("Flow display reached its traversal limit. Inspect the graph for additional evidence.");
        hasUnresolved = true;
        break;
      }
      if (!("relationship" in item)) {
        const resolved = item.resolution === "resolved" || item.resolution === undefined && dispatch?.complete;
        const proof = item.evidence[0] ?? startNode.source;
        const ghLink = buildGitHubSourceLink(dataset.repository, proof);
        const detail = resolved ? "Express registers this middleware factory." : "Express registers this callback, but its implementation could not be resolved.";
        if (!resolved) {
          hasUnresolved = true;
          gaps.push(`${item.label}: ${detail}`);
        }
        steps.push({ id: `dispatch:${startNode.id}:${steps.length}`, order: steps.length + 1,
          stage: item.kind === "middleware" ? "middleware" : "backend",
          stageLabel: item.kind === "middleware" ? "Middleware" : "Route Handler", title: item.label, detail,
          evidenceStatus: resolved ? "confirmed" : "unresolved", evidence: item.evidence,
          filePath: proof.path, line: proof.range.start.line, ...(ghLink.ok ? { githubUrl: ghLink.url } : {}) });
        continue;
      }
      const edge = item;
      const target = dataset.indexes.nodesById.get(edge.targetId);
      if (!target) continue;

      const visualStatus = classifyEdgeVisualStatus(edge);
      if (visualStatus === "confirmed" && seen.has(target.id)) continue;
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
          edgeId: edge.id,
          evidence: edge.evidence,
          filePath: target.source.path,
          line: target.source.range.start.line,
          ...(ghLink.ok ? { githubUrl: ghLink.url } : {}),
          evidenceStatus: visualStatus,
        });
        continue;
      }

      if (target.kind === "route" || target.kind === "api-call") coveredEntries.add(target.id);
      if (target.kind === "route") {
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
        detail: edge.explanation,
        nodeId: target.id,
        edgeId: edge.id,
        evidence: edge.evidence,
        filePath: target.source.path,
        line: target.source.range.start.line,
        ...(ghLink.ok ? { githubUrl: ghLink.url } : {}),
        evidenceStatus: "confirmed",
      });

      const sub = walkChainFrom(target, steps, gaps, seen, resolvedTraceTarget, depth + 1);
      if (sub.reachedDb) reachedDb = true;
      if (sub.reachedRoute) reachedRoute = true;
      if (sub.hasUnresolved) hasUnresolved = true;
      if (sub.traceTarget && !resolvedTraceTarget) resolvedTraceTarget = sub.traceTarget;
    }

    return { reachedDb, reachedRoute, hasUnresolved, traceTarget: resolvedTraceTarget };
  }

  // 1. Start from every Frontend component entrypoint
  for (const component of components) {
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
      gaps.push("No statically linked API request or component render was found for this component.");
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
      ...journeyAreas(component.id),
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
  const remainingEntries = dataset.result.nodes.filter((node) =>
    node.kind === "event-hook" || node.kind === "api-call" || node.kind === "route")
    .sort((a, b) => Number(a.kind === "route") - Number(b.kind === "route"));

  for (const entry of remainingEntries) {
    if (coveredEntries.has(entry.id)) continue;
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
      ...journeyAreas(entry.id),
      title: entry.kind === "event-hook" ? `${entry.eventName} Event Flow` :
        `${entry.label} (${entry.kind === "route" ? "Backend Route" : "API Call"})`,
      status,
      statusLabel:
        status === "complete"
          ? "Confirmed Backend Chain"
          : status === "unresolved"
            ? "Unresolved Boundary"
            : "Partial Chain",
      entryNodeId: entry.id,
      ...(entry.kind === "event-hook" ? {} : { traceTargetNodeId: entry.id }),
      summary:
        entry.kind === "event-hook"
          ? `Static callback flow starting at the OpenClaw "${entry.eventName}" lifecycle event.`
          : entry.kind === "route"
          ? `Server-side flow starting at ${entry.label} (no frontend caller matched statically).`
          : `Outbound API call ${entry.label} with ${gaps.length > 0 ? "resolution boundaries" : "downstream trace"}.`,
      steps,
      gaps: [...new Set(gaps)],
    });
  }

  return {
    journeys,
    areas: [...new Map([...understanding.applicationMap.areas.map(({ id, title }) => [id, title] as const),
      [generalArea.areaId, generalArea.areaTitle] as const])].flatMap(([id, title]) => {
      const count = journeys.filter((journey) => journey.areaIds.includes(id)).length;
      return count ? [{ id, title, count }] : [];
    }),
    hasUiNavigationGraph,
    limitationSummary: dataset.result.nodes.some((node) => node.kind === "event-hook")
      ? "OpenClaw lifecycle registrations and statically resolved local callbacks are shown. Runtime event delivery and external SDK behavior are not executed."
      : hasUiNavigationGraph
        ? "Component render links were detected. Runtime router navigation is outside the scan."
        : "These flows show static code links. Runtime router navigation is outside the scan.",
  };
}
