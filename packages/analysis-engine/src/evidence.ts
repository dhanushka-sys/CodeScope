import { createHash } from 'node:crypto';

export interface RepositorySnapshotInput {
  readonly owner: string;
  readonly name: string;
  readonly commitSha: string;
  readonly repositoryId?: number | string;
}

export interface RepositoryRevision {
  readonly id: string;
  readonly owner: string;
  readonly name: string;
  readonly commitSha: string;
}

export interface RepositoryFileInput {
  readonly path: string;
  readonly text: string;
}

export interface RepositoryFile extends RepositoryFileInput {
  readonly id: string;
  readonly contentId: string;
  readonly repositoryId: string;
  readonly commitSha: string;
}

export interface RepositorySnapshot {
  readonly repository: RepositoryRevision;
  readonly files: readonly RepositoryFile[];
}

export interface SourcePosition {
  /** Zero-based UTF-16 offset, as used by the TypeScript Compiler API. */
  readonly offset: number;
  readonly line: number;
  readonly column: number;
}

export interface SourceReference {
  readonly repositoryId: string;
  readonly commitSha: string;
  readonly fileId: string;
  readonly path: string;
  /** One-based lines and columns. The end position is exclusive. */
  readonly range: {
    readonly start: SourcePosition;
    readonly end: SourcePosition;
  };
}

interface AssetBase {
  readonly label: string;
  readonly source: SourceReference;
}

export interface FileAsset extends AssetBase {
  readonly kind: 'file';
}

export interface Component extends AssetBase {
  readonly kind: 'component';
  readonly symbol: string;
}

export interface Route extends AssetBase {
  readonly kind: 'route';
  readonly method: string;
  readonly routePath: string;
  readonly mountContext: string;
  readonly registrationKey: string;
}

export interface ApiCall extends AssetBase {
  readonly kind: 'api-call';
  readonly enclosingSymbol: string;
  readonly callKey: string;
  readonly method: string | null;
  readonly destination: string | null;
}

export interface Service extends AssetBase {
  readonly kind: 'service';
  readonly symbol: string;
}

export interface Handler extends AssetBase {
  readonly kind: 'handler';
  readonly symbol: string;
}

export interface Middleware extends AssetBase {
  readonly kind: 'middleware';
  readonly symbol: string;
}

export interface EventHook extends AssetBase {
  readonly kind: 'event-hook';
  readonly eventName: string;
  readonly registrationKey: string;
}

export interface PrismaSchemaField {
  readonly name: string;
  readonly type: string;
  readonly optional: boolean;
  readonly list: boolean;
  readonly isId: boolean;
  readonly isUnique: boolean;
  readonly isRelation: boolean;
  readonly ignored: boolean;
  readonly relationModel?: string;
  readonly source: SourceReference;
}

export interface PrismaModel extends AssetBase {
  readonly kind: 'prisma-model';
  readonly modelName: string;
  readonly mappedTable?: string;
  readonly schemaFields?: readonly PrismaSchemaField[];
}

export type SourceAsset = FileAsset | Component | Route | ApiCall | Service | Handler | Middleware | EventHook | PrismaModel;
export type GraphNode<Asset extends SourceAsset = SourceAsset> = Asset & { readonly id: string };

export type EdgeRelationship = 'imports' | 'renders' | 'calls' | 'handles' | 'uses-middleware' | 'queries' | 'relates';

export type CandidateReason = 'multiple-route-matches' | 'incomplete-dispatch' | 'conditional-origin';

export type EdgeResolution =
  | { readonly resolution: 'resolved'; readonly confidence: 'high' }
  | {
      readonly resolution: 'candidate';
      readonly confidence: 'medium' | 'low';
      readonly candidateReason?: CandidateReason;
    };

export type EdgeEvidence = readonly [SourceReference, ...SourceReference[]];

interface EdgeDetails {
  readonly relationship: EdgeRelationship;
  readonly evidence: EdgeEvidence;
  readonly explanation: string;
}

export type GraphEdgeInput = EdgeDetails & EdgeResolution & {
  readonly source: GraphNode;
  readonly target: GraphNode;
};

export type GraphEdge = EdgeDetails & EdgeResolution & {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly commitSha: string;
};

export interface UnresolvedConnection {
  readonly sourceId: string;
  readonly relationship: EdgeRelationship;
  readonly evidence: EdgeEvidence;
  readonly explanation: string;
  readonly resolution: 'unresolved';
}

const lineStartsByFile = new WeakMap<RepositoryFile, readonly number[]>();

export function createRepositorySnapshot(
  input: RepositorySnapshotInput,
  files: Iterable<RepositoryFileInput>,
): RepositorySnapshot {
  if (!/^[A-Za-z0-9-]+$/.test(input.owner) || !/^[A-Za-z0-9_.-]+$/.test(input.name) ||
      input.name === '.' || input.name === '..') {
    throw new TypeError('A repository snapshot requires a GitHub owner and repository name.');
  }
  if (!/^[A-Fa-f0-9]{40}$/.test(input.commitSha)) {
    throw new TypeError('A repository snapshot requires a full GitHub commit SHA.');
  }

  const repository = Object.freeze({
    id: repositoryKey(input),
    owner: input.owner,
    name: input.name,
    commitSha: input.commitSha.toLowerCase(),
  });
  const paths = new Set<string>();
  const normalizedFiles: RepositoryFile[] = [];
  for (const { path, text } of files) {
    assertRepositoryPath(path);
    if (paths.has(path)) {
      throw new TypeError('Duplicate repository file path.');
    }
    paths.add(path);
    normalizedFiles.push(Object.freeze({
      id: stableId('file', repository.id, path),
      contentId: stableId('content', text),
      repositoryId: repository.id,
      commitSha: repository.commitSha,
      path,
      text,
    }));
  }
  normalizedFiles.sort((first, second) => {
    if (first.path === second.path) return 0;
    return first.path < second.path ? -1 : 1;
  });
  return Object.freeze({ repository, files: Object.freeze(normalizedFiles) });
}

export function createSourceReference(file: RepositoryFile, startOffset: number, endOffset: number): SourceReference {
  if (!Number.isInteger(startOffset) || !Number.isInteger(endOffset) ||
      startOffset < 0 || endOffset < startOffset || endOffset > file.text.length) {
    throw new RangeError('Source offsets must form an ordered range within the file.');
  }

  let lineStarts = lineStartsByFile.get(file);
  if (!lineStarts) {
    const starts = [0];
    for (const match of file.text.matchAll(/\r\n|[\r\n\u2028\u2029]/g)) {
      starts.push(match.index + match[0].length);
    }
    lineStartsByFile.set(file, starts);
    lineStarts = starts;
  }

  return Object.freeze({
    repositoryId: file.repositoryId,
    commitSha: file.commitSha,
    fileId: file.id,
    path: file.path,
    range: Object.freeze({
      start: sourcePosition(lineStarts, startOffset),
      end: sourcePosition(lineStarts, endOffset),
    }),
  });
}

export function createGraphNode<Asset extends SourceAsset>(asset: Asset): GraphNode<Asset> {
  const id = stableId('node', asset.source.repositoryId, asset.source.path, asset.kind, ...assetKey(asset));
  const node: GraphNode<Asset> = { ...asset, id };
  Object.freeze(node);
  return node;
}

export function createGraphEdge(input: GraphEdgeInput): GraphEdge {
  const { source, target, relationship, evidence, explanation, resolution, confidence } = input;
  const candidateReason = 'candidateReason' in input ? input.candidateReason : undefined;
  if (!explanation.trim() || !evidence.length) {
    throw new TypeError('A graph edge requires source evidence and an explanation.');
  }
  const coherentStatus = (resolution === 'resolved' && confidence === 'high') ||
    (resolution === 'candidate' && (confidence === 'medium' || confidence === 'low'));
  if (!coherentStatus) {
    throw new TypeError('Edge confidence must match the resolution status.');
  }
  if (candidateReason !== undefined && candidateReason !== 'multiple-route-matches' && candidateReason !== 'incomplete-dispatch' &&
      candidateReason !== 'conditional-origin') {
    throw new TypeError('Candidate edge reason must be a supported typed reason.');
  }
  if (resolution === 'resolved' && candidateReason !== undefined) {
    throw new TypeError('Resolved graph edges cannot specify a candidate reason.');
  }
  const { repositoryId, commitSha } = source.source;
  const matchesRevision = (reference: SourceReference) =>
    reference.repositoryId === repositoryId && reference.commitSha === commitSha;
  if (!matchesRevision(target.source) || !evidence.every(matchesRevision)) {
    throw new TypeError('A graph edge and its evidence must share a repository revision.');
  }
  if (![source, target].every(node => evidence.some(reference => reference.fileId === node.source.fileId &&
      reference.path === node.source.path))) {
    throw new TypeError('A graph edge requires evidence from each endpoint file.');
  }

  const [firstEvidence, ...remainingEvidence] = evidence;
  return Object.freeze({
    id: stableId('edge', source.id, target.id, relationship),
    sourceId: source.id,
    targetId: target.id,
    commitSha,
    relationship,
    evidence: Object.freeze([firstEvidence, ...remainingEvidence] as const),
    explanation,
    ...(resolution === 'resolved'
      ? { resolution, confidence: 'high' }
      : {
          resolution,
          confidence,
          ...(candidateReason === undefined ? {} : { candidateReason }),
        }),
  });
}

function repositoryKey(input: RepositorySnapshotInput): string {
  if (input.repositoryId === undefined) {
    return 'github:' + input.owner.toLowerCase() + '/' + input.name.toLowerCase();
  }
  if (typeof input.repositoryId === 'number' && !Number.isSafeInteger(input.repositoryId)) {
    throw new TypeError('A numeric GitHub repository ID must be a safe integer.');
  }
  const id = String(input.repositoryId);
  if (!/^[1-9]\d*$/.test(id)) {
    throw new TypeError('A GitHub repository ID must be a positive decimal integer.');
  }
  return 'github:' + id;
}

function assertRepositoryPath(path: string): void {
  // oxlint-disable-next-line no-control-regex -- reject control characters in repository paths
  if (path.split('/').some(part => !part || part === '.' || part === '..' || /[\\:\u0000-\u001f\u007f]/.test(part))) {
    throw new TypeError('A repository file path must be normalized and repository-relative.');
  }
}

function sourcePosition(starts: readonly number[], offset: number): SourcePosition {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (starts[middle]! <= offset) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return Object.freeze({ offset, line: low + 1, column: offset - starts[low]! + 1 });
}

function assetKey(asset: SourceAsset): readonly string[] {
  switch (asset.kind) {
    case 'file':
      return [];
    case 'component':
    case 'service':
    case 'handler':
    case 'middleware':
      return [asset.symbol];
    case 'event-hook':
      return [asset.eventName, asset.registrationKey];
    case 'route':
      return [asset.method.toUpperCase(), asset.routePath, asset.mountContext, asset.registrationKey];
    case 'api-call':
      return [asset.enclosingSymbol, asset.callKey];
    case 'prisma-model':
      return [asset.modelName];
  }
}

function stableId(kind: string, ...parts: readonly string[]): string {
  const hash = createHash('sha256').update(JSON.stringify([kind, ...parts])).digest('hex');
  return kind + ':' + hash;
}
