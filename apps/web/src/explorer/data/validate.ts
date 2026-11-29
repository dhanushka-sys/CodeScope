import type {
  AnalysisIssue,
  AnalysisIssueStatus,
  AnalysisLayer,
  AnalysisResult,
  ArchiveMetrics,
  CandidateReason,
  EdgeRelationship,
  ExpressRouteChain,
  GraphEdge,
  GraphNode,
  RepositoryProjectProfile,
  RepositoryRevision,
  SourcePosition,
  SourceReference,
  UnresolvedConnection,
} from "@codescope/analysis-engine";
import type {
  AnalysisPayloadFormat,
  CliFileInventoryEntry,
  CliRepositoryMetadata,
} from "./types";

export type ValidationErrorCode =
  | "INVALID_JSON"
  | "FILE_TOO_LARGE"
  | "INVALID_SCHEMA"
  | "INVALID_REPOSITORY"
  | "INVALID_NODE"
  | "INVALID_EDGE"
  | "INVALID_STATUS"
  | "MIXED_COMMIT"
  | "INVALID_COVERAGE";

export class AnalysisValidationError extends Error {
  constructor(
    readonly code: ValidationErrorCode,
    message: string,
    readonly path?: string,
    options?: ErrorOptions,
  ) {
    super(path ? `${message} (${path})` : message, options);
    this.name = "AnalysisValidationError";
  }
}

export interface ValidatedAnalysisPayload {
  readonly format: AnalysisPayloadFormat;
  readonly repository: CliRepositoryMetadata;
  readonly archiveMetrics?: ArchiveMetrics;
  readonly files?: readonly CliFileInventoryEntry[];
  readonly projectProfile?: RepositoryProjectProfile;
  readonly analysis: AnalysisResult;
}

const VALID_LAYERS: readonly AnalysisLayer[] = ["index", "frontend", "express", "prisma", "connections"];
const VALID_ISSUE_STATUSES: readonly AnalysisIssueStatus[] = ["unsupported", "skipped", "ambiguous", "unresolved"];
const VALID_NODE_KINDS: readonly GraphNode["kind"][] = [
  "file",
  "component",
  "route",
  "api-call",
  "service",
  "handler",
  "middleware",
  "event-hook",
  "prisma-model",
];
const VALID_RELATIONSHIPS: readonly EdgeRelationship[] = [
  "imports",
  "renders",
  "calls",
  "handles",
  "uses-middleware",
  "queries",
  "relates",
];
const VALID_CANDIDATE_REASONS: readonly CandidateReason[] = [
  "multiple-route-matches",
  "incomplete-dispatch",
  "conditional-origin",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fail(code: ValidationErrorCode, message: string, path?: string): never {
  throw new AnalysisValidationError(code, message, path);
}

function requireRecord(value: unknown, code: ValidationErrorCode, message: string, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(code, message, path);
  return value;
}

function requireArray(value: unknown, code: ValidationErrorCode, message: string, path: string): readonly unknown[] {
  if (!Array.isArray(value)) fail(code, message, path);
  return value;
}

function requireString(value: unknown, code: ValidationErrorCode, label: string, path: string, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && value.length === 0)) {
    fail(code, `${label} must be a ${allowEmpty ? "string" : "non-empty string"}.`, path);
  }
  return value;
}

function requireBoolean(value: unknown, code: ValidationErrorCode, label: string, path: string): boolean {
  if (typeof value !== "boolean") {
    fail(code, `${label} must be a boolean.`, path);
  }
  return value;
}

function requireNonEmptyTrimmedString(value: unknown, code: ValidationErrorCode, label: string, path: string): string {
  const str = requireString(value, code, label, path);
  if (!str.trim()) fail(code, `${label} must not be blank.`, path);
  return str;
}

function requireSafeInt(value: unknown, min: number, code: ValidationErrorCode, label: string, path: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min) {
    fail(code, `${label} must be an integer >= ${min}.`, path);
  }
  return value;
}

function isNormalizedRepositoryPath(path: string): boolean {
  if (path.length === 0) return false;
  return !path.split("/").some((segment) =>
    // oxlint-disable-next-line no-control-regex -- reject control characters in repository paths
    !segment || segment === "." || segment === ".." || /[\\:\u0000-\u001f\u007f]/.test(segment),
  );
}

function requireRepositoryPath(value: unknown, code: ValidationErrorCode, path: string): string {
  const filePath = requireString(value, code, "File path", path);
  if (!isNormalizedRepositoryPath(filePath)) {
    fail(code, "File path must be normalized and repository-relative.", path);
  }
  return filePath;
}

function validateRepositoryId(id: string, path: string): string {
  if (!/^github:(?:[1-9]\d*|[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+)$/.test(id)) {
    fail("INVALID_REPOSITORY", "Repository ID must be a canonical GitHub repository key.", path);
  }
  return id;
}

function validateRepositoryRevision(value: unknown, path: string): RepositoryRevision {
  const record = requireRecord(value, "INVALID_REPOSITORY", "Repository metadata must be an object.", path);
  const id = validateRepositoryId(requireString(record.id, "INVALID_REPOSITORY", "Repository ID", `${path}.id`), `${path}.id`);
  const owner = requireString(record.owner, "INVALID_REPOSITORY", "Repository owner", `${path}.owner`);
  const name = requireString(record.name, "INVALID_REPOSITORY", "Repository name", `${path}.name`);
  const commitSha = requireString(record.commitSha, "INVALID_REPOSITORY", "Commit SHA", `${path}.commitSha`);

  if (!/^[A-Za-z0-9-]+$/.test(owner)) {
    fail("INVALID_REPOSITORY", "Repository owner contains unsupported characters.", `${path}.owner`);
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(name) || name === "." || name === "..") {
    fail("INVALID_REPOSITORY", "Repository name is invalid.", `${path}.name`);
  }
  if (!/^[a-f0-9]{40}$/i.test(commitSha)) {
    fail("INVALID_REPOSITORY", "Repository commitSha must be a full 40-character hexadecimal SHA.", `${path}.commitSha`);
  }

  return { id, owner, name, commitSha: commitSha.toLowerCase() };
}

function validateSourcePosition(value: unknown, path: string): SourcePosition {
  const record = requireRecord(value, "INVALID_SCHEMA", "Source position must be an object.", path);
  return {
    offset: requireSafeInt(record.offset, 0, "INVALID_SCHEMA", "Source offset", `${path}.offset`),
    line: requireSafeInt(record.line, 1, "INVALID_SCHEMA", "Source line", `${path}.line`),
    column: requireSafeInt(record.column, 1, "INVALID_SCHEMA", "Source column", `${path}.column`),
  };
}

function validateSourceReference(value: unknown, repository: RepositoryRevision, path: string): SourceReference {
  const record = requireRecord(value, "INVALID_SCHEMA", "Source reference must be an object.", path);
  const repositoryId = requireString(record.repositoryId, "MIXED_COMMIT", "Source reference repositoryId", `${path}.repositoryId`);
  const commitSha = requireString(record.commitSha, "MIXED_COMMIT", "Source reference commitSha", `${path}.commitSha`);
  if (repositoryId !== repository.id) {
    fail("MIXED_COMMIT", `Source reference repositoryId "${repositoryId}" does not match "${repository.id}".`, `${path}.repositoryId`);
  }
  if (!/^[a-f0-9]{40}$/i.test(commitSha) || commitSha.toLowerCase() !== repository.commitSha) {
    fail("MIXED_COMMIT", `Source reference commitSha "${commitSha}" does not match pinned commit "${repository.commitSha}".`, `${path}.commitSha`);
  }

  const fileId = requireString(record.fileId, "INVALID_SCHEMA", "Source reference fileId", `${path}.fileId`);
  const filePath = requireRepositoryPath(record.path, "INVALID_SCHEMA", `${path}.path`);
  const rangeRecord = requireRecord(record.range, "INVALID_SCHEMA", "Source range must be an object.", `${path}.range`);
  const start = validateSourcePosition(rangeRecord.start, `${path}.range.start`);
  const end = validateSourcePosition(rangeRecord.end, `${path}.range.end`);

  if (end.offset < start.offset) {
    fail("INVALID_SCHEMA", "Source range end offset must be >= start offset.", `${path}.range`);
  }
  if (end.line < start.line || (end.line === start.line && end.column < start.column)) {
    fail("INVALID_SCHEMA", "Source range end line/column must not precede start line/column.", `${path}.range`);
  }

  return {
    repositoryId,
    commitSha: commitSha.toLowerCase(),
    fileId,
    path: filePath,
    range: { start, end },
  };
}

function validateEvidenceArray(
  value: unknown,
  repository: RepositoryRevision,
  path: string,
  requireNonEmpty: boolean,
): SourceReference[] {
  const list = requireArray(value, "INVALID_SCHEMA", "Evidence must be an array.", path);
  if (requireNonEmpty && list.length === 0) {
    fail("INVALID_SCHEMA", "Evidence array must contain at least one source reference.", path);
  }
  return list.map((item, idx) => validateSourceReference(item, repository, `${path}[${idx}]`));
}

function validateNode(value: unknown, repository: RepositoryRevision, seenIds: Set<string>, path: string): GraphNode {
  const record = requireRecord(value, "INVALID_NODE", "Graph node must be an object.", path);
  const id = requireNonEmptyTrimmedString(record.id, "INVALID_NODE", "Node ID", `${path}.id`);
  if (seenIds.has(id)) {
    fail("INVALID_NODE", `Duplicate graph node ID "${id}".`, `${path}.id`);
  }
  seenIds.add(id);

  const label = requireNonEmptyTrimmedString(record.label, "INVALID_NODE", "Node label", `${path}.label`);
  const source = validateSourceReference(record.source, repository, `${path}.source`);
  const kind = requireString(record.kind, "INVALID_NODE", "Node kind", `${path}.kind`) as GraphNode["kind"];
  if (!VALID_NODE_KINDS.includes(kind)) {
    fail("INVALID_NODE", `Unsupported graph node kind "${kind}".`, `${path}.kind`);
  }

  switch (kind) {
    case "file":
      return { id, kind, label, source };
    case "component":
    case "service":
    case "handler":
    case "middleware": {
      const symbol = requireString(record.symbol, "INVALID_NODE", "Node symbol", `${path}.symbol`);
      return { id, kind, label, source, symbol };
    }
    case "event-hook":
      return {
        id,
        kind,
        label,
        source,
        eventName: requireNonEmptyTrimmedString(record.eventName, "INVALID_NODE", "Event name", `${path}.eventName`),
        registrationKey: requireNonEmptyTrimmedString(record.registrationKey, "INVALID_NODE", "Event registration key", `${path}.registrationKey`),
      };
    case "route": {
      const method = requireString(record.method, "INVALID_NODE", "Route method", `${path}.method`);
      const routePath = requireString(record.routePath, "INVALID_NODE", "Route path", `${path}.routePath`);
      const mountContext = requireString(record.mountContext, "INVALID_NODE", "Mount context", `${path}.mountContext`);
      const registrationKey = requireString(record.registrationKey, "INVALID_NODE", "Registration key", `${path}.registrationKey`);
      return { id, kind, label, source, method, routePath, mountContext, registrationKey };
    }
    case "api-call": {
      const enclosingSymbol = requireString(record.enclosingSymbol, "INVALID_NODE", "Enclosing symbol", `${path}.enclosingSymbol`);
      const callKey = requireString(record.callKey, "INVALID_NODE", "Call key", `${path}.callKey`);
      if (record.method !== null && typeof record.method !== "string") {
        fail("INVALID_NODE", "API call method must be a string or null.", `${path}.method`);
      }
      if (record.destination !== null && typeof record.destination !== "string") {
        fail("INVALID_NODE", "API call destination must be a string or null.", `${path}.destination`);
      }
      return {
        id,
        kind,
        label,
        source,
        enclosingSymbol,
        callKey,
        method: record.method,
        destination: record.destination,
      };
    }
    case "prisma-model": {
      const modelName = requireString(record.modelName, "INVALID_NODE", "Prisma modelName", `${path}.modelName`);
      if (record.mappedTable !== undefined && typeof record.mappedTable !== "string") {
        fail("INVALID_NODE", "Prisma mappedTable must be a string when present.", `${path}.mappedTable`);
      }
      let schemaFields: Extract<GraphNode, { kind: "prisma-model" }>["schemaFields"];
      if (record.schemaFields !== undefined) {
        schemaFields = requireArray(record.schemaFields, "INVALID_NODE", "Prisma schemaFields must be an array.", `${path}.schemaFields`)
          .map((item, index) => {
            const fieldPath = `${path}.schemaFields[${index}]`;
            const field = requireRecord(item, "INVALID_NODE", "Prisma schema field must be an object.", fieldPath);
            return {
              name: requireString(field.name, "INVALID_NODE", "Prisma field name", `${fieldPath}.name`),
              type: requireString(field.type, "INVALID_NODE", "Prisma field type", `${fieldPath}.type`),
              optional: requireBoolean(field.optional, "INVALID_NODE", "Prisma field optional", `${fieldPath}.optional`),
              list: requireBoolean(field.list, "INVALID_NODE", "Prisma field list", `${fieldPath}.list`),
              isId: requireBoolean(field.isId, "INVALID_NODE", "Prisma field isId", `${fieldPath}.isId`),
              isUnique: requireBoolean(field.isUnique, "INVALID_NODE", "Prisma field isUnique", `${fieldPath}.isUnique`),
              isRelation: requireBoolean(field.isRelation, "INVALID_NODE", "Prisma field isRelation", `${fieldPath}.isRelation`),
              ignored: requireBoolean(field.ignored, "INVALID_NODE", "Prisma field ignored", `${fieldPath}.ignored`),
              ...(field.relationModel === undefined ? {} : {
                relationModel: requireString(field.relationModel, "INVALID_NODE", "Prisma relationModel", `${fieldPath}.relationModel`),
              }),
              source: validateSourceReference(field.source, repository, `${fieldPath}.source`),
            };
          });
      }
      return {
        id,
        kind,
        label,
        source,
        modelName,
        ...(record.mappedTable === undefined ? {} : { mappedTable: record.mappedTable }),
        ...(schemaFields === undefined ? {} : { schemaFields }),
      };
    }
  }
}

function validateEdge(
  value: unknown,
  repository: RepositoryRevision,
  nodesById: ReadonlyMap<string, GraphNode>,
  seenEdgeIds: Set<string>,
  path: string,
): GraphEdge {
  const record = requireRecord(value, "INVALID_EDGE", "Graph edge must be an object.", path);
  const id = requireNonEmptyTrimmedString(record.id, "INVALID_EDGE", "Edge ID", `${path}.id`);
  if (seenEdgeIds.has(id)) {
    fail("INVALID_EDGE", `Duplicate graph edge ID "${id}".`, `${path}.id`);
  }
  seenEdgeIds.add(id);

  const sourceId = requireNonEmptyTrimmedString(record.sourceId, "INVALID_EDGE", "Edge sourceId", `${path}.sourceId`);
  const targetId = requireNonEmptyTrimmedString(record.targetId, "INVALID_EDGE", "Edge targetId", `${path}.targetId`);
  const source = nodesById.get(sourceId);
  const target = nodesById.get(targetId);
  if (!source) {
    fail("INVALID_EDGE", `Edge sourceId "${sourceId}" does not reference any graph node.`, `${path}.sourceId`);
  }
  if (!target) {
    fail("INVALID_EDGE", `Edge targetId "${targetId}" does not reference any graph node.`, `${path}.targetId`);
  }

  const commitSha = requireString(record.commitSha, "MIXED_COMMIT", "Edge commitSha", `${path}.commitSha`);
  if (!/^[a-f0-9]{40}$/i.test(commitSha) || commitSha.toLowerCase() !== repository.commitSha) {
    fail("MIXED_COMMIT", `Edge commitSha "${commitSha}" does not match pinned commit "${repository.commitSha}".`, `${path}.commitSha`);
  }

  const relationship = requireString(record.relationship, "INVALID_EDGE", "Edge relationship", `${path}.relationship`) as EdgeRelationship;
  if (!VALID_RELATIONSHIPS.includes(relationship)) {
    fail("INVALID_EDGE", `Unsupported edge relationship "${relationship}".`, `${path}.relationship`);
  }

  const explanation = requireNonEmptyTrimmedString(record.explanation, "INVALID_EDGE", "Edge explanation", `${path}.explanation`);
  const evidence = validateEvidenceArray(record.evidence, repository, `${path}.evidence`, true);
  for (const node of [source, target]) {
    if (!evidence.some(ref => ref.fileId === node.source.fileId && ref.path === node.source.path)) {
      fail("INVALID_EDGE", "Edge evidence must include both endpoint files.", `${path}.evidence`);
    }
  }
  const [firstEvidence, ...restEvidence] = evidence;
  if (!firstEvidence) {
    fail("INVALID_EDGE", "Graph edge requires at least one source reference.", `${path}.evidence`);
  }

  const resolution = requireString(record.resolution, "INVALID_STATUS", "Edge resolution", `${path}.resolution`);
  const confidence = requireString(record.confidence, "INVALID_STATUS", "Edge confidence", `${path}.confidence`);
  const rawCandidateReason = record.candidateReason;

  if (resolution === "resolved") {
    if (confidence !== "high") {
      fail("INVALID_STATUS", `Resolved edge must have confidence "high", received "${confidence}".`, `${path}.confidence`);
    }
    if (rawCandidateReason !== undefined) {
      fail("INVALID_STATUS", "Resolved edge must not specify candidateReason.", `${path}.candidateReason`);
    }
    return {
      id,
      sourceId,
      targetId,
      commitSha: commitSha.toLowerCase(),
      relationship,
      explanation,
      evidence: [firstEvidence, ...restEvidence],
      resolution: "resolved",
      confidence: "high",
    };
  }

  if (resolution === "candidate") {
    if (confidence !== "medium" && confidence !== "low") {
      fail("INVALID_STATUS", `Candidate edge must have confidence "medium" or "low", received "${confidence}".`, `${path}.confidence`);
    }
    if (rawCandidateReason !== undefined) {
      if (typeof rawCandidateReason !== "string" || !VALID_CANDIDATE_REASONS.includes(rawCandidateReason as CandidateReason)) {
        fail("INVALID_STATUS", `Unsupported candidateReason "${String(rawCandidateReason)}".`, `${path}.candidateReason`);
      }
    }
    return {
      id,
      sourceId,
      targetId,
      commitSha: commitSha.toLowerCase(),
      relationship,
      explanation,
      evidence: [firstEvidence, ...restEvidence],
      resolution: "candidate",
      confidence,
      ...(rawCandidateReason === undefined ? {} : { candidateReason: rawCandidateReason as CandidateReason }),
    };
  }

  fail("INVALID_STATUS", `Unsupported edge resolution "${resolution}".`, `${path}.resolution`);
}

function validateUnresolved(
  value: unknown,
  repository: RepositoryRevision,
  nodeIds: ReadonlySet<string>,
  path: string,
): UnresolvedConnection {
  const record = requireRecord(value, "INVALID_EDGE", "Unresolved connection must be an object.", path);
  const sourceId = requireNonEmptyTrimmedString(record.sourceId, "INVALID_EDGE", "Unresolved sourceId", `${path}.sourceId`);
  if (!nodeIds.has(sourceId)) {
    fail("INVALID_EDGE", `Unresolved connection sourceId "${sourceId}" does not reference any graph node.`, `${path}.sourceId`);
  }
  const relationship = requireString(record.relationship, "INVALID_EDGE", "Unresolved relationship", `${path}.relationship`) as EdgeRelationship;
  if (!VALID_RELATIONSHIPS.includes(relationship)) {
    fail("INVALID_EDGE", `Unsupported unresolved relationship "${relationship}".`, `${path}.relationship`);
  }
  if (record.resolution !== "unresolved") {
    fail("INVALID_STATUS", `Unresolved connection must have resolution "unresolved".`, `${path}.resolution`);
  }
  const explanation = requireNonEmptyTrimmedString(record.explanation, "INVALID_EDGE", "Unresolved explanation", `${path}.explanation`);
  const [firstEvidence, ...restEvidence] = validateEvidenceArray(record.evidence, repository, `${path}.evidence`, true);
  if (!firstEvidence) {
    fail("INVALID_EDGE", "Unresolved connection requires evidence.", `${path}.evidence`);
  }

  return {
    sourceId,
    relationship,
    resolution: "unresolved",
    explanation,
    evidence: [firstEvidence, ...restEvidence],
  };
}

function validateExpressRouteChain(
  value: unknown,
  repository: RepositoryRevision,
  nodeIds: ReadonlySet<string>,
  path: string,
): ExpressRouteChain {
  const record = requireRecord(value, "INVALID_SCHEMA", "ExpressRouteChain must be an object.", path);
  const routeId = requireNonEmptyTrimmedString(record.routeId, "INVALID_EDGE", "Express routeId", `${path}.routeId`);
  if (!nodeIds.has(routeId)) {
    fail("INVALID_EDGE", `Express routeId "${routeId}" does not reference any graph node.`, `${path}.routeId`);
  }
  if (typeof record.complete !== "boolean") {
    fail("INVALID_SCHEMA", "Express route complete flag must be a boolean.", `${path}.complete`);
  }
  const stepsRaw = requireArray(record.steps, "INVALID_SCHEMA", "Express route steps must be an array.", `${path}.steps`);
  const steps = stepsRaw.map((stepRaw, idx): ExpressRouteChain["steps"][number] => {
    const stepPath = `${path}.steps[${idx}]`;
    const step = requireRecord(stepRaw, "INVALID_SCHEMA", "Express route step must be an object.", stepPath);
    const kind = requireString(step.kind, "INVALID_SCHEMA", "Express step kind", `${stepPath}.kind`);
    if (kind !== "middleware" && kind !== "handler") {
      fail("INVALID_SCHEMA", `Express step kind must be "middleware" or "handler", received "${kind}".`, `${stepPath}.kind`);
    }
    const label = requireString(step.label, "INVALID_SCHEMA", "Express step label", `${stepPath}.label`);
    let nodeId: string | undefined;
    if (step.nodeId !== undefined) {
      nodeId = requireNonEmptyTrimmedString(step.nodeId, "INVALID_EDGE", "Express step nodeId", `${stepPath}.nodeId`);
      if (!nodeIds.has(nodeId)) {
        fail("INVALID_EDGE", `Express step nodeId "${nodeId}" does not reference any graph node.`, `${stepPath}.nodeId`);
      }
    }
    const evidence = validateEvidenceArray(step.evidence, repository, `${stepPath}.evidence`, false);
    const resolution = step.resolution;
    if (resolution !== undefined && resolution !== "resolved" && resolution !== "unresolved") {
      fail("INVALID_SCHEMA", "Invalid Express dispatch step resolution.", `${stepPath}.resolution`);
    }
    return {
      kind: kind as "middleware" | "handler",
      label,
      ...(nodeId === undefined ? {} : { nodeId }),
      ...(resolution === undefined ? {} : { resolution }),
      evidence,
    };
  });

  return { routeId, complete: record.complete, steps };
}

function validateIssue(value: unknown, repository: RepositoryRevision, path: string): AnalysisIssue {
  const record = requireRecord(value, "INVALID_COVERAGE", "Analysis issue must be an object.", path);
  const layer = requireString(record.layer, "INVALID_COVERAGE", "Issue layer", `${path}.layer`) as AnalysisLayer;
  if (!VALID_LAYERS.includes(layer)) {
    fail("INVALID_COVERAGE", `Unsupported issue layer "${layer}".`, `${path}.layer`);
  }
  const status = requireString(record.status, "INVALID_COVERAGE", "Issue status", `${path}.status`) as AnalysisIssueStatus;
  if (!VALID_ISSUE_STATUSES.includes(status)) {
    fail("INVALID_COVERAGE", `Unsupported issue status "${status}".`, `${path}.status`);
  }
  const reason = requireNonEmptyTrimmedString(record.reason, "INVALID_COVERAGE", "Issue reason", `${path}.reason`);
  const evidence = validateEvidenceArray(record.evidence, repository, `${path}.evidence`, false);
  return { layer, status, reason, evidence };
}

function validateCoverage(value: unknown, repository: RepositoryRevision, path: string): AnalysisResult["coverage"] {
  const record = requireRecord(value, "INVALID_COVERAGE", "Coverage summary must be an object.", path);
  const snapshotFiles = requireSafeInt(record.snapshotFiles, 0, "INVALID_COVERAGE", "snapshotFiles", `${path}.snapshotFiles`);
  const parsedCodeFiles = requireSafeInt(record.parsedCodeFiles, 0, "INVALID_COVERAGE", "parsedCodeFiles", `${path}.parsedCodeFiles`);
  const resolvedEdges = requireSafeInt(record.resolvedEdges, 0, "INVALID_COVERAGE", "resolvedEdges", `${path}.resolvedEdges`);
  const candidateEdges = requireSafeInt(record.candidateEdges, 0, "INVALID_COVERAGE", "candidateEdges", `${path}.candidateEdges`);
  const unresolvedConnections = requireSafeInt(record.unresolvedConnections, 0, "INVALID_COVERAGE", "unresolvedConnections", `${path}.unresolvedConnections`);

  const countsRecord = requireRecord(record.issueCounts, "INVALID_COVERAGE", "issueCounts must be an object.", `${path}.issueCounts`);
  const issueCounts = {} as Record<AnalysisLayer, Record<AnalysisIssueStatus, number>>;
  for (const layer of VALID_LAYERS) {
    const layerRecord = requireRecord(countsRecord[layer], "INVALID_COVERAGE", `issueCounts.${layer} must be an object.`, `${path}.issueCounts.${layer}`);
    const statuses = {} as Record<AnalysisIssueStatus, number>;
    for (const status of VALID_ISSUE_STATUSES) {
      statuses[status] = requireSafeInt(
        layerRecord[status],
        0,
        "INVALID_COVERAGE",
        `issueCounts.${layer}.${status}`,
        `${path}.issueCounts.${layer}.${status}`,
      );
    }
    issueCounts[layer] = statuses;
  }

  const issuesRaw = requireArray(record.issues, "INVALID_COVERAGE", "coverage.issues must be an array.", `${path}.issues`);
  const issues = issuesRaw.map((item, idx) => validateIssue(item, repository, `${path}.issues[${idx}]`));
  const entries = record.entryPoints === undefined ? undefined :
    requireRecord(record.entryPoints, "INVALID_COVERAGE", "Expected analysis entry points.", `${path}.entryPoints`);

  return {
    snapshotFiles,
    parsedCodeFiles,
    resolvedEdges,
    candidateEdges,
    unresolvedConnections,
    ...(record.databaseOperations === undefined ? {} : {
      databaseOperations: requireSafeInt(record.databaseOperations, 0, "INVALID_COVERAGE", "databaseOperations", `${path}.databaseOperations`),
    }),
    ...(entries ? { entryPoints: {
      frontend: validateEvidenceArray(entries.frontend, repository, `${path}.entryPoints.frontend`, false),
      backend: validateEvidenceArray(entries.backend, repository, `${path}.entryPoints.backend`, false),
    } } : {}),
    issueCounts,
    issues,
  };
}

function validateAnalysisResult(value: unknown, path: string): AnalysisResult {
  const record = requireRecord(value, "INVALID_SCHEMA", "AnalysisResult must be an object.", path);
  const repository = validateRepositoryRevision(record.repository, `${path}.repository`);

  const nodesRaw = requireArray(record.nodes, "INVALID_NODE", "Analysis nodes must be an array.", `${path}.nodes`);
  const seenNodeIds = new Set<string>();
  const nodes = nodesRaw.map((node, idx) => validateNode(node, repository, seenNodeIds, `${path}.nodes[${idx}]`));

  const edgesRaw = requireArray(record.edges, "INVALID_EDGE", "Analysis edges must be an array.", `${path}.edges`);
  const seenEdgeIds = new Set<string>();
  const nodesById = new Map(nodes.map(node => [node.id, node]));
  const edges = edgesRaw.map((edge, idx) => validateEdge(edge, repository, nodesById, seenEdgeIds, `${path}.edges[${idx}]`));
  const relationships = new Set<string>();
  for (const [idx, edge] of edges.entries()) {
    const key = JSON.stringify([edge.sourceId, edge.targetId, edge.relationship]);
    if (relationships.has(key)) fail("INVALID_EDGE", "Duplicate directed relationship.", `${path}.edges[${idx}]`);
    relationships.add(key);
  }

  const unresolvedRaw = requireArray(record.unresolved, "INVALID_EDGE", "Unresolved connections must be an array.", `${path}.unresolved`);
  const unresolved = unresolvedRaw.map((item, idx) => validateUnresolved(item, repository, seenNodeIds, `${path}.unresolved[${idx}]`));

  const expressRaw = requireArray(record.expressRoutes, "INVALID_SCHEMA", "expressRoutes must be an array.", `${path}.expressRoutes`);
  const expressRoutes = expressRaw.map((item, idx) => validateExpressRouteChain(item, repository, seenNodeIds, `${path}.expressRoutes[${idx}]`));
  const routeIds = new Set<string>();
  for (const [idx, route] of expressRoutes.entries()) {
    const routePath = `${path}.expressRoutes[${idx}]`;
    if (nodesById.get(route.routeId)?.kind !== "route" || routeIds.has(route.routeId)) {
      fail("INVALID_EDGE", "Each dispatch chain must identify a distinct route node.", routePath);
    }
    routeIds.add(route.routeId);
    for (const [stepIndex, step] of route.steps.entries()) {
      if (step.nodeId && nodesById.get(step.nodeId)?.kind !== step.kind) {
        fail("INVALID_EDGE", "Dispatch step references a node of the wrong kind.", `${routePath}.steps[${stepIndex}]`);
      }
    }
  }

  const coverage = validateCoverage(record.coverage, repository, `${path}.coverage`);

  return {
    repository,
    nodes,
    edges,
    unresolved,
    expressRoutes,
    coverage,
  };
}

function validateArchiveMetrics(value: unknown, path: string): ArchiveMetrics {
  const record = requireRecord(value, "INVALID_SCHEMA", "Archive metrics must be an object.", path);
  return {
    ...(record.source === "git-tree" ? { source: "git-tree" } : {}),
    compressedBytes: requireSafeInt(record.compressedBytes, 0, "INVALID_SCHEMA", "compressedBytes", `${path}.compressedBytes`),
    expandedBytes: requireSafeInt(record.expandedBytes, 0, "INVALID_SCHEMA", "expandedBytes", `${path}.expandedBytes`),
    entryCount: requireSafeInt(record.entryCount, 0, "INVALID_SCHEMA", "entryCount", `${path}.entryCount`),
    retainedFileCount: requireSafeInt(record.retainedFileCount, 0, "INVALID_SCHEMA", "retainedFileCount", `${path}.retainedFileCount`),
    skippedFileCount: requireSafeInt(record.skippedFileCount, 0, "INVALID_SCHEMA", "skippedFileCount", `${path}.skippedFileCount`),
  };
}

function validateFilesInventory(value: unknown, path: string): CliFileInventoryEntry[] {
  const list = requireArray(value, "INVALID_SCHEMA", "Envelope files must be an array.", path);
  return list.map((item, idx) => {
    const itemPath = `${path}[${idx}]`;
    const record = requireRecord(item, "INVALID_SCHEMA", "File entry must be an object.", itemPath);
    return {
      id: requireString(record.id, "INVALID_SCHEMA", "File ID", `${itemPath}.id`),
      contentId: requireString(record.contentId, "INVALID_SCHEMA", "File contentId", `${itemPath}.contentId`),
      path: requireRepositoryPath(record.path, "INVALID_SCHEMA", `${itemPath}.path`),
    };
  });
}

function validateProjectProfile(value: unknown, path: string): RepositoryProjectProfile {
  const record = requireRecord(value, "INVALID_SCHEMA", "Project profile must be an object.", path);
  const packagesList = requireArray(record.packages, "INVALID_SCHEMA", "Project profile packages must be an array.", `${path}.packages`);
  const packages = packagesList.map((entry, idx) => {
    const itemPath = `${path}.packages[${idx}]`;
    const pkg = requireRecord(entry, "INVALID_SCHEMA", "Package manifest summary must be an object.", itemPath);
    const frameworksList = requireArray(pkg.frameworks, "INVALID_SCHEMA", "Package frameworks must be an array.", `${itemPath}.frameworks`);
    const scriptsList = requireArray(pkg.scripts, "INVALID_SCHEMA", "Package scripts must be an array.", `${itemPath}.scripts`);
    return {
      path: requireRepositoryPath(pkg.path, "INVALID_SCHEMA", `${itemPath}.path`),
      ...(pkg.name === undefined ? {} : { name: requireString(pkg.name, "INVALID_SCHEMA", "Package name", `${itemPath}.name`) }),
      ...(pkg.description === undefined
        ? {}
        : { description: requireString(pkg.description, "INVALID_SCHEMA", "Package description", `${itemPath}.description`, true) }),
      frameworks: frameworksList.map((fw, fwIdx) => {
        const fwRecord = requireRecord(fw, "INVALID_SCHEMA", "Framework signal must be an object.", `${itemPath}.frameworks[${fwIdx}]`);
        const category = requireString(fwRecord.category, "INVALID_SCHEMA", "Framework category", `${itemPath}.frameworks[${fwIdx}].category`);
        if (!["frontend", "backend", "database", "language", "styling", "testing", "tooling"].includes(category)) {
          fail("INVALID_SCHEMA", `Invalid framework category "${category}".`, `${itemPath}.frameworks[${fwIdx}].category`);
        }
        return {
          name: requireString(fwRecord.name, "INVALID_SCHEMA", "Framework name", `${itemPath}.frameworks[${fwIdx}].name`),
          category: category as RepositoryProjectProfile["packages"][number]["frameworks"][number]["category"],
        };
      }),
      scripts: scriptsList.map((script, sIdx) =>
        requireString(script, "INVALID_SCHEMA", "Package script", `${itemPath}.scripts[${sIdx}]`),
      ),
    };
  });

  const readmePath = record.readmePath === undefined ? undefined : requireRepositoryPath(record.readmePath, "INVALID_SCHEMA", `${path}.readmePath`);
  const readmeSummary =
    record.readmeSummary === undefined
      ? undefined
      : requireString(record.readmeSummary, "INVALID_SCHEMA", "README summary", `${path}.readmeSummary`, true);

  return {
    packages,
    ...(readmePath === undefined ? {} : { readmePath }),
    ...(readmeSummary === undefined ? {} : { readmeSummary }),
  };
}

/**
 * Validates and normalizes either a CLI `--analyze` JSON envelope or a standalone `AnalysisResult`.
 * Preserves backward compatibility with older candidate edges lacking `candidateReason`.
 */
export function validateAndNormalizeAnalysis(payload: unknown): ValidatedAnalysisPayload {
  const root = requireRecord(payload, "INVALID_SCHEMA", "Analysis payload must be a JSON object.", "$");

  if ("analysis" in root || (!("nodes" in root) && ("archive" in root || "files" in root))) {
    if (root.analysis === undefined) {
      fail(
        "INVALID_SCHEMA",
        "This CLI import JSON does not contain an analysis result. Re-run `pnpm repo:import <url> --analyze`.",
        "$.analysis",
      );
    }
    const analysis = validateAnalysisResult(root.analysis, "$.analysis");
    const envelopeRepoRecord = requireRecord(root.repository, "INVALID_REPOSITORY", "Envelope repository metadata must be an object.", "$.repository");
    const envelopeBaseRepo = validateRepositoryRevision(envelopeRepoRecord, "$.repository");

    if (
      envelopeBaseRepo.id !== analysis.repository.id ||
      envelopeBaseRepo.owner !== analysis.repository.owner ||
      envelopeBaseRepo.name !== analysis.repository.name ||
      envelopeBaseRepo.commitSha !== analysis.repository.commitSha
    ) {
      fail("MIXED_COMMIT", "CLI envelope repository metadata does not match analysis.repository.", "$.repository");
    }

    let url: string | undefined;
    if (envelopeRepoRecord.url !== undefined) {
      url = requireString(envelopeRepoRecord.url, "INVALID_REPOSITORY", "Repository URL", "$.repository.url");
      const expected = `https://github.com/${envelopeBaseRepo.owner}/${envelopeBaseRepo.name}`.toLowerCase();
      if (url.toLowerCase() !== expected) {
        fail("INVALID_REPOSITORY", "Envelope repository URL does not match owner/name.", "$.repository.url");
      }
    }

    let defaultBranch: string | undefined;
    if (envelopeRepoRecord.defaultBranch !== undefined) {
      defaultBranch = requireNonEmptyTrimmedString(
        envelopeRepoRecord.defaultBranch,
        "INVALID_REPOSITORY",
        "Repository defaultBranch",
        "$.repository.defaultBranch",
      );
    }

    let description: string | undefined;
    if (envelopeRepoRecord.description !== undefined) {
      description = requireString(
        envelopeRepoRecord.description,
        "INVALID_REPOSITORY",
        "Repository description",
        "$.repository.description",
        true,
      ).trim();
    }

    const repository: CliRepositoryMetadata = {
      ...analysis.repository,
      ...(url === undefined ? {} : { url }),
      ...(defaultBranch === undefined ? {} : { defaultBranch }),
      ...(description ? { description } : {}),
    };

    const archiveMetrics = root.archive === undefined ? undefined : validateArchiveMetrics(root.archive, "$.archive");
    const files = root.files === undefined ? undefined : validateFilesInventory(root.files, "$.files");
    const projectProfile =
      root.projectProfile === undefined ? undefined : validateProjectProfile(root.projectProfile, "$.projectProfile");

    return {
      format: "cli-envelope",
      repository,
      ...(archiveMetrics === undefined ? {} : { archiveMetrics }),
      ...(files === undefined ? {} : { files }),
      ...(projectProfile === undefined ? {} : { projectProfile }),
      analysis,
    };
  }

  const analysis = validateAnalysisResult(root, "$");
  return {
    format: "standalone-analysis",
    repository: analysis.repository,
    analysis,
  };
}
