import type { SourceReference } from "../evidence.js";
import type { ExpressExecutionStep, ExpressFacts, ExpressInstance, ExpressLayer, ExpressOrigin, ExpressRouteRegistration } from "./express.js";
import type { AnalysisIssue } from "./types.js";

export interface MountedExpressRoute {
  readonly method: string;
  readonly path: string;
  readonly mountKey: string;
  readonly registrationKey: string;
  readonly source: SourceReference;
  readonly evidence: readonly SourceReference[];
  readonly origins: readonly ExpressOrigin[];
  readonly steps: readonly ExpressExecutionStep[];
  readonly complete: boolean;
  readonly pathCertain: boolean;
}

interface DispatchFrame {
  readonly instance: ExpressInstance;
  readonly prefix: string;
  readonly before: number;
  readonly mounts: readonly SourceReference[];
}

const maxDepth = 64;
const maxProjectionVisits = 10_000;
const maxDispatchVisits = 50_000;

function joinPath(prefix: string, path: string): string {
  if (prefix === "/") return path;
  return path === "/" ? prefix : prefix + path;
}

function segments(path: string): string[] {
  return path === "/" ? [] : path.toLowerCase().slice(1).split("/");
}

/** Determine whether a use() prefix applies to every path this route can match. */
function prefixMatch(prefix: string, routePath: string): "yes" | "maybe" | "no" {
  const parts = segments(prefix);
  const routeParts = segments(routePath);
  if (parts.length > routeParts.length) return "no";
  let conditional = false;
  for (const [i, part] of parts.entries()) {
    const routePart = routeParts[i]!;
    if (part.startsWith(":")) continue;
    if (routePart.startsWith(":")) conditional = true;
    else if (part !== routePart) return "no";
  }
  return conditional ? "maybe" : "yes";
}

function overlapsRoute(earlier: ExpressRouteRegistration, prefix: string, method: string, routePath: string): boolean {
  if (earlier.method !== method && ![earlier.method, method].includes("ALL") &&
      !(method === "HEAD" && earlier.method === "GET")) return false;
  const earlierParts = segments(joinPath(prefix, earlier.path));
  const targetParts = segments(routePath);
  return earlierParts.length === targetParts.length && earlierParts.every((part, i) => {
    const target = targetParts[i]!;
    return part === target || part.startsWith(":") || target.startsWith(":");
  });
}

function accumulateStep(
  steps: ExpressExecutionStep[],
  step: ExpressExecutionStep,
  context: readonly SourceReference[],
): void {
  steps.push({ ...step, evidence: [...step.evidence, ...context] });
}

export function resolveExpress(facts: ExpressFacts): { routes: readonly MountedExpressRoute[]; issues: readonly AnalysisIssue[] } {
  const issues = [...facts.issues];
  const routes: MountedExpressRoute[] = [];
  const reached = new Set<ExpressInstance>();
  const mounted = new Set<ExpressInstance>();
  const emitted = new Set<string>();
  let projectionVisits = 0;
  let dispatchVisits = 0;

  for (const instance of facts.instances) {
    for (const layer of instance.layers) {
      if (layer.kind === "mount") mounted.add(layer.target);
    }
  }

  function issue(status: AnalysisIssue["status"], reason: string, evidence: readonly SourceReference[]) {
    const first = evidence[0];
    const key = JSON.stringify([status, reason, first?.path, first?.range.start.offset]);
    if (emitted.has(key)) return;
    emitted.add(key);
    issues.push({ layer: "express", status, reason, evidence });
  }

  function dispatchSteps(frames: readonly DispatchFrame[], route: ExpressRouteRegistration, routePath: string) {
    const steps: ExpressExecutionStep[] = [];
    let complete = route.complete;

    // Walk an earlier mount's matching prefix before resuming its parent stack.
    function visitBefore(frame: DispatchFrame, ancestors: readonly ExpressInstance[]) {
      const { instance, prefix, before, mounts } = frame;
      if (instance.dynamicRegistration || instance.customMatching) complete = false;
      for (let i = 0; i < before; i += 1) {
        if (dispatchVisits >= maxDispatchVisits) {
          complete = false;
          issue("skipped", "Express middleware traversal reached the analysis limit.", route.evidence);
          return;
        }
        dispatchVisits += 1;
        const layer = instance.layers[i]!;
        if (layer.kind === "route") {
          if (overlapsRoute(layer, prefix, route.method, routePath)) {
            complete = false;
            issue("ambiguous", "An earlier overlapping Express route can handle the request before this route.",
              [...layer.evidence, route.source]);
          }
          continue;
        }
        const effectivePrefix = joinPath(prefix, layer.path);
        const match = prefixMatch(effectivePrefix, routePath);
        if (match === "no") continue;
        if (match === "maybe") {
          complete = false;
          issue("ambiguous", "Middleware applicability depends on the route parameter value.", [...layer.evidence, route.source]);
          continue;
        }
        const evidence = [...mounts, ...layer.evidence];
        if (layer.kind === "mount") {
          if (ancestors.includes(layer.target) || ancestors.length >= maxDepth) {
            complete = false;
            issue("unsupported", "An earlier Express mount is cyclic or exceeds the supported nesting depth.", evidence);
            continue;
          }
          visitBefore({ instance: layer.target, prefix: effectivePrefix, before: layer.target.layers.length, mounts: evidence },
            [...ancestors, layer.target]);
        } else {
          if (!layer.complete) complete = false;
          accumulateStep(steps, layer.step, evidence);
        }
      }
    }

    const ancestors: ExpressInstance[] = [];
    for (const frame of frames) {
      ancestors.push(frame.instance);
      visitBefore(frame, ancestors);
    }
    const trail = frames.at(-1)?.mounts ?? [];
    for (const step of route.steps) accumulateStep(steps, step, [...trail, ...route.evidence]);
    return { steps, complete };
  }

  function project(
    root: ExpressInstance,
    instance: ExpressInstance,
    prefix: string,
    mountTrail: readonly string[],
    mountEvidence: readonly SourceReference[],
    frames: readonly DispatchFrame[],
  ) {
    reached.add(instance);
    if (frames.length >= maxDepth || frames.some((frame) => frame.instance === instance)) {
      issue("unsupported", "Express mounts are cyclic or exceed the supported nesting depth.", [instance.source, ...mountEvidence]);
      return;
    }
    for (const [i, layer] of instance.layers.entries()) {
      if (projectionVisits >= maxProjectionVisits) {
        issue("skipped", "Express route expansion reached the analysis limit.", [root.source]);
        return;
      }
      projectionVisits += 1;
      if (layer.kind === "middleware") continue;
      const path = joinPath(prefix, layer.path);
      const next = [...frames, { instance, prefix, before: i, mounts: mountEvidence }];
      if (layer.kind === "mount") {
        project(root, layer.target, path, [...mountTrail, layer.key], [...mountEvidence, ...layer.evidence], next);
      } else {
        const { steps, complete } = dispatchSteps(next, layer, path);
        routes.push({
          method: layer.method, path, mountKey: JSON.stringify([root.key, ...mountTrail]),
          registrationKey: layer.key, source: layer.source, evidence: [layer.source, ...mountEvidence, ...layer.evidence],
          origins: root.origins, steps, complete, pathCertain: next.every((part) => !part.instance.customMatching),
        });
      }
    }
  }

  for (const root of facts.instances) {
    // An Express application may be exported and started elsewhere. Its declared routes
    // are still inspectable, but no HTTP origin is inferred without a visible listener.
    if (root.kind === "app" && (!mounted.has(root) || root.listens)) project(root, root, "/", [], [], []);
  }
  for (const instance of facts.instances) {
    if (!reached.has(instance) && instance.layers.some((layer: ExpressLayer) => layer.kind === "route" || layer.kind === "mount")) {
      issue("unresolved", "An Express router or sub-application has no resolvable mount on an application.", [instance.source]);
    }
  }

  return { routes, issues };
}
