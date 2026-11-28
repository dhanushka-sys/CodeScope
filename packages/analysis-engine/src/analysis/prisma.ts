import ts from "typescript";
import {
  createSourceReference,
  type PrismaModel,
  type PrismaSchemaField,
  type RepositoryFile,
  type RepositorySnapshot,
  type SourceReference,
} from "../evidence.js";
import { enclosingCallable, isConstBinding, unwrap } from "./functions.js";
import type { SyntaxIndex } from "./syntax.js";
import type { AnalysisIssue } from "./types.js";

interface Token {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

interface SchemaBlock {
  readonly kind: Token;
  readonly name: Token;
  readonly end: Token;
  readonly body: readonly Token[];
}

interface ModelField {
  readonly type: string;
  readonly evidence: SourceReference;
}

interface ModelFact {
  readonly model: PrismaModel;
  readonly ignored: boolean;
  readonly fields: readonly ModelField[];
}

interface ClientOperation {
  readonly call: ts.CallExpression;
  readonly owner: ts.FunctionLikeDeclaration | undefined;
  readonly operation: string;
  readonly delegate: string;
  readonly evidence: readonly SourceReference[];
}

export interface PrismaFacts {
  readonly modelFacts: readonly ModelFact[];
  readonly operationFacts: readonly ClientOperation[];
  readonly clientSchema: readonly SourceReference[];
  readonly issues: readonly AnalysisIssue[];
}

export interface PrismaOperation extends ClientOperation {
  readonly model: PrismaModel;
}

export interface PrismaRelation {
  readonly source: PrismaModel;
  readonly target: PrismaModel;
  readonly evidence: readonly SourceReference[];
}

export interface PrismaResolution {
  readonly models: readonly PrismaModel[];
  readonly operations: readonly PrismaOperation[];
  readonly relations: readonly PrismaRelation[];
  readonly issues: readonly AnalysisIssue[];
}

const identifier = /^[A-Za-z_][A-Za-z_0-9]*$/u;
const delegateOperations = new Set([
  "findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "create", "createMany",
  "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert", "delete", "deleteMany",
  "count", "aggregate", "groupBy",
]);

function issue(status: AnalysisIssue["status"], reason: string, evidence: readonly SourceReference[]): AnalysisIssue {
  return { layer: "prisma", status, reason, evidence };
}

// Keep token offsets relative to the original file. A string or comment is consumed
// as a unit so braces or declarations within it cannot be mistaken for schema code.
function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /\/\/[^\r\n]*|"(?:\\[^\r\n]|[^"\\\r\n])*"|[A-Za-z_][A-Za-z_0-9]*|@@|[^\s]/gu;
  for (const match of text.matchAll(pattern)) {
    if (!match[0].startsWith("//")) {
      tokens.push({ text: match[0], start: match.index, end: match.index + match[0].length });
    }
  }
  return tokens;
}

function parseBlocks(tokens: readonly Token[]): SchemaBlock[] | undefined {
  const blocks: SchemaBlock[] = [];
  for (let index = 0; index < tokens.length;) {
    const kind = tokens[index];
    const name = tokens[index + 1];
    if (!kind || !name || !identifier.test(kind.text) || !identifier.test(name.text) || tokens[index + 2]?.text !== "{") {
      return undefined;
    }
    const bodyStart = index + 3;
    let depth = 1;
    index = bodyStart;
    while (depth > 0 && index < tokens.length) {
      const token = tokens[index++]!;
      if (token.text === "{") depth += 1;
      if (token.text === "}") depth -= 1;
    }
    if (depth !== 0) return undefined;
    blocks.push({ kind, name, end: tokens[index - 1]!, body: tokens.slice(bodyStart, index - 1) });
  }
  return blocks;
}

function decodeString(token: Token | undefined): string | undefined {
  if (!token?.text.startsWith('"') || !token.text.endsWith('"')) return undefined;
  try {
    const value: unknown = JSON.parse(token.text);
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

function propertyRows(block: SchemaBlock, key: string): readonly Token[] {
  let depth = 0;
  return block.body.filter((token, index) => {
    if (token.text === "(" || token.text === "[" || token.text === "{") depth += 1;
    if (token.text === ")" || token.text === "]" || token.text === "}") depth -= 1;
    return depth === 0 && token.text === key && block.body[index + 1]?.text === "=";
  });
}

function literalProperty(block: SchemaBlock, key: string): string | undefined {
  const rows = propertyRows(block, key);
  return rows.length === 1 ? decodeString(block.body[block.body.indexOf(rows[0]!) + 2]) : undefined;
}

function blockReference(file: RepositoryFile, block: SchemaBlock): SourceReference {
  return createSourceReference(file, block.kind.start, block.end.end);
}

function splitMembers(body: readonly Token[], text: string): Token[][] {
  const members: Token[][] = [];
  let member: Token[] = [];
  let depth = 0;
  let previous: Token | undefined;
  for (const token of body) {
    if (previous && depth === 0 && /[\r\n]/u.test(text.slice(previous.end, token.start))) {
      members.push(member);
      member = [];
    }
    if (token.text === "(" || token.text === "[") depth += 1;
    if (token.text === ")" || token.text === "]") depth -= 1;
    member.push(token);
    previous = token;
  }
  if (member.length) members.push(member);
  return members;
}

function extractModel(file: RepositoryFile, block: SchemaBlock, issues: AnalysisIssue[]): ModelFact {
  const fields: ModelField[] = [];
  const schemaFields: PrismaSchemaField[] = [];
  let mappedTable: string | undefined;
  let ignored = false;
  const source = blockReference(file, block);

  for (const tokens of splitMembers(block.body, file.text)) {
    const [first, second] = tokens;
    const last = tokens.at(-1);
    if (!first || !last) continue;
    const evidence = createSourceReference(file, first.start, last.end);
    if (first.text === "@@") {
      if (second?.text === "ignore") ignored = true;
      if (second?.text === "map") {
        mappedTable = tokens[2]?.text === "(" && tokens[4]?.text === ")" && tokens.length === 5
          ? decodeString(tokens[3]) : undefined;
        if (mappedTable === undefined) issues.push(issue("unsupported", "Prisma table mapping is not a literal string.", [evidence]));
      }
      continue;
    }
    if (!second || !identifier.test(first.text) || !identifier.test(second.text)) {
      issues.push(issue("unsupported", "Prisma model member is outside supported field syntax.", [evidence]));
      continue;
    }
    const ignoredField = tokens.some((token, index) => token.text === "@" && tokens[index + 1]?.text === "ignore");
    const attributes = new Set(tokens.flatMap((token, index) =>
      token.text === "@" && identifier.test(tokens[index + 1]?.text ?? "") ? [tokens[index + 1]!.text] : []));
    const typeIndex = tokens.indexOf(second);
    const optional = tokens[typeIndex + 1]?.text === "?";
    const list = tokens[typeIndex + 1]?.text === "[" && tokens[typeIndex + 2]?.text === "]";
    schemaFields.push({
      name: first.text,
      type: second.text,
      optional,
      list,
      isId: attributes.has("id"),
      isUnique: attributes.has("unique"),
      isRelation: attributes.has("relation"),
      ignored: ignoredField,
      source: evidence,
    });
    if (ignoredField) {
      issues.push(issue("skipped", "Prisma marks this field as ignored.", [evidence]));
      continue;
    }
    fields.push({ type: second.text, evidence });
  }

  const modelName = block.name.text;
  if (ignored) issues.push(issue("skipped", "Prisma marks this model as unavailable to generated client delegates.", [source]));
  return {
    model: {
      kind: "prisma-model",
      label: modelName,
      modelName,
      source,
      ...(mappedTable === undefined ? {} : { mappedTable }),
      schemaFields,
    },
    ignored,
    fields,
  };
}

function extractSchema(snapshot: RepositorySnapshot, issues: AnalysisIssue[]): Pick<PrismaFacts, "modelFacts" | "clientSchema"> {
  const empty = { modelFacts: [], clientSchema: [] };
  const files = snapshot.files.filter((file) => file.path.endsWith(".prisma"));
  const [file] = files;
  if (!file) {
    issues.push(issue("skipped", "The snapshot contains no Prisma schema file.", []));
    return empty;
  }
  if (files.length > 1) {
    issues.push(issue("ambiguous", "Multiple Prisma schema files make generated-client ownership ambiguous.",
      files.map((entry) => createSourceReference(entry, 0, entry.text.length))));
    return empty;
  }

  const blocks = parseBlocks(tokenize(file.text));
  if (!blocks) {
    issues.push(issue("unsupported", "Prisma schema block structure could not be parsed.", [createSourceReference(file, 0, file.text.length)]));
    return empty;
  }
  const dataSources = blocks.filter((block) => block.kind.text === "datasource");
  const [dataSource] = dataSources;
  if (!dataSource || dataSources.length !== 1 || literalProperty(dataSource, "provider") !== "postgresql") {
    issues.push(issue("unsupported", "Prisma analysis requires one datasource with a literal postgresql provider.",
      dataSource ? dataSources.map((entry) => blockReference(file, entry)) : [createSourceReference(file, 0, file.text.length)]));
    return empty;
  }

  const modelFacts: ModelFact[] = [];
  const generators: SchemaBlock[] = [];
  for (const block of blocks) {
    switch (block.kind.text) {
      case "model":
        modelFacts.push(extractModel(file, block, issues));
        break;
      case "generator":
        generators.push(block);
        break;
      case "datasource":
      case "enum":
        break;
      default:
        issues.push(issue("unsupported", `Prisma block kind ${block.kind.text} is outside the supported schema subset.`, [blockReference(file, block)]));
    }
  }

  const clientSchema = [blockReference(file, dataSource)];
  const clientGenerators = generators.filter((block) => {
    const provider = literalProperty(block, "provider");
    return provider === "prisma-client-js" || provider === "prisma-client" || provider === undefined;
  });
  const [generator] = clientGenerators;
  if (generators.length) {
    if (!generator || clientGenerators.length !== 1 || literalProperty(generator, "provider") !== "prisma-client-js" || propertyRows(generator, "output").length) {
      issues.push(issue("unsupported", "Prisma generator settings do not establish a single default @prisma/client output.",
        (clientGenerators.length ? clientGenerators : generators).map((entry) => blockReference(file, entry))));
      return { modelFacts, clientSchema: [] };
    }
    clientSchema.push(blockReference(file, generator));
  }
  return { modelFacts, clientSchema };
}

interface Member {
  readonly receiver: ts.Expression;
  readonly name: string | undefined;
  readonly optional: boolean;
}

function member(expression: ts.Expression): Member | undefined {
  expression = unwrap(expression);
  if (ts.isPropertyAccessExpression(expression)) {
    return { receiver: expression.expression, name: expression.name.text, optional: ts.isOptionalChain(expression) };
  }
  if (ts.isElementAccessExpression(expression)) {
    const argument = expression.argumentExpression;
    return { receiver: expression.expression, name: ts.isStringLiteral(argument) ? argument.text : undefined, optional: ts.isOptionalChain(expression) };
  }
  return undefined;
}

function clientEvidence(
  index: SyntaxIndex, expression: ts.Expression, visited = new Set<ts.Symbol>(),
): readonly SourceReference[] | undefined {
  expression = unwrap(expression);
  if (ts.isNewExpression(expression)) {
    const constructor = index.externalImport(expression.expression);
    if (constructor?.module === "@prisma/client" && constructor.name === "PrismaClient") {
      return [index.reference(expression), ...constructor.evidence];
    }
    return undefined;
  }
  if (!ts.isIdentifier(expression) && !ts.isPropertyAccessExpression(expression)) return undefined;
  const binding = index.binding(expression);
  if (!binding || visited.has(binding.symbol) || visited.size === 32) return undefined;
  visited.add(binding.symbol);

  const declaration = binding.symbol.valueDeclaration;
  if (!declaration || !isConstBinding(declaration) || !ts.isIdentifier(declaration.name) || !declaration.initializer) return undefined;
  const evidence = clientEvidence(index, declaration.initializer, visited);
  return evidence && [...binding.evidence, index.reference(declaration), ...evidence];
}

function extractOperation(index: SyntaxIndex, call: ts.CallExpression, issues: AnalysisIssue[]): ClientOperation | undefined {
  const invoked = member(call.expression);
  if (!invoked) return undefined;
  const delegate = member(invoked.receiver);
  const evidence = delegate && clientEvidence(index, delegate.receiver);
  if (!delegate || !evidence) {
    const directClient = clientEvidence(index, invoked.receiver);
    if (directClient) {
      issues.push(issue("unsupported", "A direct Prisma client method does not identify a supported model delegate operation.",
        [index.reference(call), ...directClient]));
    }
    return undefined;
  }
  const references = [index.reference(call), ...evidence];
  if (ts.isOptionalChain(call) || invoked.optional || delegate.optional || !invoked.name || !delegate.name) {
    issues.push(issue("unsupported", "Optional or dynamically computed Prisma delegate access cannot be resolved.", references));
    return undefined;
  }
  if (!delegateOperations.has(invoked.name)) {
    issues.push(issue("unsupported", "Prisma delegate method is outside the supported model operations.", references));
    return undefined;
  }
  return { call, owner: enclosingCallable(call), delegate: delegate.name, operation: invoked.name, evidence: references };
}

export function extractPrisma(snapshot: RepositorySnapshot, index: SyntaxIndex): PrismaFacts {
  const issues: AnalysisIssue[] = [];
  const schema = extractSchema(snapshot, issues);
  const operationFacts: ClientOperation[] = [];
  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      const operation = extractOperation(index, node, issues);
      if (operation) operationFacts.push(operation);
    } else if (ts.isTaggedTemplateExpression(node)) {
      const tag = member(node.tag);
      const evidence = tag && clientEvidence(index, tag.receiver);
      if (evidence) issues.push(issue("unsupported", "Tagged Prisma client statements do not establish a model delegate operation.",
        [index.reference(node), ...evidence]));
    }
    ts.forEachChild(node, visit);
  }
  for (const source of index.sources) visit(source);
  return { ...schema, operationFacts, issues };
}

export function resolvePrisma(facts: PrismaFacts): PrismaResolution {
  const issues = [...facts.issues];
  const modelNames = new Map<string, ModelFact[]>();
  const delegates = new Map<string, ModelFact[]>();
  for (const fact of facts.modelFacts) {
    const name = fact.model.modelName;
    const delegate = name.charAt(0).toLowerCase() + name.slice(1);
    modelNames.set(name, [...(modelNames.get(name) ?? []), fact]);
    if (!fact.ignored) delegates.set(delegate, [...(delegates.get(delegate) ?? []), fact]);
  }

  const uniqueModels = facts.modelFacts.filter(({ model }) => modelNames.get(model.modelName)?.length === 1);
  const resolvedModels = new Map<ModelFact, PrismaModel>();
  for (const fact of uniqueModels) {
    const schemaFields = fact.model.schemaFields?.map((field) => {
      const targets = modelNames.get(field.type);
      return targets?.length === 1
        ? { ...field, isRelation: true, relationModel: targets[0]!.model.modelName }
        : field;
    });
    resolvedModels.set(fact, { ...fact.model, ...(schemaFields === undefined ? {} : { schemaFields }) });
  }
  for (const entries of modelNames.values()) {
    if (entries.length > 1) issues.push(issue("ambiguous", "Duplicate Prisma model declarations prevent model identity resolution.",
      entries.map(({ model }) => model.source)));
  }

  const operations: PrismaOperation[] = [];
  for (const operation of facts.operationFacts) {
    const candidates = delegates.get(operation.delegate) ?? [];
    const [candidate] = candidates;
    if (!facts.clientSchema.length) {
      issues.push(issue("unresolved", "No supported PostgreSQL Prisma schema could be tied to this generated client.", operation.evidence));
    } else if (candidates.length > 1) {
      issues.push(issue("ambiguous", "Multiple schema declarations could produce this Prisma delegate name.",
        [...operation.evidence, ...candidates.map(({ model }) => model.source)]));
    } else if (!candidate) {
      issues.push(issue("unresolved", "The Prisma delegate does not match an available model in the schema.", operation.evidence));
    } else {
      operations.push({
        ...operation,
        model: resolvedModels.get(candidate)!,
        evidence: [...operation.evidence, candidate.model.source, ...facts.clientSchema],
      });
    }
  }

  const relations: PrismaRelation[] = [];
  for (const fact of uniqueModels) {
    const model = resolvedModels.get(fact)!;
    const byTarget = new Map<string, SourceReference[]>();
    for (const field of fact.fields) {
      const targets = modelNames.get(field.type);
      if (!targets) continue;
      if (targets.length > 1) {
        issues.push(issue("ambiguous", "Prisma relation field refers to a duplicate model name.",
          [field.evidence, ...targets.map(({ model: target }) => target.source)]));
      } else {
        const found = byTarget.get(field.type) ?? [];
        found.push(field.evidence);
        byTarget.set(field.type, found);
      }
    }
    for (const [targetName, fieldsEvidence] of byTarget) {
      const targetFact = modelNames.get(targetName)![0]!;
      const target = resolvedModels.get(targetFact)!;
      relations.push({ source: model, target, evidence: [model.source, ...fieldsEvidence, target.source] });
    }
  }
  return { models: uniqueModels.map((fact) => resolvedModels.get(fact)!), operations, relations, issues };
}
