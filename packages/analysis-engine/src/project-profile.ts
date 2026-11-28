import type { RepositorySnapshot } from "./evidence.js";

export interface DetectedFrameworkSignal {
  readonly name: string;
  readonly category: "frontend" | "backend" | "database" | "language" | "styling" | "testing" | "tooling";
}

export interface PackageManifestSummary {
  readonly path: string;
  readonly name?: string;
  readonly description?: string;
  readonly frameworks: readonly DetectedFrameworkSignal[];
  readonly scripts: readonly string[];
}

export interface RepositoryProjectProfile {
  readonly packages: readonly PackageManifestSummary[];
  readonly readmePath?: string;
  readonly readmeSummary?: string;
}

const KNOWN_FRAMEWORK_PACKAGES: Readonly<Record<string, DetectedFrameworkSignal>> = {
  next: { name: "Next.js", category: "frontend" },
  react: { name: "React", category: "frontend" },
  "react-dom": { name: "React DOM", category: "frontend" },
  vue: { name: "Vue", category: "frontend" },
  svelte: { name: "Svelte", category: "frontend" },
  "@angular/core": { name: "Angular", category: "frontend" },
  "@xyflow/react": { name: "React Flow", category: "frontend" },
  express: { name: "Express", category: "backend" },
  fastify: { name: "Fastify", category: "backend" },
  hono: { name: "Hono", category: "backend" },
  koa: { name: "Koa", category: "backend" },
  "@nestjs/core": { name: "NestJS", category: "backend" },
  prisma: { name: "Prisma", category: "database" },
  "@prisma/client": { name: "Prisma Client", category: "database" },
  "drizzle-orm": { name: "Drizzle ORM", category: "database" },
  mongoose: { name: "Mongoose", category: "database" },
  typeorm: { name: "TypeORM", category: "database" },
  pg: { name: "PostgreSQL (pg)", category: "database" },
  typescript: { name: "TypeScript", category: "language" },
  tailwindcss: { name: "Tailwind CSS", category: "styling" },
  "@playwright/test": { name: "Playwright", category: "testing" },
  vitest: { name: "Vitest", category: "testing" },
  jest: { name: "Jest", category: "testing" },
  zod: { name: "Zod", category: "tooling" },
  vite: { name: "Vite", category: "tooling" },
};

function sanitizeReadmeSummary(raw: string): string | undefined {
  const lines = raw
    .replace(/<!--[\s\S]*?-->/gu, " ")
    .split(/\r?\n/u)
    .map((line) => line.trim());

  const meaningful: string[] = [];
  for (const line of lines) {
    if (!line) {
      if (meaningful.length > 0) break;
      continue;
    }
    if (line.startsWith("[![") || line.startsWith("![")) continue;
    const cleaned = line
      .replace(/^#+\s*/u, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
      .replace(/[`*_~]/gu, "")
      .trim();
    if (!cleaned || cleaned.length < 3) continue;
    meaningful.push(cleaned);
    if (meaningful.join(" ").length >= 340) break;
  }

  const joined = meaningful.join(" — ").trim();
  if (!joined) return undefined;
  return joined.length > 420 ? `${joined.slice(0, 417).trimEnd()}...` : joined;
}

/**
 * Extracts read-only manifest and README context from an already-validated in-memory snapshot.
 * Never executes repository code or accesses the filesystem.
 */
export function extractRepositoryProjectProfile(snapshot: RepositorySnapshot): RepositoryProjectProfile {
  const packages: PackageManifestSummary[] = [];

  for (const file of snapshot.files) {
    const filename = file.path.split("/").at(-1);
    if (filename !== "package.json") continue;
    try {
      const parsed = JSON.parse(file.text) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;

      const depNames = new Set<string>();
      for (const field of ["dependencies", "devDependencies", "peerDependencies"] as const) {
        const record = parsed[field];
        if (record && typeof record === "object" && !Array.isArray(record)) {
          for (const key of Object.keys(record)) {
            depNames.add(key);
          }
        }
      }

      const seenFrameworks = new Map<string, DetectedFrameworkSignal>();
      for (const dep of depNames) {
        const known = KNOWN_FRAMEWORK_PACKAGES[dep];
        if (known && !seenFrameworks.has(known.name)) {
          seenFrameworks.set(known.name, known);
        }
      }

      const rawScripts = parsed.scripts;
      const scripts =
        rawScripts && typeof rawScripts === "object" && !Array.isArray(rawScripts)
          ? Object.keys(rawScripts).slice(0, 12)
          : [];

      const name = typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : undefined;
      const description =
        typeof parsed.description === "string" && parsed.description.trim()
          ? parsed.description.trim().slice(0, 320)
          : undefined;

      packages.push({
        path: file.path,
        ...(name ? { name } : {}),
        ...(description ? { description } : {}),
        frameworks: [...seenFrameworks.values()],
        scripts,
      });
    } catch {
      // Ignore malformed JSON manifests cleanly; frontend analyzer already records issues when needed.
    }
  }

  packages.sort((a, b) => a.path.localeCompare(b.path));
  const cappedPackages = packages.slice(0, 20);

  const readmeFile = snapshot.files.find((file) => /^readme(?:\.(?:md|txt|rst))?$/i.test(file.path));
  const readmeSummary = readmeFile ? sanitizeReadmeSummary(readmeFile.text) : undefined;

  return {
    packages: cappedPackages,
    ...(readmeFile && readmeSummary ? { readmePath: readmeFile.path, readmeSummary } : {}),
  };
}
