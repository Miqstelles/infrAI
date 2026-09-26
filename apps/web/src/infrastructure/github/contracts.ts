export type GitHubRepositoryRef = Readonly<{
  owner: string;
  repository: string;
  ref: string;
}>;

export type ResolvedGitHubRef = GitHubRepositoryRef &
  Readonly<{
    commitSha: string;
  }>;

export type GitHubPullRequestInput = Readonly<{
  owner: string;
  repository: string;
  baseBranch: string;
  baseCommitSha: string;
  headBranch: `infrai/${string}`;
  title: string;
  body: string;
  files: ReadonlyArray<
    Readonly<{
      path: string;
      content: string;
    }>
  >;
}>;

export type GitHubPullRequestResult = Readonly<{
  number: number;
  url: string;
  headCommitSha: string;
}>;

/**
 * Boundary between the application and GitHub. Implementations must request a
 * short-lived installation token per operation and must never persist it.
 */
export interface GitHubRepositoryGateway {
  resolveRef(input: GitHubRepositoryRef): Promise<ResolvedGitHubRef>;
  downloadArchive(
    input: ResolvedGitHubRef,
  ): Promise<ReadableStream<Uint8Array>>;
  openPullRequest(
    input: GitHubPullRequestInput,
  ): Promise<GitHubPullRequestResult>;
}
