import { useState, type FormEvent, type ReactNode } from "react";
import { ExplorerIcon } from "./ExplorerIcon";

const SAMPLE_VIEWS = [
  { id: "architecture", title: "Architecture", detail: "See how pages, routes, and models connect" },
  { id: "trace", title: "Request flow", detail: "Follow a request step by step" },
  { id: "coverage", title: "Coverage", detail: "Check analyzed files and gaps" },
] as const;

export type SampleView = (typeof SAMPLE_VIEWS)[number]["id"] | "overview" | "understand" | "explore";

interface RepositoryStartProps {
  readonly repoUrl: string;
  readonly includeImports: boolean;
  readonly isLoading: boolean;
  readonly githubAccountControl: ReactNode;
  readonly onBrowsePrivate?: () => void;
  readonly onUrlChange: (value: string) => void;
  readonly onToggleImports: () => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onSample: (view: SampleView) => void;
  readonly feedback: ReactNode;
  readonly invalid: boolean;
}

const PREVIEW_STAGES = [
  {
    id: "component",
    layer: "Page",
    nodeLabel: "ProductsPage",
    file: "app/page.tsx",
    edgeLabel: "calls",
    lines: [
      { num: 1, text: "export async function ProductsPage() {", active: true },
      { num: 2, text: '  const res = await fetch("http://127.0.0.1:4100/api/products");', active: false },
      { num: 3, text: "  const items = await res.json();", active: false },
      { num: 4, text: "  return <ProductGrid items={items} />;", active: false },
    ],
  },
  {
    id: "api-call",
    layer: "API Call",
    nodeLabel: "GET /api/products",
    file: "app/page.tsx",
    edgeLabel: "calls",
    lines: [
      { num: 1, text: "export async function ProductsPage() {", active: false },
      { num: 2, text: '  const res = await fetch("http://127.0.0.1:4100/api/products");', active: true },
      { num: 3, text: "  const items = await res.json();", active: false },
      { num: 4, text: "  return <ProductGrid items={items} />;", active: false },
    ],
  },
  {
    id: "route",
    layer: "Route",
    nodeLabel: "GET /api/products",
    file: "server/app.ts",
    edgeLabel: "queries",
    lines: [
      { num: 6, text: "app.use(express.json());", active: false },
      { num: 7, text: 'app.get("/api/products", async (_req, res) => {', active: true },
      { num: 8, text: "  res.json(await listProducts());", active: false },
      { num: 9, text: "});", active: false },
    ],
  },
  {
    id: "prisma",
    layer: "Database",
    nodeLabel: "Product",
    file: "prisma/schema.prisma",
    edgeLabel: "",
    lines: [
      { num: 9, text: "", active: false },
      { num: 10, text: "model Product {", active: true },
      { num: 11, text: "  id    Int     @id @default(autoincrement())", active: false },
      { num: 12, text: "  title String", active: false },
    ],
  },
] as const;

const QUICK_REPOS = [
  { label: "dhanushka-sys/CodeScope", url: "https://github.com/dhanushka-sys/CodeScope" },
  { label: "expressjs/express", url: "https://github.com/expressjs/express" },
  { label: "honojs/hono", url: "https://github.com/honojs/hono" },
] as const;

export function RepositoryStart({
  repoUrl,
  includeImports,
  isLoading,
  githubAccountControl,
  onBrowsePrivate,
  onUrlChange,
  onToggleImports,
  onSubmit,
  onSample,
  feedback,
  invalid,
}: RepositoryStartProps) {
  const [activeStageIdx, setActiveStageIdx] = useState(1);
  const currentStage = PREVIEW_STAGES[activeStageIdx] ?? PREVIEW_STAGES[0];

  return (
    <main className="cs-home" data-testid="repository-start">
      <header className="cs-home-topbar">
        <a href="/" className="cs-brand" aria-label="CodeScope home">
          <span className="cs-brand-mark">
            <ExplorerIcon name="layers" size={16} />
          </span>
          <span className="cs-brand-wordmark">CodeScope</span>
        </a>

        <nav className="cs-home-nav" aria-label="Sample views">
          {SAMPLE_VIEWS.map((view) => (
            <button
              key={view.id}
              type="button"
              className="cs-home-nav-btn"
              onClick={() => onSample(view.id)}
              data-testid={`sample-${view.id}`}
              title={view.detail}
            >
              <ExplorerIcon name={view.id} size={14} />
              <span>{view.title}</span>
            </button>
          ))}
        </nav>

        <div className="cs-home-actions">
          {githubAccountControl}
          <button
            type="button"
            className="cs-btn cs-btn-primary cs-small"
            onClick={() => onSample("understand")}
            data-testid="load-demo-snapshot-btn"
          >
            <span>Try sample</span>
            <ExplorerIcon name="arrow" size={14} />
          </button>
        </div>
      </header>

      <section className="cs-home-grid" aria-labelledby="start-heading">
        <div className="cs-home-left">
          <div className="cs-home-eyebrow">
            <span className="cs-live-dot" aria-hidden="true" />
            <span>INTELLIGENT PROJECT UNDERSTANDING PLATFORM</span>
          </div>

          <h1 id="start-heading" className="cs-home-title">
            Understand how any GitHub project works before reading every file.
          </h1>

          <p className="cs-home-lead">
            Paste a public repository URL or inspect a connected private repo. CodeScope maps functional areas, main features, end-to-end user journeys, and commit-pinned source graphs without running any code.
            {onBrowsePrivate && <>{" "}<button type="button" className="cs-link-btn" onClick={onBrowsePrivate}>Browse my repositories</button></>}
          </p>

          <form onSubmit={onSubmit} noValidate className="cs-home-form">
            <label htmlFor="github-repo-url" className="cs-visually-hidden">
              GitHub repository URL
            </label>

            <div className="cs-home-input-box">
              <span className="cs-cmd-icon" aria-hidden="true">
                <ExplorerIcon name="github" size={18} />
              </span>
              <input
                id="github-repo-url"
                type="url"
                className="cs-home-url-input"
                placeholder="https://github.com/owner/repo"
                value={repoUrl}
                onChange={(event) => onUrlChange(event.target.value)}
                autoComplete="url"
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={invalid}
                aria-describedby={invalid ? "analysis-error" : undefined}
                data-testid="github-url-input"
              />
              <button
                className="cs-home-submit-btn"
                type="submit"
                aria-busy={isLoading}
                data-testid="analyze-repo-button"
              >
                {isLoading ? "Analyzing…" : "Analyze"}
              </button>
            </div>

            <div className="cs-home-form-controls">
              <button
                type="button"
                className="cs-imports-switch is-dark"
                aria-pressed={includeImports}
                onClick={onToggleImports}
                data-testid="include-imports-toggle"
              >
                <span className="cs-switch-track" aria-hidden="true">
                  <span className="cs-switch-thumb" />
                </span>
                <span>Include file imports</span>
              </button>

              <div className="cs-home-quick-repos">
                <span>Try:</span>
                {QUICK_REPOS.map((repo) => (
                  <button
                    key={repo.url}
                    type="button"
                    className="cs-home-quick-btn"
                    onClick={() => onUrlChange(repo.url)}
                  >
                    {repo.label}
                  </button>
                ))}
              </div>
            </div>
          </form>

          {feedback ? <div className="cs-home-feedback">{feedback}</div> : null}
        </div>

        <div className="cs-home-preview" aria-label="Example request flow preview">
          <div className="cs-code-window">
            <div className="cs-code-window-bar">
              <div className="cs-code-tabs" role="tablist" aria-label="Example files">
                {PREVIEW_STAGES.map((stage, idx) => (
                  <button
                    key={stage.id}
                    type="button"
                    role="tab"
                    aria-selected={activeStageIdx === idx}
                    className={`cs-code-tab ${activeStageIdx === idx ? "is-active" : ""}`}
                    onClick={() => setActiveStageIdx(idx)}
                  >
                    <span>{stage.file}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="cs-code-body">
              {currentStage.lines.map((line) => (
                <div key={line.num} className={`cs-code-line ${line.active ? "is-highlighted" : ""}`}>
                  <span className="cs-code-ln">{line.num}</span>
                  <code className="cs-code-src">{line.text || " "}</code>
                </div>
              ))}
            </div>
          </div>

          <div className="cs-preview-flow">
            <div className="cs-preview-flow-head">
              <span>EXAMPLE CONNECTION FLOW</span>
              <button
                type="button"
                className="cs-link-btn"
                onClick={() => onSample("architecture")}
              >
                Open sample map →
              </button>
            </div>

            <div className="cs-preview-chain">
              {PREVIEW_STAGES.map((stage, idx) => (
                <div key={stage.id} className="cs-preview-chain-item">
                  <button
                    type="button"
                    className={`cs-preview-node cs-preview-node--${stage.id} ${activeStageIdx === idx ? "is-active" : ""}`}
                    onClick={() => setActiveStageIdx(idx)}
                  >
                    <span className="cs-preview-node-kind">{stage.layer}</span>
                    <strong className="cs-preview-node-title">{stage.nodeLabel}</strong>
                    <span className="cs-preview-node-file">{stage.file}</span>
                  </button>

                  {idx < PREVIEW_STAGES.length - 1 ? (
                    <div className="cs-preview-connector" aria-hidden="true">
                      <span className="cs-preview-edge-tag">{stage.edgeLabel}</span>
                      <svg width="42" height="14" viewBox="0 0 42 14">
                        <line x1="0" y1="7" x2="36" y2="7" stroke="#334155" strokeWidth="1.5" />
                        <line
                          x1="0"
                          y1="7"
                          x2="36"
                          y2="7"
                          stroke="#10b981"
                          strokeWidth="1.8"
                          strokeDasharray="6 8"
                          className="cs-preview-pulse"
                        />
                        <polygon points="35,3 42,7 35,11" fill="#10b981" />
                      </svg>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <footer className="cs-home-footer" aria-label="How it works">
        <div className="cs-home-spec">
          <span className="cs-home-spec-label">1. Understand</span>
          <strong>Visual application map</strong>
          <span>Grasp project identity, functional areas, features & starting points first</span>
        </div>
        <div className="cs-home-spec">
          <span className="cs-home-spec-label">2. Explore</span>
          <strong>End-to-end user journeys</strong>
          <span>Follow verified UI calls into Express routes, logic & database models</span>
        </div>
        <div className="cs-home-spec">
          <span className="cs-home-spec-label">3. Investigate</span>
          <strong>Commit-pinned AST graph</strong>
          <span>Inspect exact UTF-16 ranges, candidate boundaries & GitHub source lines</span>
        </div>
        <div className="cs-home-spec">
          <span className="cs-home-spec-label">4. Safe</span>
          <strong>Read-only inspection</strong>
          <span>Analyzes repositories strictly in memory without running any code</span>
        </div>
      </footer>
    </main>
  );
}
