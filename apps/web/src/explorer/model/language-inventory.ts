import type { ExplorerDataset } from "../data/types";

export type SourceAnalysisMode = "trace-capable" | "inventory-only" | "project-config";

export interface LanguageInventoryEntry {
  readonly language: string;
  readonly mode: SourceAnalysisMode;
  readonly files: readonly string[];
}

interface LanguageDefinition {
  readonly language: string;
  readonly mode: SourceAnalysisMode;
  readonly matches: (path: string) => boolean;
}

const LANGUAGE_DEFINITIONS: readonly LanguageDefinition[] = [
  {
    language: "TypeScript / JavaScript",
    mode: "trace-capable",
    matches: (path) => /\.(?:[cm]?[jt]sx?)$/iu.test(path),
  },
  { language: "Java", mode: "inventory-only", matches: (path) => /\.java$/iu.test(path) },
  { language: "Python", mode: "inventory-only", matches: (path) => /\.py$/iu.test(path) },
  { language: "Go", mode: "inventory-only", matches: (path) => /\.go$/iu.test(path) },
  { language: "Rust", mode: "inventory-only", matches: (path) => /\.rs$/iu.test(path) },
  { language: "C#", mode: "inventory-only", matches: (path) => /\.cs$/iu.test(path) },
  { language: "Kotlin", mode: "inventory-only", matches: (path) => /\.kts?$/iu.test(path) && !/build\.gradle\.kts$|settings\.gradle\.kts$/iu.test(path) },
  { language: "Swift", mode: "inventory-only", matches: (path) => /\.swift$/iu.test(path) },
  { language: "PHP", mode: "inventory-only", matches: (path) => /\.php$/iu.test(path) },
  { language: "Ruby", mode: "inventory-only", matches: (path) => /\.rb$/iu.test(path) },
  { language: "Scala", mode: "inventory-only", matches: (path) => /\.(?:scala|sc)$/iu.test(path) },
  { language: "C / C++", mode: "inventory-only", matches: (path) => /\.(?:c|h|cc|cpp|cxx|hh|hpp|hxx)$/iu.test(path) },
  { language: "SQL", mode: "inventory-only", matches: (path) => /\.sql$/iu.test(path) },
  { language: "GraphQL", mode: "inventory-only", matches: (path) => /\.(?:graphql|gql)$/iu.test(path) },
  { language: "Protocol Buffers", mode: "inventory-only", matches: (path) => /\.proto$/iu.test(path) },
  { language: "Prisma", mode: "trace-capable", matches: (path) => /\.prisma$/iu.test(path) },
  {
    language: "Project configuration",
    mode: "project-config",
    matches: (path) => /(?:^|\/)(?:package\.json|jsconfig\.json|tsconfig(?:\..+)?\.json|pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|go\.mod|cargo\.toml|pyproject\.toml|requirements\.txt|gemfile|composer\.json)$/iu.test(path),
  },
];

export function sourcePathsForDataset(dataset: ExplorerDataset): readonly string[] {
  if (dataset.files) return dataset.files.map((file) => file.path);
  return [...new Set(dataset.result.nodes.map((node) => node.source.path))];
}

export function buildLanguageInventory(paths: readonly string[]): readonly LanguageInventoryEntry[] {
  const grouped = new Map<string, { definition: LanguageDefinition; files: string[] }>();
  const definitions = new Map(LANGUAGE_DEFINITIONS.map((definition) => [definition.language, definition]));

  for (const path of paths) {
    const definition = LANGUAGE_DEFINITIONS.find((item) => item.matches(path)) ?? {
      language: "Other retained source",
      mode: "inventory-only" as const,
      matches: () => false,
    };
    const group = grouped.get(definition.language);
    if (group) group.files.push(path);
    else grouped.set(definition.language, { definition, files: [path] });
  }

  return [...grouped.values()]
    .map(({ definition, files }) => ({
      language: definition.language,
      mode: definitions.get(definition.language)?.mode ?? definition.mode,
      files: files.sort((first, second) => first.localeCompare(second)),
    }))
    .sort((first, second) => second.files.length - first.files.length || first.language.localeCompare(second.language));
}
