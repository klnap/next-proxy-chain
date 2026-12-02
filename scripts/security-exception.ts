import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

type Finding = {
  id: string;
  package: string;
  severity: string;
  vulnerable_versions: string;
};

type ExceptionAdvisory = {
  id: string;
  package: string;
  severity: string;
  lockfileVersion: string;
  installedOrBundledVersions: string[];
  vulnerableRange: string;
  fixedVersions: string[];
  dependencyPaths: string[];
};

type SecurityException = {
  schemaVersion: number;
  package: string;
  sourceVersion: string;
  releaseVersion: string;
  approvedAt: string;
  expiresAt: string;
  maxValidityDays: number;
  approval: string;
  policy: string;
  changeset: {
    path: string;
    sha256: string;
    package: string;
    bump: string;
    proposedVersion: string;
  };
  auditBaseline: {
    path: string;
    rawStderrPath: string;
    rawExitCodePath: string;
    command: string;
    exitCode: number;
    uniqueAdvisories: number;
    high: number;
    moderate: number;
    low: number;
    rawReportSha256: string;
    lockSha256: string;
    compareAllFindingsExactly: boolean;
  };
  advisories: ExceptionAdvisory[];
};

type AuditReport = Record<string, Array<Record<string, unknown>>>;

const root = resolve(import.meta.dir, "..");
const dayMs = 24 * 60 * 60 * 1000;
const sha256 = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex");

const bumpedVersion = (source: string, bump: string): string | undefined => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(source);
  if (!match) return undefined;
  const [, majorText, minorText, patchText] = match;
  const major = Number(majorText);
  const minor = Number(minorText);
  const patch = Number(patchText);
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  if (bump === "patch") return `${major}.${minor}.${patch + 1}`;
  return undefined;
};

const readJSON = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;

const normalizeAuditReport = (report: AuditReport): Finding[] => {
  const findings: Finding[] = [];
  for (const [packageName, entries] of Object.entries(report)) {
    if (!Array.isArray(entries)) throw new Error("Audit report contains an invalid package entry");
    for (const entry of entries) {
      const url = entry.url;
      const id = typeof url === "string" ? url.split("/").at(-1) : undefined;
      if (
        !id ||
        !/^GHSA-[23456789CFGHJMPQRVWX]{4}-[23456789CFGHJMPQRVWX]{4}-[23456789CFGHJMPQRVWX]{4}$/iu.test(
          id,
        ) ||
        typeof entry.severity !== "string" ||
        typeof entry.vulnerable_versions !== "string"
      ) {
        throw new Error("Audit finding is missing its advisory ID, severity, or affected range");
      }
      findings.push({
        id,
        package: packageName,
        severity: entry.severity,
        vulnerable_versions: entry.vulnerable_versions,
      });
    }
  }
  return findings.sort((left, right) => left.id.localeCompare(right.id));
};

const stableStringify = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
};

export const validateSecurityException = (args: {
  now: Date;
  releaseEnvironment?: string;
  packageManifest: { name: string; version: string; devDependencies?: Record<string, string> };
  changesetText?: string;
  changelogText: string;
  exception: SecurityException;
  baselineRaw: string;
  currentRaw: string;
  baselineStderr: string;
  baselineExitCode: string;
  rawStderr: string;
  rawExitCode: string;
  lockRaw: string;
  installedNpmVersion: string;
  installedTarVersion: string;
}): string[] => {
  const {
    now,
    releaseEnvironment,
    packageManifest,
    changesetText,
    changelogText,
    exception,
    baselineRaw,
    currentRaw,
    baselineStderr,
    baselineExitCode,
    rawStderr,
    rawExitCode,
    lockRaw,
    installedNpmVersion,
    installedTarVersion,
  } = args;

  if (releaseEnvironment !== exception.releaseVersion) {
    throw new Error("The security exception is not enabled for this release");
  }
  if (
    exception.schemaVersion !== 1 ||
    exception.package !== "@klnap/next-proxy-chain" ||
    packageManifest.name !== exception.package ||
    ![exception.sourceVersion, exception.releaseVersion].includes(packageManifest.version) ||
    !/^\d+\.\d+\.\d+$/u.test(exception.releaseVersion) ||
    !/^\d+\.\d+\.\d+$/u.test(exception.sourceVersion)
  ) {
    throw new Error("The exception package or release scope does not match the candidate");
  }

  const approvedAt = Date.parse(exception.approvedAt);
  const expiresAt = Date.parse(exception.expiresAt);
  if (
    !Number.isFinite(approvedAt) ||
    !Number.isFinite(expiresAt) ||
    approvedAt > now.getTime() ||
    expiresAt <= now.getTime() ||
    exception.maxValidityDays !== 14 ||
    expiresAt <= approvedAt ||
    expiresAt - approvedAt > exception.maxValidityDays * dayMs
  ) {
    throw new Error("The security exception is expired or has an invalid validity window");
  }
  if (!exception.approval.includes("Explicit maintainer authorization")) {
    throw new Error("The exception does not record explicit maintainer authorization");
  }

  const changeset = changesetText;
  if (packageManifest.version === exception.sourceVersion) {
    if (
      !changeset ||
      sha256(changeset) !== exception.changeset.sha256 ||
      !/^\.changeset\/[a-z0-9-]+\.md$/u.test(exception.changeset.path) ||
      exception.changeset.package !== exception.package ||
      !bumpedVersion(exception.sourceVersion, exception.changeset.bump) ||
      bumpedVersion(exception.sourceVersion, exception.changeset.bump) !==
        exception.releaseVersion ||
      exception.changeset.proposedVersion !== exception.releaseVersion ||
      !changeset.includes(`"${exception.package}": ${exception.changeset.bump}`)
    ) {
      throw new Error("The approved major Changeset is absent or has changed");
    }
  } else if (packageManifest.version === exception.releaseVersion) {
    if (changeset || !changelogText.includes(`## ${exception.releaseVersion}`)) {
      throw new Error("The versioned candidate does not match the consumed Changeset");
    }
  }

  if (
    packageManifest.devDependencies?.npm !== "12.2.3" ||
    installedNpmVersion !== "12.2.3" ||
    installedTarVersion !== "7.5.22" ||
    exception.auditBaseline.command !== "bun audit --json" ||
    exception.auditBaseline.exitCode !== 1 ||
    !exception.auditBaseline.compareAllFindingsExactly ||
    sha256(baselineRaw) !== exception.auditBaseline.rawReportSha256 ||
    sha256(currentRaw) !== exception.auditBaseline.rawReportSha256 ||
    sha256(lockRaw) !== exception.auditBaseline.lockSha256 ||
    baselineStderr !== rawStderr ||
    baselineExitCode !== rawExitCode ||
    rawStderr !== "" ||
    rawExitCode !== `${exception.auditBaseline.exitCode}\n`
  ) {
    throw new Error("The npm/tar installation or complete audit baseline changed");
  }

  const lock = Bun.JSONC.parse(lockRaw) as {
    workspaces: Record<string, { devDependencies?: Record<string, string> }>;
    packages: Record<string, [string, string, { dependencies?: Record<string, string> }]>;
  };
  const version = (key: string, name: string): string | undefined => {
    const resolved = lock.packages[key]?.[0];
    const prefix = `${name}@`;
    return resolved?.startsWith(prefix) ? resolved.slice(prefix.length) : undefined;
  };
  if (
    lock.workspaces[""]?.devDependencies?.npm !== "12.2.3" ||
    version("npm", "npm") !== "12.2.3" ||
    lock.packages.npm?.[2]?.dependencies?.tar !== "^7.5.22" ||
    version("npm/tar", "tar") !== "7.5.23" ||
    version("npm/libnpmdiff", "libnpmdiff") !== "9.0.5" ||
    lock.packages["npm/libnpmdiff"]?.[2]?.dependencies?.tar !== "^7.5.1" ||
    version("npm/node-gyp", "node-gyp") !== "13.1.0" ||
    lock.packages["npm/node-gyp"]?.[2]?.dependencies?.tar !== "^7.5.7" ||
    version("npm/pacote", "pacote") !== "22.0.1" ||
    lock.packages["npm/pacote"]?.[2]?.dependencies?.tar !== "^7.4.3"
  ) {
    throw new Error("The locked npm/tar dependency paths or versions changed");
  }

  const baselineFindings = normalizeAuditReport(JSON.parse(baselineRaw) as AuditReport);
  const currentFindings = normalizeAuditReport(JSON.parse(currentRaw) as AuditReport);
  if (stableStringify(currentFindings) !== stableStringify(baselineFindings)) {
    throw new Error("Current findings differ from the complete reviewed audit baseline");
  }

  const high = currentFindings.filter((finding) => finding.severity === "high");
  const nonHigh = currentFindings.filter((finding) => finding.severity !== "high");
  const exceptionAdvisories = [...exception.advisories].sort((a, b) => a.id.localeCompare(b.id));
  const highIds = high.map((finding) => finding.id).sort();
  const exceptionIds = exceptionAdvisories.map((finding) => finding.id);
  if (
    exception.auditBaseline.uniqueAdvisories !== 24 ||
    exception.auditBaseline.high !== 19 ||
    exception.auditBaseline.moderate !== 4 ||
    exception.auditBaseline.low !== 1 ||
    high.length !== 19 ||
    nonHigh.length !== 5 ||
    stableStringify(highIds) !== stableStringify(exceptionIds) ||
    high.some((finding) => finding.package !== "tar")
  ) {
    throw new Error("Only the exact 19 approved high tar advisories may be excepted");
  }

  const fixedVersions = new Map<string, string[]>([
    ["GHSA-25mm-r35j-6hgm", ["8.0.0"]],
    ["GHSA-3wwj-8j6r-q339", ["8.0.0"]],
    ["GHSA-4pf9-5fpx-xmr6", ["8.0.0"]],
    ["GHSA-6wwr-g865-f46r", ["8.0.0"]],
    ["GHSA-72fp-85cc-g945", ["8.0.0"]],
    ["GHSA-7c32-79xj-j3jp", ["8.0.2"]],
    ["GHSA-98v3-7xjr-fg83", ["8.0.0"]],
    ["GHSA-9hmx-4f52-v64x", ["8.0.0"]],
    ["GHSA-ffhw-4r4q-5cwv", ["8.0.0"]],
    ["GHSA-gvrf-jx37-rjv5", ["8.0.0"]],
    ["GHSA-hqgx-p3r3-2cfg", ["8.0.0"]],
    ["GHSA-jmj2-9c5q-vw73", ["8.0.0"]],
    ["GHSA-mhqm-9wj8-w7r4", ["8.0.0"]],
    ["GHSA-mpg7-vg3p-wc3m", ["8.0.0"]],
    ["GHSA-ph3c-p786-j4rp", ["7.5.24"]],
    ["GHSA-qv2w-fc3h-pm27", ["8.0.0"]],
    ["GHSA-rgjp-p5j7-w36x", ["8.0.0"]],
    ["GHSA-wpwg-r92p-fjjh", ["8.0.0"]],
    ["GHSA-xm6h-2993-3ch9", ["8.0.0"]],
  ]);
  const paths = [
    "@klnap/next-proxy-chain (devDependency npm@12.2.3) > bundled npm dependency tar@7.5.22",
    "npm@12.2.3 > libnpmdiff@9.0.5 > bundled tar@7.5.22",
    "npm@12.2.3 > node-gyp@13.1.0 > bundled tar@7.5.22",
    "npm@12.2.3 > pacote@22.0.1 > bundled tar@7.5.22",
  ];
  for (const advisory of exceptionAdvisories) {
    const finding = high.find((item) => item.id === advisory.id);
    if (
      !finding ||
      advisory.package !== "tar" ||
      advisory.severity !== "high" ||
      advisory.lockfileVersion !== "7.5.23" ||
      stableStringify(advisory.installedOrBundledVersions) !==
        stableStringify(["7.5.22", "7.5.23"]) ||
      advisory.vulnerableRange !== finding.vulnerable_versions ||
      stableStringify(advisory.fixedVersions) !== stableStringify(fixedVersions.get(advisory.id)) ||
      stableStringify(advisory.dependencyPaths) !== stableStringify(paths)
    ) {
      throw new Error(`The exception scope does not exactly match ${advisory.id}`);
    }
  }

  return highIds;
};

const run = (): void => {
  const releaseVersion = process.env.SECURITY_EXCEPTION_RELEASE;
  if (!releaseVersion || !/^\d+\.\d+\.\d+$/u.test(releaseVersion)) {
    throw new Error("SECURITY_EXCEPTION_RELEASE must name the exact release version");
  }
  const exceptionPath = resolve(root, `security/exceptions/${releaseVersion}.json`);
  const exception = readJSON<SecurityException>(exceptionPath);
  const baselinePath = resolve(root, exception.auditBaseline.path);
  const baselineRaw = readFileSync(baselinePath, "utf8");
  const rawStderr = readFileSync(resolve(root, exception.auditBaseline.rawStderrPath), "utf8");
  const rawExitCode = readFileSync(resolve(root, exception.auditBaseline.rawExitCodePath), "utf8");
  const lockRaw = readFileSync(resolve(root, "bun.lock"), "utf8");
  const packageManifest = readJSON<{
    name: string;
    version: string;
    devDependencies?: Record<string, string>;
  }>(resolve(root, "package.json"));
  const installedNpmVersion = readJSON<{ version: string }>(
    resolve(root, "node_modules/npm/package.json"),
  ).version;
  const installedTarVersion = readJSON<{ version: string }>(
    resolve(root, "node_modules/npm/node_modules/tar/package.json"),
  ).version;
  const changesetPath = resolve(root, exception.changeset.path);
  let changesetText: string | undefined;
  try {
    changesetText = readFileSync(changesetPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const changelogText = readFileSync(resolve(root, "CHANGELOG.md"), "utf8");
  const audit = spawnSync("bun", ["audit", "--json"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (audit.error) throw audit.error;
  if (audit.status !== 1 || !audit.stdout) {
    throw new Error(`bun audit returned unexpected status ${String(audit.status)}`);
  }

  const allowGhsa = validateSecurityException({
    now: new Date(),
    releaseEnvironment: process.env.SECURITY_EXCEPTION_RELEASE,
    packageManifest,
    changesetText,
    changelogText,
    exception,
    baselineRaw,
    currentRaw: audit.stdout,
    baselineStderr: rawStderr,
    baselineExitCode: rawExitCode,
    rawStderr: audit.stderr,
    rawExitCode: `${audit.status}\n`,
    lockRaw,
    installedNpmVersion,
    installedTarVersion,
  });
  const output = process.env.GITHUB_OUTPUT;
  if (output) writeFileSync(output, `allow-ghsas=${allowGhsa.join(", ")}\n`, { flag: "a" });
  console.log(
    `Validated the time-limited ${releaseVersion} exception for ${allowGhsa.length} exact tar advisories; all other audit findings match the reviewed baseline.`,
  );
};

if (import.meta.main) {
  try {
    run();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Security exception validation failed");
    process.exitCode = 1;
  }
}
