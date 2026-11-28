import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  createGraphEdge,
  createGraphNode,
  createRepositorySnapshot,
  createSourceReference,
  type GraphEdgeInput,
  type RepositoryFile,
} from '../src/evidence.js';

const revision = { owner: 'example', name: 'store', repositoryId: 42, commitSha: '1'.repeat(40) };

function requireFile(files: readonly RepositoryFile[], path: string): RepositoryFile {
  const file = files.find(candidate => candidate.path === path);
  assert.ok(file, 'Expected fixture path ' + path);
  return file;
}

test('snapshot identity and ordering are independent of archive entry order', () => {
  const files = [{ path: 'z.ts', text: 'export {};' }, { path: 'a.ts', text: 'export {};' }];
  const first = createRepositorySnapshot(revision, files);
  const second = createRepositorySnapshot({ ...revision, repositoryId: '42' }, [...files].reverse());
  const [a, z] = first.files;
  assert.ok(a && z);

  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.deepEqual(first.files.map(file => file.path), ['a.ts', 'z.ts']);
  assert.notEqual(a.id, z.id);
  assert.equal(a.contentId, z.contentId);
  assert.ok(Object.isFrozen(first.repository));
  assert.ok(Object.isFrozen(first.files));
  assert.ok(Object.isFrozen(a));
});

test('snapshot rejects duplicate or unsafe paths and abbreviated commits', () => {
  for (const path of ['', '/outside.ts', '../outside.ts', 'src/../outside.ts', 'src//file.ts', 'src/./file.ts', 'src\\file.ts', 'C:/file.ts']) {
    assert.throws(() => createRepositorySnapshot(revision, [{ path, text: '' }]), /repository-relative/);
  }
  assert.throws(() => createRepositorySnapshot(revision, [{ path: 'a.ts', text: '' }, { path: 'a.ts', text: '' }]), /Duplicate/);
  assert.throws(() => createRepositorySnapshot({ ...revision, commitSha: '1234567' }, []), /full GitHub commit SHA/);
  assert.throws(() => createRepositorySnapshot({ ...revision, repositoryId: -1 }, []), /positive decimal integer/);
  const uppercase = createRepositorySnapshot({ ...revision, commitSha: 'AB'.repeat(20) }, []);
  assert.equal(uppercase.repository.commitSha, 'ab'.repeat(20));
});

test('source positions preserve UTF-16 offsets, one-based columns and an exclusive end across CRLF', () => {
  const path = 'src/item.ts';
  const text = '// 🧪\r\nconst item = 1;\n';
  const snapshot = createRepositorySnapshot(revision, [{ path, text }]);
  const file = requireFile(snapshot.files, path);
  const item = text.indexOf('item');

  assert.deepEqual(createSourceReference(file, 3, 5).range, {
    start: { line: 1, column: 4, offset: 3 },
    end: { line: 1, column: 6, offset: 5 },
  });
  assert.deepEqual(createSourceReference(file, item, item + 4), {
    repositoryId: snapshot.repository.id,
    commitSha: revision.commitSha,
    fileId: file.id,
    path,
    range: {
      start: { line: 2, column: 7, offset: item },
      end: { line: 2, column: 11, offset: item + 4 },
    },
  });
  assert.deepEqual(createSourceReference(file, text.length, text.length).range.end, {
    line: 3, column: 1, offset: text.length,
  });
  for (const [start, end] of [[-1, 0], [2, 1], [0, text.length + 1], [0.5, 1], [0, Number.NaN]] as const) {
    assert.throws(() => createSourceReference(file, start, end), RangeError);
  }
});

test('source positions also handle empty files and individual TypeScript line breaks', () => {
  const snapshot = createRepositorySnapshot(revision, [
    { path: 'empty.ts', text: '' },
    { path: 'lines.ts', text: 'a\rb\u2028c\u2029d' },
  ]);
  const empty = requireFile(snapshot.files, 'empty.ts');
  const lines = requireFile(snapshot.files, 'lines.ts');

  assert.deepEqual(createSourceReference(empty, 0, 0).range.start, { line: 1, column: 1, offset: 0 });
  assert.deepEqual(createSourceReference(lines, 2, 6).range, {
    start: { line: 2, column: 1, offset: 2 },
    end: { line: 4, column: 1, offset: 6 },
  });
});

function fixtureGraph(commitSha = revision.commitSha, prefix = '') {
  const frontendPath = 'app/page.tsx';
  const serverPath = 'server/router.ts';
  const call = "fetch('/api/items')";
  const route = "router.get('/items', listItems)";
  const snapshot = createRepositorySnapshot({ ...revision, commitSha }, [
    { path: frontendPath, text: prefix + call },
    { path: serverPath, text: prefix + route },
  ]);
  const frontend = requireFile(snapshot.files, frontendPath);
  const server = requireFile(snapshot.files, serverPath);
  const callReference = createSourceReference(frontend, prefix.length, frontend.text.length);
  const routeReference = createSourceReference(server, prefix.length, server.text.length);

  const source = createGraphNode({
    kind: 'api-call', label: 'Load items', source: callReference,
    enclosingSymbol: 'ItemsPage', callKey: 'list-items', method: 'GET', destination: '/api/items',
  });
  const target = createGraphNode({
    kind: 'route', label: 'List items', source: routeReference,
    method: 'GET', routePath: '/api/items', mountContext: 'api', registrationKey: 'items:list',
  });
  const edge = createGraphEdge({
    source, target, relationship: 'calls', evidence: [callReference, routeReference],
    explanation: 'The fixture records the frontend call and its corresponding route.',
    resolution: 'resolved', confidence: 'high',
  });

  return { snapshot, frontend, source, target, edge };
}

test('graph evidence is reproducible and semantic identities survive line shifts across commits', () => {
  const first = fixtureGraph();
  const second = fixtureGraph();
  const changed = fixtureGraph('2'.repeat(40), '// Line shifts do not change the symbol identity.\n');

  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(first.frontend.id, changed.frontend.id);
  assert.notEqual(first.frontend.contentId, changed.frontend.contentId);
  assert.equal(first.source.id, changed.source.id);
  assert.equal(first.target.id, changed.target.id);
  assert.equal(first.edge.id, changed.edge.id);
  assert.notEqual(first.edge.commitSha, changed.edge.commitSha);
  assert.equal(changed.edge.evidence[0].range.start.line, 2);
  assert.ok(Object.isFrozen(first.edge.evidence));
});

test('semantic node keys distinguish route mounts, route registrations and delimiter-like symbols', () => {
  const { source, target } = fixtureGraph();
  assert.notEqual(target.id, createGraphNode({ ...target, mountContext: 'v2' }).id);
  assert.notEqual(target.id, createGraphNode({ ...target, registrationKey: 'items:alternate' }).id);
  const first = createGraphNode({ ...source, enclosingSymbol: 'scope|wrapper', callKey: 'request' });
  const second = createGraphNode({ ...source, enclosingSymbol: 'scope', callKey: 'wrapper|request' });
  assert.notEqual(first.id, second.id);
});

test('graph edges require a coherent status, explanation and references to both endpoint files at one revision', () => {
  const { source, target } = fixtureGraph();
  const changed = fixtureGraph('2'.repeat(40));
  const input = {
    source, target, relationship: 'calls', evidence: [source.source, target.source],
    explanation: 'The fixture contains the call and route anchors.',
    resolution: 'candidate', confidence: 'medium',
  } satisfies GraphEdgeInput;

  const edge = createGraphEdge(input);
  assert.equal(edge.resolution, 'candidate');
  assert.equal(edge.confidence, 'medium');
  assert.equal('candidateReason' in edge, false);
  const ambiguous = createGraphEdge({ ...input, candidateReason: 'multiple-route-matches' });
  assert.equal(ambiguous.resolution, 'candidate');
  assert.equal(ambiguous.resolution === 'candidate' ? ambiguous.candidateReason : undefined, 'multiple-route-matches');
  const incomplete = createGraphEdge({ ...input, candidateReason: 'incomplete-dispatch' });
  assert.equal(incomplete.resolution === 'candidate' ? incomplete.candidateReason : undefined, 'incomplete-dispatch');
  assert.throws(() => createGraphEdge({ ...input, explanation: '  ' }), /explanation/);
  assert.throws(() => createGraphEdge({ ...input, evidence: [source.source] }), /each endpoint file/);
  assert.throws(() => createGraphEdge({ ...input, evidence: [source.source, changed.target.source] }), /share a repository revision/);
  assert.throws(() => createGraphEdge({ ...input, target: changed.target }), /share a repository revision/);
  const invalid = { ...input, confidence: 'high' } as unknown as GraphEdgeInput;
  assert.throws(() => createGraphEdge(invalid), /confidence must match/);
  const invalidReason = { ...input, candidateReason: 'unknown-reason' } as unknown as GraphEdgeInput;
  assert.throws(() => createGraphEdge(invalidReason), /typed reason/);
  const resolvedWithReason = {
    ...input,
    resolution: 'resolved',
    confidence: 'high',
    candidateReason: 'multiple-route-matches',
  } as unknown as GraphEdgeInput;
  assert.throws(() => createGraphEdge(resolvedWithReason), /cannot specify a candidate reason/);
});
