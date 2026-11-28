import { parseArgs } from "node:util";
import { open, unlink } from "node:fs/promises";
import type { ArchiveLimits } from "./archive.js";
import { importRepositoryInventory } from "./inventory.js";

const usage = `Usage: pnpm repo:import <GitHub repository URL> [options]

Options:
  --analyze                 Include local architecture facts, connections, and coverage
  --include-imports         Analyze file-level imports and re-exports alongside request flows
  --output <file>           Save UTF-8 JSON to a new file in the current directory or at a given path
  --max-compressed-bytes    Maximum compressed archive size
  --max-expanded-bytes      Maximum decompressed tar size
  --max-entries             Maximum number of archive entries
  --max-files               Maximum number of retained source files
  --max-file-bytes          Maximum size of an individual regular file
  --timeout-ms              Time budget for the entire import
  --help                    Show this help`;

const archiveOptions = {
  "max-compressed-bytes": "maxCompressedBytes",
  "max-expanded-bytes": "maxExpandedBytes",
  "max-entries": "maxEntries",
  "max-files": "maxFiles",
  "max-file-bytes": "maxFileBytes",
} as const satisfies Record<string, keyof ArchiveLimits>;

function parsePositiveInteger(flag: string, value: string): number {
  const parsed = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(parsed)) {
    throw new Error(`--${flag} must be a positive integer.`);
  }
  return parsed;
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      analyze: { type: "boolean" },
      "include-imports": { type: "boolean" },
      output: { type: "string" },
      "max-compressed-bytes": { type: "string" },
      "max-expanded-bytes": { type: "string" },
      "max-entries": { type: "string" },
      "max-files": { type: "string" },
      "max-file-bytes": { type: "string" },
      "timeout-ms": { type: "string" },
      help: { type: "boolean" },
    },
  });

  if (values.help) {
    console.log(usage);
    return;
  }

  const [url] = positionals;
  if (!url || positionals.length !== 1) {
    throw new Error(usage);
  }

  const configuredLimits: [keyof ArchiveLimits, number][] = [];
  for (const flag of Object.keys(archiveOptions) as (keyof typeof archiveOptions)[]) {
    const value = values[flag];
    if (value !== undefined) {
      configuredLimits.push([archiveOptions[flag], parsePositiveInteger(flag, value)]);
    }
  }

  const timeout = values["timeout-ms"];
  const { snapshot, repositoryUrl, defaultBranch, archiveMetrics } = await importRepositoryInventory(url, {
    limits: Object.fromEntries(configuredLimits),
    ...(timeout === undefined ? {} : { timeoutMs: parsePositiveInteger("timeout-ms", timeout) }),
  });

  const analysis = values.analyze || values["include-imports"]
    ? (await import("./analysis/analyze.js")).analyzeRepository(snapshot, { includeImports: values["include-imports"] === true })
    : undefined;
  const json = JSON.stringify({
    repository: { ...snapshot.repository, url: repositoryUrl, defaultBranch },
    archive: archiveMetrics,
    files: snapshot.files.map(({ id, contentId, path }) => ({ id, contentId, path })),
    ...(analysis ? { analysis } : {}),
  }, null, 2);
  if (values.output === undefined) {
    console.log(json);
    return;
  }
  const file = await open(values.output, "wx", 0o600).catch((error: NodeJS.ErrnoException) => {
    throw new Error(error.code === "EEXIST" ? "Output file already exists. Choose a new filename." :
      "Unable to create the output file. Check the directory and write permissions.");
  });
  try {
    await file.writeFile(json + "\n", "utf8");
  } catch {
    await file.close();
    await unlink(values.output);
    throw new Error("Writing the analysis file failed.");
  }
  await file.close();
  console.error("Saved CodeScope JSON.");
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Repository import failed.");
  process.exitCode = 1;
}
