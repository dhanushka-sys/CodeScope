import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  AnalysisResult,
  GraphEdge,
  GraphNode,
  RepositoryRevision,
  SourceReference,
} from "@codescope/analysis-engine";
import type { CliAnalysisEnvelope } from "../../src/explorer/data/types";

export const COMMIT_SHA = "4d79b991d3ed33b49ddba6e765de56a23b57e81d";
export const REPO_ID = "github:85421";

export const SAMPLE_REPOSITORY: RepositoryRevision = {
  id: REPO_ID,
  owner: "codescope-fixtures",
  name: "products",
  commitSha: COMMIT_SHA,
};

export function loadControlledFixtureEnvelope(): CliAnalysisEnvelope {
  const samplePath = join(__dirname, "../../../public/samples/next-express-prisma.json");
  return JSON.parse(readFileSync(samplePath, "utf8")) as CliAnalysisEnvelope;
}

export function makeRef(
  path: string,
  startLine = 1,
  startCol = 1,
  endLine = startLine,
  endCol = startCol + 10,
  overrides: Partial<SourceReference> = {},
): SourceReference {
  const startOffset = (startLine - 1) * 20 + (startCol - 1);
  const endOffset = (endLine - 1) * 20 + (endCol - 1);
  return {
    repositoryId: REPO_ID,
    commitSha: COMMIT_SHA,
    fileId: `file:${path}`,
    path,
    range: {
      start: { offset: startOffset, line: startLine, column: startCol },
      end: { offset: endOffset, line: endLine, column: endCol },
    },
    ...overrides,
  };
}

export function makeNode(id: string, kind: GraphNode["kind"], label: string, path: string, line = 1): GraphNode {
  const source = makeRef(path, line, 1, line, 20);
  switch (kind) {
    case "file":
      return { id, kind, label, source };
    case "component":
    case "service":
    case "handler":
    case "middleware":
      return { id, kind, label, source, symbol: label };
    case "event-hook":
      return { id, kind, label, source, eventName: label, registrationKey: `${path}:${line}` };
    case "route":
      return {
        id,
        kind,
        label,
        source,
        method: "GET",
        routePath: "/api/items",
        mountContext: '["app"]',
        registrationKey: `["app","get:/api/items",1]`,
      };
    case "api-call":
      return {
        id,
        kind,
        label,
        source,
        enclosingSymbol: "Page",
        callKey: "fetch:1",
        method: "GET",
        destination: "http://127.0.0.1:4100/api/items",
      };
    case "prisma-model":
      return {
        id,
        kind,
        label,
        source,
        modelName: label,
      };
  }
}

export function makeEdge(
  id: string,
  sourceNode: GraphNode,
  targetNode: GraphNode,
  relationship: GraphEdge["relationship"],
  options:
    | { resolution: "resolved"; confidence: "high"; explanation?: string }
    | {
        resolution: "candidate";
        confidence: "medium" | "low";
        candidateReason?: "multiple-route-matches" | "incomplete-dispatch";
        explanation?: string;
      } = { resolution: "resolved", confidence: "high" },
): GraphEdge {
  const base = {
    id,
    sourceId: sourceNode.id,
    targetId: targetNode.id,
    commitSha: COMMIT_SHA,
    relationship,
    evidence: [sourceNode.source, targetNode.source] as const,
    explanation: options.explanation ?? `${sourceNode.label} ${relationship} ${targetNode.label}`,
  };
  if (options.resolution === "resolved") {
    return { ...base, resolution: "resolved", confidence: "high" };
  }
  return {
    ...base,
    resolution: "candidate",
    confidence: options.confidence,
    ...(options.candidateReason === undefined ? {} : { candidateReason: options.candidateReason }),
  };
}

export function emptyIssueCounts(): AnalysisResult["coverage"]["issueCounts"] {
  const zero = () => ({ unsupported: 0, skipped: 0, ambiguous: 0, unresolved: 0 });
  return {
    index: zero(),
    frontend: zero(),
    express: zero(),
    prisma: zero(),
    connections: zero(),
  };
}
