"use client";

import { useEffect, useMemo, useState } from "react";
import type { GitHubAccessibleRepository } from "@codescope/analysis-engine";
import { ExplorerIcon } from "./ExplorerIcon";

interface GitHubProfileInfo {
  readonly login: string;
  readonly avatarUrl: string | null;
}

interface GitHubConnectDialogProps {
  readonly accountAccess: boolean;
  readonly profile?: GitHubProfileInfo | null;
  readonly loading: boolean;
  readonly disconnecting: boolean;
  readonly error: string | null;
  readonly repositories: readonly GitHubAccessibleRepository[];
  readonly truncated: boolean;
  readonly onDisconnect: () => void;
  readonly onSelectRepository: (url: string) => void;
  readonly onClose: () => void;
}

export function GitHubConnectDialog({
  profile = null,
  accountAccess,
  loading,
  disconnecting,
  error,
  repositories,
  truncated,
  onDisconnect,
  onSelectRepository,
  onClose,
}: GitHubConnectDialogProps) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const filteredRepositories = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return repositories;
    return repositories.filter((repository) => repository.fullName.toLowerCase().includes(normalized));
  }, [repositories, query]);

  return (
    <div
      className="cs-dialog-backdrop cs-github-dialog-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="cs-repo-dialog-card cs-github-dialog-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="github-connect-title"
      >
        <div className="cs-dialog-head">
          <div>
            <h2 id="github-connect-title">Choose a repository</h2>
          </div>
          <button type="button" className="cs-icon-button" aria-label="Close GitHub connection" onClick={onClose}>
            <ExplorerIcon name="close" size={16} />
          </button>
        </div>

        <div className="cs-github-repository-picker">
          <div className="cs-github-connected">
            {profile?.avatarUrl ? (
              <img src={profile.avatarUrl} alt="" className="cs-github-avatar" width={20} height={20} />
            ) : (
              <span className="cs-github-connected-dot" aria-hidden="true" />
            )}
            <span>{profile ? `@${profile.login}` : "GitHub App connected"}</span>
            <button
              type="button"
              className="cs-link-btn"
              onClick={onDisconnect}
              disabled={disconnecting}
              data-testid="disconnect-github"
            >
              {disconnecting ? "Disconnecting…" : "Disconnect"}
            </button>
          </div>
          {!accountAccess && (
            <a className="cs-link-btn" href="/connect/github" target="_blank" rel="noopener noreferrer">
              Connect collaborator repositories
            </a>
          )}
          <label className="cs-visually-hidden" htmlFor="github-repository-search">Filter repositories</label>
          <div className="cs-github-repository-search">
            <ExplorerIcon name="search" size={15} />
            <input
              id="github-repository-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter your repositories"
              data-testid="github-repository-search"
            />
          </div>
          {error ? <p className="cs-github-error" role="alert">{error}</p> : null}
          {loading ? (
            <div className="cs-github-empty" role="status">
              <strong>Loading repositories…</strong>
              <span>Fetching the repositories you selected for this GitHub App.</span>
            </div>
          ) : error ? null : filteredRepositories.length === 0 ? (
            <div className="cs-github-empty" role="status">
              <strong>{repositories.length === 0 ? "No repositories returned" : "No matching repositories"}</strong>
              <span>Check the repository access granted to the GitHub App, or try another search.</span>
            </div>
          ) : (
            <ul className="cs-github-repository-list" data-testid="github-repository-list">
              {filteredRepositories.map((repository) => (
                <li key={repository.id}>
                  <button
                    type="button"
                    className="cs-github-repository-item"
                    onClick={() => onSelectRepository(repository.url)}
                    data-testid={`github-repository-${repository.id}`}
                  >
                    <span className="cs-github-repository-main">
                      <strong>{repository.fullName}</strong>
                      <small>{repository.defaultBranch ? `Default branch · ${repository.defaultBranch}` : "No default branch"}</small>
                    </span>
                    <span className={`cs-github-visibility ${repository.private ? "is-private" : ""}`}>
                      {repository.private ? "Private" : "Public"}
                    </span>
                    <ExplorerIcon name="arrow" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {truncated ? (
            <p className="cs-github-truncated">
              Showing up to 500 recently updated repositories. You can still enter another repository URL.
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}
