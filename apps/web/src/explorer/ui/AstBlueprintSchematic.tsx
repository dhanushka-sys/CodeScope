import type { ExplorerDataset } from "../data/types";

interface AstBlueprintSchematicProps {
  readonly dataset: ExplorerDataset | null;
  readonly onInspectDiagram: () => void;
}

const DEFAULT_STAGES = [
  { code: "01", label: "COMPONENT", hint: "app/page.tsx", count: 1 },
  { code: "02", label: "API CALL", hint: "fetch /api/*", count: 1 },
  { code: "03", label: "ROUTE", hint: "server/app.ts", count: 1 },
  { code: "04", label: "HANDLER", hint: "dispatch cb", count: 1 },
  { code: "05", label: "SERVICE", hint: "services/*.ts", count: 1 },
  { code: "06", label: "PRISMA", hint: "schema.prisma", count: 1 },
] as const;

/**
 * Live obsidian CAD architectural schematic showing actual indexed AST request
 * topology layers, commit identity, and confirmed dataflow signal motion.
 */
export function AstBlueprintSchematic({ dataset, onInspectDiagram }: AstBlueprintSchematicProps) {
  const countsByKind = new Map<string, number>();
  if (dataset) {
    for (const node of dataset.result.nodes) {
      countsByKind.set(node.kind, (countsByKind.get(node.kind) ?? 0) + 1);
    }
  }

  const stages = dataset
    ? [
        { code: "01", label: "COMPONENT", hint: `${countsByKind.get("component") ?? 0} nodes`, count: countsByKind.get("component") ?? 0 },
        { code: "02", label: "API CALL", hint: `${countsByKind.get("api-call") ?? 0} calls`, count: countsByKind.get("api-call") ?? 0 },
        { code: "03", label: "ROUTE", hint: `${countsByKind.get("route") ?? 0} routes`, count: countsByKind.get("route") ?? 0 },
        { code: "04", label: "HANDLER", hint: `${(countsByKind.get("handler") ?? 0) + (countsByKind.get("middleware") ?? 0)} steps`, count: (countsByKind.get("handler") ?? 0) + (countsByKind.get("middleware") ?? 0) },
        { code: "05", label: "SERVICE", hint: `${countsByKind.get("service") ?? 0} svc`, count: countsByKind.get("service") ?? 0 },
        { code: "06", label: "PRISMA", hint: `${countsByKind.get("prisma-model") ?? 0} models`, count: countsByKind.get("prisma-model") ?? 0 },
      ]
    : DEFAULT_STAGES;

  const commitLabel = dataset
    ? `@${dataset.repository.commitSha.slice(0, 7)}`
    : "STATIC AST PIPELINE";
  const confirmedCount = dataset ? dataset.result.coverage.resolvedEdges : 5;
  const candidateCount = dataset ? dataset.result.coverage.candidateEdges : 0;

  return (
    <button
      type="button"
      className="cs-cad-blueprint"
      onClick={onInspectDiagram}
      title={dataset ? "Open full Architecture map canvas" : "Load sample architecture snapshot"}
    >
      <div className="cs-cad-header">
        <span className="cs-cad-tag">
          <i className="cs-cad-dot" aria-hidden="true" />
          AST_SCHEMATIC // {commitLabel}
        </span>
        <span className="cs-cad-coords">
          {confirmedCount} CONFIRMED · {candidateCount} CANDIDATE
        </span>
      </div>

      <svg
        className="cs-cad-svg"
        viewBox="0 0 600 156"
        role="img"
        aria-label="Static AST request topology schematic"
      >
        <defs>
          <pattern id="cs-cad-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="0.8" />
          </pattern>
        </defs>

        <rect width="600" height="156" fill="url(#cs-cad-grid)" />

        {/* Architectural baseline and dimension callout lines */}
        <line x1="22" y1="24" x2="578" y2="24" stroke="rgba(255,255,255,0.1)" strokeDasharray="2 4" />
        <line x1="22" y1="134" x2="578" y2="134" stroke="rgba(255,255,255,0.1)" strokeDasharray="2 4" />

        {/* Primary connecting spine + animated signal packet */}
        <line x1="68" y1="78" x2="532" y2="78" stroke="rgba(148, 163, 184, 0.28)" strokeWidth="1.2" />
        <line
          x1="68"
          y1="78"
          x2="532"
          y2="78"
          className="cs-cad-signal-line"
          stroke="rgba(96, 165, 250, 0.85)"
          strokeWidth="1.5"
          strokeDasharray="10 18"
        />

        {stages.map((stage, idx) => {
          const x = 28 + idx * 92;
          const active = stage.count > 0;
          return (
            <g key={stage.code} transform={`translate(${x}, 46)`}>
              {/* CAD node frame */}
              <rect
                width="80"
                height="64"
                rx="3"
                fill={active ? "rgba(18, 24, 34, 0.96)" : "rgba(14, 18, 25, 0.72)"}
                stroke={active ? "rgba(226, 232, 240, 0.42)" : "rgba(148, 163, 184, 0.18)"}
                strokeWidth="1"
              />
              {/* Precision corner tick */}
              <path
                d="M 0 6 L 0 0 L 6 0"
                fill="none"
                stroke={active ? "#60a5fa" : "rgba(148, 163, 184, 0.3)"}
                strokeWidth="1.2"
              />
              {/* Port connection circles */}
              {idx > 0 ? <circle cx="0" cy="32" r="2.2" fill="#94a3b8" /> : null}
              {idx < stages.length - 1 ? <circle cx="80" cy="32" r="2.2" fill="#60a5fa" /> : null}

              <text x="8" y="16" fill="rgba(148, 163, 184, 0.82)" fontSize="8" fontFamily="var(--font-mono), monospace">
                {stage.code}
              </text>
              <text x="72" y="16" textAnchor="end" fill={active ? "#93c5fd" : "rgba(148,163,184,0.45)"} fontSize="8.5" fontFamily="var(--font-mono), monospace">
                [{stage.count}]
              </text>
              <text x="8" y="36" fill="#f1f5f9" fontSize="9.5" fontWeight="600" fontFamily="var(--font-sans), sans-serif">
                {stage.label}
              </text>
              <text x="8" y="51" fill="rgba(148, 163, 184, 0.78)" fontSize="8" fontFamily="var(--font-mono), monospace">
                {stage.hint}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="cs-cad-footer">
        <span>{dataset ? `${dataset.repository.owner}/${dataset.repository.name}` : "Next.js -> Express -> Prisma"}</span>
        <span className="cs-cad-cta">{dataset ? "Open architecture map →" : "Explore sample topology →"}</span>
      </div>
    </button>
  );
}
