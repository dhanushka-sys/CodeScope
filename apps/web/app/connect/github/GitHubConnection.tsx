"use client";

import { useEffect, useState } from "react";
import { ExplorerIcon } from "../../../src/explorer/ui/ExplorerIcon";
import { notifyGitHubSessionChanged, useGitHubSession } from "../../../src/explorer/ui/useGitHubSession";

const setupMessages: Record<string, string> = {
  "account-failed": "GitHub could not connect your account. Check that you are signed in and try again.",
  "account-setup-required": "The CodeScope host needs to configure GitHub account sign-in.",
  cancelled: "GitHub setup was cancelled. Continue when you’re ready.",
  "setup-required": "This CodeScope host needs a one-time GitHub App setup. Ask the host administrator to configure the app.",
  "setup-failed": "GitHub couldn’t complete the connection. Start again from this browser.",
  connected: "This browser couldn’t find the session from GitHub. Start again using the same CodeScope address.",
};

export function GitHubConnection({ setupResult, accountMethod }: {
  readonly setupResult?: string;
  readonly accountMethod?: "oauth" | "local";
}) {
  const { session, refresh } = useGitHubSession();
  const [result, setResult] = useState(setupResult);
  const connected = session.status === "connected";
  useEffect(() => {
    if (result !== "connected" || !connected) return;
    notifyGitHubSessionChanged();
    setResult(undefined);
    const url = new URL(window.location.href);
    url.searchParams.delete("github");
    window.history.replaceState(window.history.state, "", url);
  }, [result, connected]);

  const checking = session.status === "checking";
  const unavailable = session.status === "unavailable";
  const setupMessage = result && Object.hasOwn(setupMessages, result) &&
    (result !== "connected" || session.status === "disconnected") ? setupMessages[result] : null;
  return (
    <div className="gh-page">
      <header className="gh-header">
        <a href="/" className="gh-brand" aria-label="CodeScope home">
          <span><ExplorerIcon name="layers" size={19} /></span>CodeScope
        </a>
        <a href="/" className="gh-return"><ExplorerIcon name="arrow" size={15} />Back to explorer</a>
      </header>
      <main className="gh-main">
        <div className="gh-card">
          <section className="gh-content" aria-labelledby="connection-title">
            <div className="gh-pair" aria-hidden="true">
              <span className="gh-app-mark"><ExplorerIcon name="layers" size={27} /></span>
              <i /><ExplorerIcon name={connected ? "check" : "link"} size={17} /><i />
              <span className="gh-provider-mark"><ExplorerIcon name="github" size={27} /></span>
            </div>
            <h1 id="connection-title">{connected ? "GitHub connected" : "GitHub connection"}</h1>
            <p className="gh-intro">
              {connected ? "Choose a repository to explore its architecture and follow requests through your code."
                : "Connect your GitHub account to explore the architecture of your private repositories."}
            </p>
            <div className="gh-account" aria-live="polite">
              {connected && session.profile?.avatarUrl
                ? <img src={session.profile.avatarUrl} alt="" width={36} height={36} />
                : <span className="gh-account-icon"><ExplorerIcon name="github" size={21} /></span>}
              <div><small>GitHub account</small><strong>{connected ? (session.profile ? `@${session.profile.login}` : "Connected")
                : checking ? "Checking connection…" : unavailable ? "Status unavailable" : "Not connected"}</strong></div>
              <span className={`gh-status-dot${connected ? " is-connected" : ""}`} aria-hidden="true" />
            </div>
            {setupMessage ? <p role="alert" className="gh-notice" data-testid="github-connect-error">{setupMessage}</p> : null}
            {unavailable ? <button className="gh-action" type="button" onClick={refresh}>Retry connection check</button>
              : checking ? <button className="gh-action" type="button" disabled>Checking connection…</button>
              : connected ? <a className="gh-action" href="/?repositories=1">Browse repositories<ExplorerIcon name="arrow" size={17} /></a>
              : <a className="gh-action" href="/api/github/connect" data-testid="connect-github-installation">
                Continue with GitHub<ExplorerIcon name="arrow" size={17} />
              </a>}
            {!checking && !unavailable && (!connected || session.access !== "account") && accountMethod && (
              <div className="gh-account-option">
                {accountMethod === "oauth" ? (
                  <a href="/api/github/account" className="gh-action">Connect as a collaborator</a>
                ) : (
                  <form method="post" action="/api/github/account">
                    <button className="gh-action" type="submit">Use local GitHub account</button>
                  </form>
                )}
                <p>{accountMethod === "oauth"
                  ? "GitHub requests its repo scope for private access. It includes write permissions. CodeScope uses it to read repositories you can access."
                  : "Use your existing GitHub CLI sign-in to read private repositories you own or collaborate on."}</p>
              </div>
            )}
            <p className="gh-footnote">{connected ? "You can now return to your original CodeScope tab."
              : "You’ll choose repository access on github.com."}</p>
          </section>
          <aside className="gh-permissions" aria-labelledby="permissions-title">
            <img className="gh-stack" src="/images/architecture-stack.webp" alt="" />
            <div className="gh-permission-details">
              <h2 id="permissions-title"><ExplorerIcon name="shield" size={18} />Repository permissions</h2>
              <dl>
                <div><dt>Source files</dt><dd>Read only</dd></div>
                <div><dt>Repository metadata</dt><dd>Read only</dd></div>
              </dl>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
