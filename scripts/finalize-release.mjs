const apiRoot = "https://api.github.com";

async function githubRequest(repository, path, token, options = {}) {
  const response = await fetch(`${apiRoot}/repos/${repository}/${path}`, {
    ...options,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      ...(options.body ? { "content-type": "application/json" } : {}),
    },
  });

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`GitHub API request failed with status ${response.status}.`);
  }
  return response.status === 204 ? undefined : response.json();
}

async function tagCommit(request, tag) {
  const ref = await request(`git/ref/tags/${tag}`);
  if (!ref) return null;

  if (ref.object.type === "commit") return ref.object.sha;
  if (ref.object.type !== "tag")
    throw new Error(`Release tag ${tag} does not point to a commit or annotated tag.`);

  const annotated = await request(`git/tags/${ref.object.sha}`);
  if (annotated?.object?.type !== "commit") {
    throw new Error(`Release tag ${tag} does not resolve directly to a commit.`);
  }
  return annotated.object.sha;
}

async function ensureTag(request, tag, sourceSha, existingCommit) {
  if (existingCommit) {
    if (existingCommit !== sourceSha)
      throw new Error(`Release tag ${tag} points to a different source commit.`);
    return;
  }

  try {
    await request("git/refs", {
      method: "POST",
      body: JSON.stringify({ ref: `refs/tags/${tag}`, sha: sourceSha }),
    });
  } catch (error) {
    // A concurrent retry may have created the ref. Accept it only if it matches exactly.
    const racedCommit = await tagCommit(request, tag);
    if (racedCommit !== sourceSha) throw error;
  }

  if ((await tagCommit(request, tag)) !== sourceSha) {
    throw new Error(`Release tag ${tag} does not resolve to the published source commit.`);
  }
}

async function ensureRelease(request, tag, sourceSha) {
  let release = await request(`releases/tags/${tag}`);
  if (!release) {
    try {
      release = await request("releases", {
        method: "POST",
        body: JSON.stringify({
          tag_name: tag,
          target_commitish: sourceSha,
          name: tag,
          generate_release_notes: true,
        }),
      });
    } catch (error) {
      // Permit retry after a partial run only when the existing release is the same one.
      release = await request(`releases/tags/${tag}`);
      if (!release) throw error;
    }
  }

  if (
    release.tag_name !== tag ||
    release.draft === true ||
    release.prerelease === true ||
    release.immutable !== true
  ) {
    throw new Error(`GitHub Release ${tag} is conflicting or is not immutable.`);
  }
}

export async function finalizeRelease({
  api = githubRequest,
  token,
  repository,
  sourceSha,
  publishedPackages,
  packageName,
  version,
}) {
  if (!token || !repository || !sourceSha || !packageName || !version) {
    throw new Error("Release finalization is missing a required identity value.");
  }
  if (
    !Array.isArray(publishedPackages) ||
    publishedPackages.length !== 1 ||
    publishedPackages[0]?.name !== packageName ||
    publishedPackages[0]?.version !== version
  ) {
    throw new Error("Published package identity does not match package.json.");
  }

  const request = (path, options) => api(repository, path, token, options);
  const tag = `v${version}`;
  const existingRelease = await request(`releases/tags/${tag}`);
  const existingTag = await tagCommit(request, tag);
  if (existingTag && existingTag !== sourceSha) {
    throw new Error(`Release tag ${tag} points to a different source commit.`);
  }
  if (existingRelease && !existingTag) {
    throw new Error(`GitHub Release ${tag} exists without its expected Git tag.`);
  }

  await ensureTag(request, tag, sourceSha, existingTag);
  await ensureRelease(request, tag, sourceSha);
  return { tag, sourceSha };
}

if (process.argv[1] && new URL(`file://${process.argv[1]}`).href === import.meta.url) {
  const { readFile } = await import("node:fs/promises");
  const packageJson = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  const publishedPackages = JSON.parse(process.env.PUBLISHED_PACKAGES ?? "null");
  const { tag, sourceSha } = await finalizeRelease({
    token: process.env.GH_TOKEN,
    repository: process.env.GITHUB_REPOSITORY,
    sourceSha: process.env.RELEASE_SOURCE_SHA,
    publishedPackages,
    packageName: packageJson.name,
    version: packageJson.version,
  });
  console.log(`Created or safely resumed immutable release ${tag} for ${sourceSha}.`);
}
