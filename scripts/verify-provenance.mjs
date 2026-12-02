const SLSA_PROVENANCE_V1 = "https://slsa.dev/provenance/v1";

export function hasExpectedGitHubProvenance(
  verifiedPackages,
  { packageName, version, repository, workflowPath, ref, commit, sha512 },
) {
  if (!Array.isArray(verifiedPackages)) return false;

  return verifiedPackages.some((verifiedPackage) => {
    try {
      if (verifiedPackage?.name !== packageName || verifiedPackage?.version !== version)
        return false;
      if (!Array.isArray(verifiedPackage.attestationBundles)) return false;

      return verifiedPackage.attestationBundles.some((bundle) => {
        const payload = bundle?.bundle?.dsseEnvelope?.payload;
        if (
          typeof payload !== "string" ||
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(payload)
        ) {
          return false;
        }

        const decoded = Buffer.from(payload, "base64");
        if (decoded.toString("base64") !== payload) return false;
        const statement = JSON.parse(decoded.toString("utf8"));
        if (statement.predicateType !== SLSA_PROVENANCE_V1) return false;

        const subjects = statement.subject;
        if (
          !Array.isArray(subjects) ||
          subjects.length !== 1 ||
          subjects[0]?.name !==
            `pkg:npm/${encodeURIComponent(packageName).replaceAll("%2F", "/")}@${version}` ||
          subjects[0]?.digest?.sha512 !== sha512
        ) {
          return false;
        }

        const build = statement.predicate?.buildDefinition;
        const workflow = build?.externalParameters?.workflow;
        const sourceMatches = build?.resolvedDependencies?.some(
          (dependency) =>
            dependency.uri === `git+${repository}@${ref}` &&
            dependency.digest?.gitCommit === commit,
        );

        return (
          workflow?.repository === repository &&
          workflow?.path === workflowPath &&
          workflow?.ref === ref &&
          sourceMatches === true
        );
      });
    } catch {
      return false;
    }
  });
}
