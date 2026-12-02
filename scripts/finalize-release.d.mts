type PublishedPackage = { name: string; version: string };
type GitHubRequest = (
  repository: string,
  path: string,
  token: string,
  options?: { method?: string; body?: string },
) => Promise<unknown>;

export function finalizeRelease(input: {
  api?: GitHubRequest;
  token: string;
  repository: string;
  sourceSha: string;
  publishedPackages: PublishedPackage[];
  packageName: string;
  version: string;
}): Promise<{ tag: string; sourceSha: string }>;
