import { posix } from "node:path";
import ts from "typescript";
import { createSourceReference, type RepositoryFile, type RepositorySnapshot, type SourceReference } from "../evidence.js";
import type { AnalysisIssue } from "./types.js";

export interface SymbolBinding {
  readonly symbol: ts.Symbol;
  readonly evidence: readonly SourceReference[];
}

export interface ExternalImport {
  readonly module: string;
  readonly name: string;
  readonly evidence: readonly SourceReference[];
}

export interface SyntaxIndex {
  readonly sources: readonly ts.SourceFile[];
  readonly checker: ts.TypeChecker;
  readonly issues: readonly AnalysisIssue[];
  reference(node: ts.Node): SourceReference;
  binding(node: ts.Node): SymbolBinding | undefined;
  externalImport(node: ts.Node): ExternalImport | undefined;
  exported(source: ts.SourceFile, name: string): SymbolBinding | undefined;
  localModule(specifier: ts.StringLiteralLike): { source: ts.SourceFile; evidence: readonly SourceReference[] } | undefined;
}

interface Alias {
  readonly prefix: string;
  readonly suffix: string | undefined;
  readonly targets: readonly string[];
  readonly evidence: SourceReference;
}

interface Config {
  readonly base: string | undefined;
  readonly aliases: readonly Alias[];
  readonly baseEvidence: SourceReference | undefined;
}

type ModuleTarget =
  | { kind: "local"; path: string; evidence: readonly SourceReference[] }
  | { kind: "external" }
  | { kind: "missing" };

type Trace = (
  | { kind: "symbol"; symbol: ts.Symbol }
  | { kind: "external"; module: string; name: string }
  | { kind: "namespace"; source: ts.SourceFile }
) & { evidence: readonly SourceReference[] };

interface TraceState {
  readonly visited: Set<ts.Symbol | string>;
  remaining: number;
  ambiguous: boolean;
  incompleteStar: boolean;
}

const sourceExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/u;
const implicitExtensions = [".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"];
const runtimePackages = new Set(["express", "express-async-handler", "@prisma/client", "next", "react", "react-dom",
  "react-router", "react-router-dom", "axios"]);

export function createSyntaxIndex(snapshot: RepositorySnapshot): SyntaxIndex {
  const issues: AnalysisIssue[] = [];
  const files = new Map(snapshot.files.map((file) => [`/${file.path}`, file]));
  const eligibleSources = new Map([...files].filter(([path]) => sourceExtension.test(path) && !path.split("/").includes("node_modules")));
  const invalidSources = new Set<string>();
  const configs = new Map<string, Config>();
  for (const file of snapshot.files) {
    const name = posix.basename(file.path);
    if (name === "tsconfig.json" || name === "jsconfig.json") {
      const directory = posix.dirname(`/${file.path}`);
      if (name === "jsconfig.json" && files.has(posix.join(directory, "tsconfig.json"))) {
        issues.push(issue("skipped", "This jsconfig.json is superseded by a tsconfig.json in the same directory.", [fileReference(file)]));
      } else {
        configs.set(directory, readConfig(file, directory, issues));
      }
    } else if (/^tsconfig\..+\.json$/u.test(name)) {
      issues.push(issue("skipped", "Only tsconfig.json or jsconfig.json can configure snapshot module resolution.", [fileReference(file)]));
    } else if (sourceExtension.test(name) && !eligibleSources.has(`/${file.path}`)) {
      issues.push(issue("skipped", "Dependency sources are outside the snapshot module-resolution scope.", [fileReference(file)]));
    }
  }

  const moduleCache = new Map<string, ModuleTarget>();
  function nearestConfig(from: string): Config | undefined {
    let directory = posix.dirname(from);
    while (true) {
      const config = configs.get(directory);
      if (config || directory === "/") return config;
      directory = posix.dirname(directory);
    }
  }

  function probe(path: string | undefined): string | undefined {
    if (!path) return undefined;
    const extension = posix.extname(path);
    const alternatives: Record<string, readonly string[]> = {
      ".js": [".ts", ".tsx", ".d.ts"], ".jsx": [".tsx", ".ts", ".d.ts"],
      ".mjs": [".mts", ".d.mts"], ".cjs": [".cts", ".d.cts"],
    };
    const substitute = alternatives[extension];
    const candidates = sourceExtension.test(path)
      ? [...(substitute?.map((suffix) => path.slice(0, -extension.length) + suffix) ?? []), path]
      : [path, ...implicitExtensions.map((suffix) => path + suffix), ...implicitExtensions.map((suffix) => posix.join(path, `index${suffix}`))];
    return candidates.find((candidate) => eligibleSources.has(candidate));
  }

  function resolveModule(from: string, specifier: string): ModuleTarget {
    const cacheKey = `${from}\0${specifier}`;
    const cached = moduleCache.get(cacheKey);
    if (cached) return cached;
    const result = findModule(from, specifier);
    const resolved = result.kind === "local" && invalidSources.has(result.path) ? { kind: "missing" } as const : result;
    moduleCache.set(cacheKey, resolved);
    return resolved;
  }

  function findModule(from: string, specifier: string): ModuleTarget {
    if (/^\.{1,2}(?:\/|$)/u.test(specifier)) {
      const path = probe(virtualJoin(posix.dirname(from), specifier));
      return path ? { kind: "local", path, evidence: [] } : { kind: "missing" };
    }
    if (specifier.startsWith("/") || specifier.startsWith("#") || /[\\:\0]/u.test(specifier)) {
      return { kind: "missing" };
    }
    const config = nearestConfig(from);
    if (config?.base) {
      for (const alias of config.aliases) {
        const value = aliasMatch(alias, specifier);
        if (value === undefined) continue;
        for (const target of alias.targets) {
          const path = probe(virtualJoin(config.base, target.replace("*", () => value)));
          if (path) return { kind: "local", path, evidence: [alias.evidence] };
        }
        return { kind: "missing" };
      }
      if (config.baseEvidence) {
        const path = probe(virtualJoin(config.base, specifier));
        if (path) return { kind: "local", path, evidence: [config.baseEvidence] };
      }
    }
    return { kind: "external" };
  }

  const sourceFiles = new Map<string, ts.SourceFile>();
  const host: ts.CompilerHost = {
    getSourceFile(path, languageVersion) {
      if (invalidSources.has(path)) return undefined;
      const cached = sourceFiles.get(path);
      if (cached) return cached;
      const input = eligibleSources.get(path);
      if (!input) return undefined;
      const source = ts.createSourceFile(path, input.text, languageVersion, true);
      sourceFiles.set(path, source);
      return source;
    },
    getDefaultLibFileName: () => "/__codescope_no_default_library__.d.ts",
    writeFile() {},
    getCurrentDirectory: () => "/",
    getDirectories: () => [],
    getCanonicalFileName: (path) => path,
    getNewLine: () => "\n",
    useCaseSensitiveFileNames: () => true,
    fileExists: (path) => !invalidSources.has(path) && eligibleSources.has(path),
    readFile: (path) => invalidSources.has(path) ? undefined : eligibleSources.get(path)?.text,
    resolveModuleNames: (names, from) => names.map((name) => {
      const target = resolveModule(from, name);
      return target.kind === "local" ? { resolvedFileName: target.path } : undefined;
    }),
  };
  const compilerOptions: ts.CompilerOptions = {
    noLib: true, types: [], noEmit: true, allowJs: true, disableSizeLimit: true,
    target: ts.ScriptTarget.Latest, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.Preserve,
  };
  const sourceNames = [...eligibleSources.keys()];
  let program = ts.createProgram(sourceNames, compilerOptions, host);
  for (const source of program.getSourceFiles()) {
    const [diagnostic] = program.getSyntacticDiagnostics(source);
    const input = files.get(source.fileName);
    if (!diagnostic || !input) continue;
    invalidSources.add(source.fileName);
    const start = diagnostic.start ?? 0;
    issues.push(issue("unsupported", `Source skipped due to a TypeScript syntax error (${diagnostic.code}).`, [
      createSourceReference(input, start, Math.min(start + (diagnostic.length ?? 0), input.text.length)),
    ]));
  }
  if (invalidSources.size) {
    moduleCache.clear();
    program = ts.createProgram(sourceNames.filter((path) => !invalidSources.has(path)), compilerOptions, host);
  }
  const sources = sourceNames.flatMap((name) => program.getSourceFile(name) ?? []);
  const checker = program.getTypeChecker();

  function reference(node: ts.Node): SourceReference {
    const source = node.getSourceFile();
    const input = files.get(source.fileName);
    if (!input) throw new TypeError("Source reference is outside the imported repository snapshot.");
    return createSourceReference(input, node.getStart(source), node.getEnd());
  }

  function traceNode(node: ts.Node, state: TraceState): Trace | undefined {
    if (state.remaining-- <= 0) return undefined;
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) {
      return traceNode(node.expression, state);
    }
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name) && !node.questionDotToken) {
      const receiver = traceNode(node.expression, state);
      if (receiver?.kind === "namespace") {
        return prefixTrace(traceExport(receiver.source, node.name.text, state), receiver.evidence);
      }
      if (receiver?.kind === "external" && (receiver.name === "*" || receiver.name === "default")) {
        return { ...receiver, name: node.name.text };
      }
      const declaration = receiver?.kind === "symbol" ? receiver.symbol.valueDeclaration : undefined;
      const value = declaration && (ts.isVariableDeclaration(declaration) && ts.isIdentifier(declaration.name) &&
          ts.isVariableDeclarationList(declaration.parent) && (declaration.parent.flags & ts.NodeFlags.Const)
        ? declaration.initializer : ts.isExportAssignment(declaration) && !declaration.isExportEquals ? declaration.expression : undefined);
      if (value && ts.isObjectLiteralExpression(value)) {
        return prefixTrace(traceObjectMember(value, node.name.text, state), receiver!.evidence);
      }
      return undefined;
    }
    if (ts.isCallExpression(node)) {
      const specifier = requireSpecifier(node);
      if (specifier) {
        const target = resolveModule(node.getSourceFile().fileName, specifier.text);
        if (target.kind === "external") return traceModuleExport(specifier, "default", node, state);
        const source = target.kind === "local" ? program.getSourceFile(target.path) : undefined;
        if (source) {
          const assignments = commonJsExports(source);
          if (assignments.length === 0 || (assignments.length === 1 && ts.isObjectLiteralExpression(assignments[0]!.right))) {
            return traceModuleExport(specifier, "*", node, state);
          }
        }
        return traceModuleExport(specifier, "default", node, state);
      }
    }
    const symbol = checker.getSymbolAtLocation(node);
    return symbol && traceSymbol(symbol, state);
  }

  function traceSymbol(symbol: ts.Symbol, state: TraceState): Trace | undefined {
    if (state.remaining-- <= 0 || state.visited.has(symbol)) return undefined;
    state.visited.add(symbol);
    try {
      const [site, competing] = symbol.declarations ?? [];
      const required = !competing && site && traceRequireBinding(site, state);
      if (required) return required;
      if (symbol.flags & ts.SymbolFlags.Alias) {
        const declaration = site;
        if (!declaration || competing) return undefined;
        if (ts.isImportSpecifier(declaration)) {
          const clause = declaration.parent.parent;
          if (declaration.isTypeOnly || clause.isTypeOnly) return undefined;
          return traceImport(clause.parent, (declaration.propertyName ?? declaration.name).text, state);
        }
        if (ts.isImportClause(declaration) && !declaration.isTypeOnly) {
          return traceImport(declaration.parent, "default", state);
        }
        if (ts.isNamespaceImport(declaration) && !declaration.parent.isTypeOnly) {
          return traceImport(declaration.parent.parent, "*", state);
        }
        if (ts.isExportSpecifier(declaration)) return traceNamedExport(declaration, state);
        return undefined;
      }
      const canonical = checker.getExportSymbolOfSymbol(symbol);
      const declaration = canonical.valueDeclaration;
      if (!declaration || !eligibleSources.has(declaration.getSourceFile().fileName)) return undefined;
      if (ts.isVariableDeclaration(declaration) && ts.isVariableDeclarationList(declaration.parent) &&
          (declaration.parent.flags & ts.NodeFlags.Const) && declaration.initializer &&
          isAliasExpression(declaration.initializer)) {
        return prefixTrace(traceNode(declaration.initializer, state), [reference(declaration)]);
      }
      return { kind: "symbol", symbol: canonical, evidence: [] };
    } finally {
      state.visited.delete(symbol);
    }
  }

  function traceRequireBinding(declaration: ts.Declaration, state: TraceState): Trace | undefined {
    const element = ts.isBindingElement(declaration) && ts.isObjectBindingPattern(declaration.parent) &&
      !declaration.dotDotDotToken && !declaration.initializer ? declaration : undefined;
    const variable = element ? element.parent.parent : declaration;
    if (!ts.isVariableDeclaration(variable) || !ts.isVariableDeclarationList(variable.parent) ||
        !(variable.parent.flags & ts.NodeFlags.Const) || !variable.initializer ||
        !ts.isCallExpression(variable.initializer) || !requireSpecifier(variable.initializer)) return undefined;
    if (!element) return prefixTrace(traceNode(variable.initializer, state), [reference(variable)]);
    const name = element.propertyName ?? element.name;
    const specifier = requireSpecifier(variable.initializer)!;
    return ts.isIdentifier(name) || ts.isStringLiteral(name)
      ? traceModuleExport(specifier, name.text, variable, state) : undefined;
  }

  function unshadowed(node: ts.Identifier): boolean {
    return !checker.getSymbolAtLocation(node)?.declarations?.length;
  }

  function requireSpecifier(call: ts.CallExpression): ts.StringLiteralLike | undefined {
    const [specifier] = call.arguments;
    if (!call.questionDotToken && call.arguments.length === 1 && specifier && ts.isStringLiteralLike(specifier) &&
        ts.isIdentifier(call.expression) && call.expression.text === "require" && unshadowed(call.expression)) return specifier;
  }

  const commonJsCache = new WeakMap<ts.SourceFile, ts.BinaryExpression[]>();
  function commonJsExports(source: ts.SourceFile): ts.BinaryExpression[] {
    const existing = commonJsCache.get(source);
    if (existing) return existing;
    const assignments = source.statements.flatMap((statement) => {
      if (!ts.isExpressionStatement(statement)) return [];
      const expression = statement.expression;
      if (!ts.isBinaryExpression(expression) || expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return [];
      const { left } = expression;
      if (!ts.isPropertyAccessExpression(left) || left.name.text !== "exports" || !ts.isIdentifier(left.expression) ||
          left.expression.text !== "module") return [];
      const receiver = left.expression;
      const declarations = checker.getSymbolAtLocation(receiver)?.declarations ?? [];
      return declarations.every((declaration) => declaration === receiver || declaration === expression ||
        (ts.isBinaryExpression(declaration) && declaration.left === left))
        ? [expression] : [];
    });
    commonJsCache.set(source, assignments);
    return assignments;
  }

  function traceObjectMember(object: ts.ObjectLiteralExpression, name: string, state: TraceState): Trace | undefined {
    // Spreads and computed keys could override any earlier member.
    if (object.properties.some((property) => !property.name || ts.isComputedPropertyName(property.name))) return undefined;
    const property = object.properties.findLast((item) =>
      item.name && (ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) && item.name.text === name);
    if (!property) return undefined;
    if (ts.isShorthandPropertyAssignment(property)) {
      const symbol = checker.getShorthandAssignmentValueSymbol(property);
      return symbol && prefixTrace(traceSymbol(symbol, state), [reference(property)]);
    }
    if (ts.isMethodDeclaration(property) || (ts.isPropertyAssignment(property) &&
        (ts.isArrowFunction(property.initializer) || ts.isFunctionExpression(property.initializer)))) {
      const symbol = checker.getSymbolAtLocation(property.name);
      return symbol && { kind: "symbol", symbol, evidence: [reference(property)] };
    }
    return ts.isPropertyAssignment(property)
      ? prefixTrace(traceNode(property.initializer, state), [reference(property)])
      : undefined;
  }

  function traceImport(statement: ts.ImportDeclaration | ts.JSDocImportTag, name: string, state: TraceState): Trace | undefined {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) return undefined;
    return traceModuleExport(statement.moduleSpecifier, name, statement, state);
  }

  function traceModuleExport(specifier: ts.StringLiteralLike, name: string, site: ts.Node, state: TraceState): Trace | undefined {
    const target = resolveModule(specifier.getSourceFile().fileName, specifier.text);
    if (target.kind === "external") {
      return { kind: "external", module: specifier.text, name, evidence: [reference(site)] };
    }
    if (target.kind !== "local") return undefined;
    const source = program.getSourceFile(target.path);
    if (!source) return undefined;
    const proof = [reference(site), ...target.evidence];
    if (name === "*") return { kind: "namespace", source, evidence: proof };
    return prefixTrace(traceExport(source, name, state), proof);
  }

  function traceNamedExport(declaration: ts.ExportSpecifier, state: TraceState): Trace | undefined {
    const statement = declaration.parent.parent;
    if (declaration.isTypeOnly || statement.isTypeOnly) return undefined;
    const specifier = statement.moduleSpecifier;
    if (specifier && ts.isStringLiteralLike(specifier)) {
      return traceModuleExport(specifier, (declaration.propertyName ?? declaration.name).text, statement, state);
    }
    const target = checker.getExportSpecifierLocalTargetSymbol(declaration);
    return target && prefixTrace(traceSymbol(target, state), [reference(statement)]);
  }

  function traceExport(source: ts.SourceFile, name: string, state: TraceState): Trace | undefined {
    const key = `${source.fileName}\0${name}`;
    if (state.remaining-- <= 0 || state.visited.has(key)) return undefined;
    state.visited.add(key);
    try {
      const stars: ts.ExportDeclaration[] = [];
      const direct: (Trace | undefined)[] = [];
      const commonJs = commonJsExports(source);
      if (commonJs.length === 1) {
        const assignment = commonJs[0]!;
        if (name === "default") direct.push(prefixTrace(traceNode(assignment.right, state), [reference(assignment)]));
        else if (ts.isObjectLiteralExpression(assignment.right)) {
          direct.push(prefixTrace(traceObjectMember(assignment.right, name, state), [reference(assignment)]));
        }
      } else if (commonJs.length > 1) {
        state.ambiguous = true;
        return undefined;
      }
      for (const statement of source.statements) {
        if (ts.isExportDeclaration(statement)) {
          if (statement.isTypeOnly) continue;
          const clause = statement.exportClause;
          if (clause && ts.isNamedExports(clause)) {
            for (const item of clause.elements) {
              if (!item.isTypeOnly && item.name.text === name) direct.push(traceNamedExport(item, state));
            }
          } else if (clause && clause.name.text === name && statement.moduleSpecifier && ts.isStringLiteralLike(statement.moduleSpecifier)) {
            direct.push(traceModuleExport(statement.moduleSpecifier, "*", statement, state));
          } else if (!clause && statement.moduleSpecifier) {
            stars.push(statement);
          }
          continue;
        }
        if (name === "default" && ts.isExportAssignment(statement) && !statement.isExportEquals) {
          const trace = traceNode(statement.expression, state);
          if (trace) direct.push(prefixTrace(trace, [reference(statement)]));
          else {
            const module = checker.getSymbolAtLocation(source);
            const exported = module?.exports?.get(ts.InternalSymbolName.Default);
            direct.push(exported && { kind: "symbol", symbol: exported, evidence: [reference(statement)] });
          }
          continue;
        }
        if (!ts.canHaveModifiers(statement)) continue;
        const modifiers = ts.getModifiers(statement);
        if (!modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
        if (modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)) {
          if (name !== "default") continue;
          const module = checker.getSymbolAtLocation(source);
          const symbol = module?.exports?.get(ts.InternalSymbolName.Default);
          direct.push(symbol && traceSymbol(symbol, state));
        } else if (ts.isVariableStatement(statement)) {
          for (const declaration of statement.declarationList.declarations) {
            if (ts.isIdentifier(declaration.name) && declaration.name.text === name) direct.push(traceNode(declaration.name, state));
          }
        } else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) && statement.name?.text === name) {
          direct.push(traceNode(statement.name, state));
        }
      }
      if (direct.length > 1) {
        state.ambiguous = true;
        return undefined;
      }
      if (direct.length === 1) return direct[0];
      if (name === "default") return undefined;
      let match: Trace | undefined;
      for (const statement of stars) {
        const specifier = statement.moduleSpecifier;
        if (!specifier || !ts.isStringLiteralLike(specifier)) continue;
        // An unknown external star could also export this name, so it cannot support a confirmed binding.
        if (resolveModule(source.fileName, specifier.text).kind !== "local") {
          state.incompleteStar = true;
          return undefined;
        }
        const trace = traceModuleExport(specifier, name, statement, state);
        if (!trace) continue;
        if (match && !sameTrace(match, trace)) {
          state.ambiguous = true;
          return undefined;
        }
        match ??= trace;
      }
      return state.remaining > 0 && !state.incompleteStar ? match : undefined;
    } finally {
      state.visited.delete(key);
    }
  }

  for (const source of sources) {
    for (const statement of source.statements) {
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          const initializer = declaration.initializer;
          const specifier = initializer && ts.isCallExpression(initializer) && requireSpecifier(initializer);
          if (specifier && resolveModule(source.fileName, specifier.text).kind === "missing") {
            issues.push(issue("unresolved", "The required module does not resolve to an eligible file in the imported snapshot.", [reference(specifier)]));
          }
        }
      }
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      const specifier = statement.moduleSpecifier;
      if (!specifier || !ts.isStringLiteralLike(specifier)) continue;
      if ((ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly) ||
          (ts.isExportDeclaration(statement) && statement.isTypeOnly)) continue;
      const target = resolveModule(source.fileName, specifier.text);
      if (target.kind === "missing") {
        issues.push(issue("unresolved", "The module specifier does not resolve to an eligible file in the imported snapshot.", [reference(specifier)]));
      } else if (target.kind === "external" && !runtimePackages.has(specifier.text.split("/").slice(0, specifier.text.startsWith("@") ? 2 : 1).join("/"))) {
        issues.push(issue("skipped", "Source for this external package is outside the imported snapshot.", [reference(specifier)]));
      } else if (target.kind === "local" && ts.isImportDeclaration(statement)) {
        const clause = statement.importClause;
        const names = clause?.name ? [clause.name] : [];
        if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          names.push(...clause.namedBindings.elements.filter((entry) => !entry.isTypeOnly).map((entry) => entry.name));
        }
        for (const name of names) {
          const state = newTraceState();
          const trace = traceNode(name, state);
          if (!trace || state.ambiguous) {
            issues.push(issue(state.ambiguous ? "ambiguous" : "unresolved", state.ambiguous
              ? "Multiple exports can supply this imported value."
              : "The imported name does not resolve to a supported value export in the snapshot.", [reference(name)]));
          }
        }
      }
    }
  }

  const resolutionCache = new WeakMap<ts.Node, Trace | undefined>();
  function resolve(node: ts.Node): Trace | undefined {
    if (!resolutionCache.has(node)) {
      const state = newTraceState();
      const result = traceNode(node, state);
      resolutionCache.set(node, state.ambiguous ? undefined : result);
    }
    return resolutionCache.get(node);
  }
  return {
    sources, checker, issues, reference,
    binding(node) {
      const result = resolve(node);
      return result?.kind === "symbol" ? { symbol: result.symbol, evidence: result.evidence } : undefined;
    },
    externalImport(node) {
      const result = resolve(node);
      return result?.kind === "external" ? { module: result.module, name: result.name, evidence: result.evidence } : undefined;
    },
    exported(source, name) {
      const state = newTraceState();
      const result = traceExport(source, name, state);
      return !state.ambiguous && result?.kind === "symbol" ? { symbol: result.symbol, evidence: result.evidence } : undefined;
    },
    localModule(specifier) {
      const target = resolveModule(specifier.getSourceFile().fileName, specifier.text);
      if (target.kind !== "local") return undefined;
      const source = program.getSourceFile(target.path);
      return source && { source, evidence: [reference(specifier), ...target.evidence] };
    },
  };
}

function newTraceState(): TraceState {
  return { visited: new Set(), remaining: 256, ambiguous: false, incompleteStar: false };
}

function prefixTrace(trace: Trace | undefined, evidence: readonly SourceReference[]): Trace | undefined {
  return trace && { ...trace, evidence: [...evidence, ...trace.evidence] };
}

function sameTrace(first: Trace, second: Trace): boolean {
  if (first.kind === "symbol" && second.kind === "symbol") return first.symbol === second.symbol;
  if (first.kind === "external" && second.kind === "external") return first.module === second.module && first.name === second.name;
  return first.kind === "namespace" && second.kind === "namespace" && first.source === second.source;
}

function isAliasExpression(expression: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) ||
      ts.isSatisfiesExpression(expression) || ts.isNonNullExpression(expression)) return isAliasExpression(expression.expression);
  return ts.isIdentifier(expression) || ts.isPropertyAccessExpression(expression);
}

function virtualJoin(base: string, relative: string): string | undefined {
  if (relative.startsWith("/") || /[\\:\0]/u.test(relative)) return undefined;
  const segments = base.split("/").filter(Boolean);
  for (const segment of relative.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!segments.length) return undefined;
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return `/${segments.join("/")}`;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function own(object: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(object, key) ? object[key] : undefined;
}

function readConfig(file: RepositoryFile, directory: string, issues: AnalysisIssue[]): Config {
  const configEvidence = fileReference(file);
  const parsed = ts.parseConfigFileTextToJson(file.path, file.text);
  const config = record(parsed.config);
  if (!config || parsed.error) {
    issues.push(issue("unsupported", "The project compiler configuration could not be parsed.", [configEvidence]));
    return { aliases: [], base: undefined, baseEvidence: undefined };
  }
  const options = record(own(config, "compilerOptions")) ?? {};
  for (const key of ["extends", "references"]) {
    if (Object.hasOwn(config, key)) issues.push(issue("skipped", `Compiler config '${key}' is outside snapshot resolution.`, [configEvidence]));
  }
  for (const key of ["plugins", "rootDirs", "moduleSuffixes", "customConditions"]) {
    if (Object.hasOwn(options, key)) issues.push(issue("skipped", `Compiler option '${key}' is outside snapshot resolution.`, [configEvidence]));
  }
  const baseOption = own(options, "baseUrl");
  const base = typeof baseOption === "string" ? virtualJoin(directory, baseOption) : directory;
  if (baseOption !== undefined && (typeof baseOption !== "string" || !base)) {
    issues.push(issue("unsupported", "The configured baseUrl does not identify a directory inside the snapshot.", [configEvidence]));
    return { aliases: [], base: undefined, baseEvidence: undefined };
  }
  const aliases: Alias[] = [];
  const pathOption = own(options, "paths");
  const paths = record(pathOption);
  if (pathOption !== undefined && !paths) issues.push(issue("unsupported", "Compiler paths must be a JSON object.", [configEvidence]));
  const pathEntries = Object.entries(paths ?? {});
  if (pathEntries.length > 64) {
    issues.push(issue("unsupported", "Compiler paths exceeds the limit of 64 alias patterns.", [configEvidence]));
  } else for (const [key, value] of pathEntries) {
    const [prefix = "", suffix, extra] = key.split("*");
    if (!key || /[\\:\0]/u.test(key) || extra !== undefined || !Array.isArray(value) || !value.length || value.length > 8 ||
        !value.every((target) => typeof target === "string" && target.length > 0 && typeof base === "string" &&
          virtualJoin(base, target) !== undefined && target.split("*").length <= (suffix === undefined ? 1 : 2))) {
      issues.push(issue("unsupported", "Compiler paths contains an unsupported alias pattern or target.", [configEvidence]));
      continue;
    }
    aliases.push({ prefix, suffix, targets: value as string[], evidence: configEvidence });
  }
  aliases.sort((first, second) => Number(second.suffix === undefined) - Number(first.suffix === undefined) || second.prefix.length - first.prefix.length);
  return { aliases, base, baseEvidence: typeof baseOption === "string" ? configEvidence : undefined };
}

function aliasMatch(alias: Alias, specifier: string): string | undefined {
  if (alias.suffix === undefined) return alias.prefix === specifier ? "" : undefined;
  if (specifier.length < alias.prefix.length + alias.suffix.length ||
      !specifier.startsWith(alias.prefix) || !specifier.endsWith(alias.suffix)) return undefined;
  return specifier.slice(alias.prefix.length, specifier.length - alias.suffix.length);
}

function fileReference(file: RepositoryFile): SourceReference {
  return createSourceReference(file, 0, file.text.length);
}

function issue(status: AnalysisIssue["status"], reason: string, evidence: readonly SourceReference[]): AnalysisIssue {
  return { layer: "index", status, reason, evidence };
}
