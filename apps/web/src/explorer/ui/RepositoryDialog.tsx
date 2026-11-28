import { useEffect, type FormEvent, type ReactNode } from "react";
import { ExplorerIcon } from "./ExplorerIcon";
import type { SampleView } from "./RepositoryStart";

interface RepositoryDialogProps {
  readonly repoUrl: string;
  readonly includeImports: boolean;
  readonly busy: boolean;
  readonly hasActiveDataset: boolean;
  readonly githubAccountControl: ReactNode;
  readonly onUrlChange: (value: string) => void;
  readonly onToggleImports: () => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onSample: (view: SampleView) => void;
  readonly onClose: () => void;
  readonly invalid: boolean;
  readonly feedback: ReactNode;
}

const EXAMPLE_REPOS = [
  "https://github.com/dhanushka-sys/CodeScope",
  "https://github.com/expressjs/express",
  "https://github.com/honojs/hono",
] as const;

export function RepositoryDialog({
  repoUrl,
  includeImports,
  busy,
  hasActiveDataset,
  githubAccountControl,
  onUrlChange,
  onToggleImports,
  onSubmit,
  onSample,
  onClose,
  invalid,
  feedback,
}: RepositoryDialogProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="cs-dialog-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="cs-repo-dialog-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="repo-dialog-title"
      >
        <div className="cs-dialog-head">
          <div>
            <h2 id="repo-dialog-title">Open GitHub Repository</h2>
          </div>
          <button
            type="button"
            className="cs-icon-button"
            aria-label="Close repository dialog"
            onClick={onClose}
          >
            <ExplorerIcon name="close" size={16} />
          </button>
        </div>

        <p className="cs-dialog-desc">
          Paste a public repository URL or a private repository URL your connected GitHub App can read.
        </p>

        <form onSubmit={onSubmit} noValidate className="cs-dialog-form">
          <label htmlFor="dialog-github-repo-url" className="cs-dialog-label">
            GitHub Repository URL
          </label>
          <div className="cs-dialog-input-row">
            <span className="cs-cmd-icon" aria-hidden="true">
              <ExplorerIcon name="github" size={16} />
            </span>
            <input
              id="dialog-github-repo-url"
              type="url"
              className="cs-dialog-input"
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
          </div>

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

          <div className="cs-dialog-presets">
            <span className="cs-dialog-presets-label">Open sample:</span>
            <button
              type="button"
              className="cs-dialog-chip"
              onClick={() => onSample("architecture")}
              data-testid="sample-architecture"
            >
              Architecture map
            </button>
            <button
              type="button"
              className="cs-dialog-chip"
              onClick={() => onSample("trace")}
              data-testid="sample-trace"
            >
              Request trace
            </button>
            <button
              type="button"
              className="cs-dialog-chip"
              onClick={() => onSample("coverage")}
              data-testid="sample-coverage"
            >
              Coverage
            </button>
          </div>

          <div className="cs-dialog-presets">
            {EXAMPLE_REPOS.map((url) => (
              <button
                key={url}
                type="button"
                className="cs-dialog-chip"
                onClick={() => onUrlChange(url)}
              >
                {url.replace("https://github.com/", "")}
              </button>
            ))}
          </div>

          <div className="cs-dialog-footer">
            <div className="cs-dialog-footer-right">
              <button
                type="button"
                className="cs-btn cs-btn-secondary"
                onClick={() => onSample("overview")}
                data-testid="load-demo-snapshot-btn"
              >
                Load sample
              </button>
              {githubAccountControl}
            </div>
            <div className="cs-dialog-footer-right">
              {hasActiveDataset ? (
                <button type="button" className="cs-btn cs-btn-secondary" onClick={onClose}>
                  Cancel
                </button>
              ) : null}
              <button type="submit" className="cs-btn cs-btn-primary" data-testid="analyze-repo-button">
                {busy ? "Analyzing…" : "Analyze"}
              </button>
            </div>
          </div>
        </form>

        {feedback ? <div className="cs-dialog-feedback">{feedback}</div> : null}
      </section>
    </div>
  );
}
