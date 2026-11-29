import { type FormEvent, type ReactNode } from "react";
import Image from "next/image";
import { ExplorerIcon } from "./ExplorerIcon";
import { ThemeSwitcher, type ThemeMode } from "./ThemeSwitcher";
import logo from "../../../../../resources/logo.png";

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
  readonly themeMode: ThemeMode;
  readonly onThemeChange: (mode: ThemeMode) => void;
  readonly onBrowsePrivate?: () => void;
  readonly onUrlChange: (value: string) => void;
  readonly onToggleImports: () => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onSample: (view: SampleView) => void;
  readonly feedback: ReactNode;
  readonly invalid: boolean;
}

export function RepositoryStart({
  repoUrl,
  includeImports,
  isLoading,
  githubAccountControl,
  themeMode,
  onThemeChange,
  onBrowsePrivate,
  onUrlChange,
  onToggleImports,
  onSubmit,
  onSample,
  feedback,
  invalid,
}: RepositoryStartProps) {
  return (
    <main className="cs-home" data-testid="repository-start">
      <header className="cs-home-topbar">
        <a href="/" className="cs-brand" aria-label="CodeScope home">
          <span className="cs-brand-mark">
            <Image src={logo} alt="" width={30} height={30} className="cs-brand-image" priority />
          </span>
          <span className="cs-brand-wordmark">CodeScope</span>
        </a>

        <div className="cs-home-actions">
          {githubAccountControl}
          <ThemeSwitcher mode={themeMode} onChange={onThemeChange} />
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
          <h1 id="start-heading" className="cs-home-title">
            Map your codebase.
          </h1>

          <p className="cs-home-lead">
            Trace pages, API routes, and data models in a GitHub repository.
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
                list="repo-suggestions"
                data-testid="github-url-input"
              />
              <datalist id="repo-suggestions">
                <option value="https://github.com/dhanushka-sys/CodeScope" />
                <option value="https://github.com/expressjs/express" />
                <option value="https://github.com/honojs/hono" />
              </datalist>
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
            </div>
          </form>

          {feedback ? <div className="cs-home-feedback">{feedback}</div> : null}
        </div>
      </section>
      <nav className="atlas-samples" aria-label="Sample views">
        <h2>Explore the sample</h2>
        <div className="atlas-sample-grid">
          {SAMPLE_VIEWS.map((view) => (
            <button type="button" key={view.id} onClick={() => onSample(view.id)} data-testid={`sample-${view.id}`}>
              <ExplorerIcon name={view.id} size={22} />
              <span><strong>{view.title}</strong><small>{view.detail}</small></span>
              <ExplorerIcon name="arrow" size={16} />
            </button>
          ))}
        </div>
      </nav>
    </main>
  );
}
