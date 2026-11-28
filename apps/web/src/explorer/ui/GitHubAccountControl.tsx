import { ExplorerIcon } from "./ExplorerIcon";
import type { GitHubSession } from "./useGitHubSession";

export function GitHubAccountControl({ session, onBrowse }: {
  readonly session: GitHubSession;
  readonly onBrowse: () => void;
}) {
  if (session.status === "checking") {
    return <span className="cs-account-pending" role="status" aria-label="Checking GitHub connection" />;
  }
  if (session.status === "connected") {
    const { profile } = session;
    return (
      <button type="button" className="cs-github-profile-pill" onClick={onBrowse}
        data-testid="browse-github-repositories" title="Browse connected GitHub repositories">
        {profile?.avatarUrl ? (
          <img src={profile.avatarUrl} alt="" className="cs-github-avatar" width={20} height={20} />
        ) : <ExplorerIcon name="github" size={16} />}
        <span>{profile?.login ?? "GitHub connected"}</span>
        <span className="cs-github-connected-dot" aria-hidden="true" />
      </button>
    );
  }
  return (
    <a className="cs-account-link cs-btn cs-btn-secondary cs-small" href="/connect/github"
      target="_blank" rel="noopener noreferrer" data-testid="browse-github-repositories">
      <ExplorerIcon name="github" size={15} />
      <span>{session.status === "unavailable" ? "GitHub connection" : "Connect GitHub"}</span>
      <ExplorerIcon name="external" size={12} />
      <span className="cs-visually-hidden"> (opens in a new tab)</span>
    </a>
  );
}
