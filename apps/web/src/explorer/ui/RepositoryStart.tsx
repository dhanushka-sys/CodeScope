import type { FormEvent, ReactNode } from "react";
import { ExplorerIcon } from "./ExplorerIcon";

const SAMPLE_VIEWS = [
  { id: "architecture", title: "Architecture map", detail: "Explore components, routes, and their connections." },
  { id: "trace", title: "Request trace", detail: "Follow a request from an API call to its data model." },
  { id: "coverage", title: "Coverage report", detail: "Review resolved links, skipped files, and gaps." },
] as const;

export type SampleView = typeof SAMPLE_VIEWS[number]["id"] | "overview";

interface RepositoryStartProps {
  readonly repoUrl: string;
  readonly includeImports: boolean;
  readonly onUrlChange: (value: string) => void;
  readonly onToggleImports: () => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onSample: (view: SampleView) => void;
  readonly feedback: ReactNode;
  readonly invalid: boolean;
}

export function RepositoryStart({
  repoUrl, includeImports, onUrlChange, onToggleImports, onSubmit, onSample, feedback, invalid,
}: RepositoryStartProps) {
  return (
    <main className="cs-start" data-testid="repository-start">
      <section className="cs-hero" aria-labelledby="start-heading">
        <div className="cs-hero-copy">
          <p className="cs-eyebrow"><span className="cs-signal-bars" aria-hidden="true" /> Repository explorer</p>
          <h1 id="start-heading">Map your<br /><em>codebase.</em></h1>
          <p className="cs-intro">See how your code connects. Trace requests through components, API routes, and data models in a public GitHub repository.</p>
          <form onSubmit={onSubmit} noValidate className="cs-repo-form">
            <label htmlFor="github-repo-url">GitHub repository URL</label>
            <div className="cs-entry-row">
              <span className="cs-input-wrap">
                <ExplorerIcon name="github" size={18} />
                <input id="github-repo-url" type="url" placeholder="https://github.com/owner/repo" value={repoUrl}
                  onChange={(event) => onUrlChange(event.target.value)} autoComplete="url" autoCapitalize="none"
                  spellCheck={false} aria-invalid={invalid} aria-describedby={invalid ? "analysis-error" : undefined}
                  data-testid="github-url-input" />
              </span>
              <button className="cs-analyze" type="submit" data-testid="analyze-repo-button">
                Analyze <ExplorerIcon name="arrow" size={18} />
              </button>
            </div>
            <div className="cs-form-actions">
              <button type="button" className="cs-imports" aria-pressed={includeImports}
                onClick={onToggleImports} data-testid="include-imports-toggle">
                <span className="cs-toggle-track" aria-hidden="true"><i /></span>Include imports
              </button>
              <button type="button" className="cs-sample-link" onClick={() => onSample("overview")} data-testid="load-demo-snapshot-btn">
                Try a sample <ExplorerIcon name="arrow" size={15} />
              </button>
            </div>
            {feedback}
          </form>
        </div>
        <figure className="cs-model">
          <figcaption><ExplorerIcon name="layers" size={15} /> Architecture layers</figcaption>
          <div className="cs-model-viewport">
            <img src="/images/architecture-stack.webp" width="1200" height="800" alt="" fetchPriority="high" />
          </div>
          <div className="cs-model-key"><span>Frontend</span><i /><span>Server</span><i /><span>Data</span></div>
        </figure>
      </section>

      <section className="cs-samples" aria-labelledby="sample-heading">
        <div className="cs-section-heading">
          <h2 id="sample-heading">Explore the sample</h2>
          <span className="cs-sample-name"><ExplorerIcon name="folder" size={15} /> codescope-fixtures/products</span>
        </div>
        <div className="cs-view-cards">
          {SAMPLE_VIEWS.map((view) => (
            <button key={view.id} type="button" className={`cs-view-card is-${view.id}`}
              onClick={() => onSample(view.id)} data-testid={`sample-${view.id}`}>
              <span className="cs-card-top"><span className="cs-card-icon"><ExplorerIcon name={view.id} size={23} /></span>
                <span className="cs-card-arrow"><ExplorerIcon name="external" size={17} /></span></span>
              <strong>{view.title}</strong><span className="cs-card-detail">{view.detail}</span>
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}
