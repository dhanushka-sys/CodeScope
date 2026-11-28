import type { RepositoryRevision, SourceReference } from "@codescope/analysis-engine";
import { buildGitHubSourceLink, formatSourceCoordinates } from "../model/source-links";

export interface TaggedSourceReference {
  readonly reference: SourceReference;
  readonly roleLabel?: string;
}

interface SourceReferenceListProps {
  readonly repository: RepositoryRevision;
  readonly items: readonly TaggedSourceReference[];
  readonly emptyMessage?: string;
}

export function SourceReferenceList({
  repository,
  items,
  emptyMessage = "No source references recorded.",
}: SourceReferenceListProps) {
  if (items.length === 0) {
    return <p className="cs-muted cs-small">{emptyMessage}</p>;
  }

  return (
    <ul className="cs-evidence-list">
      {items.map(({ reference, roleLabel }, index) => {
        const coords = formatSourceCoordinates(reference);
        const link = buildGitHubSourceLink(repository, reference);
        const key = `${reference.fileId}:${reference.range.start.offset}:${reference.range.end.offset}:${index}`;

        return (
          <li key={key} className="cs-evidence-item">
            <div className="cs-evidence-header">
              <span className="cs-code-path">{reference.path}</span>
              {roleLabel ? <span className="cs-badge cs-badge-neutral">{roleLabel}</span> : null}
            </div>
            <div className="cs-coord-grid">
              <span>{coords.lineRange}</span>
              <span>{coords.columnRange}</span>
              <span className="cs-mono">{coords.utf16OffsetRange}</span>
            </div>
            <div className="cs-evidence-meta">
              <span className="cs-mono cs-tiny">Commit {reference.commitSha.slice(0, 12)}</span>
              {link.ok ? (
                <a
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="cs-github-link"
                >
                  View on GitHub ({reference.commitSha.slice(0, 7)}) ↗
                </a>
              ) : (
                <span className="cs-link-disabled" title={link.reason}>
                  GitHub link unavailable: {link.reason}
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
