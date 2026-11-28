import { createRepositorySnapshot } from "./evidence.js";
import { importGitHubRepository, type GitHubImportOptions } from "./github.js";

/** Import and index a snapshot without computing application relationships. */
export async function importRepositoryInventory(
  url: string,
  options?: GitHubImportOptions,
) {
  const { repository, archive } = await importGitHubRepository(url, options);
  const snapshot = createRepositorySnapshot({
    repositoryId: repository.id,
    owner: repository.owner,
    name: repository.name,
    commitSha: repository.commitSha,
  }, archive.files);

  return {
    snapshot,
    repositoryUrl: repository.url,
    defaultBranch: repository.defaultBranch,
    ...(repository.description ? { repositoryDescription: repository.description } : {}),
    archiveMetrics: archive.metrics,
  };
}
