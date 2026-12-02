export function hasExpectedGitHubProvenance(
  verifiedPackages: unknown,
  expected: {
    packageName: string;
    version: string;
    repository: string;
    workflowPath: string;
    ref: string;
    commit: string;
    sha512: string;
  },
): boolean;
