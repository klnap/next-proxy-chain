import { describe, expect, it } from "bun:test";
import { path } from "../../src/core/matching";

// Independent reference: `**` is zero or more segments (empty ones included),
// `*` and `:id` are exactly one non-empty segment, anything else is a literal.
function reference(tokens: string[], segments: string[]): boolean {
  const fits = (i: number, j: number): boolean => {
    if (i === tokens.length) return j === segments.length;
    const token = tokens[i] as string;
    if (token === "**") return fits(i + 1, j) || (j < segments.length && fits(i, j + 1));
    const segment = segments[j];
    if (segment === undefined) return false;
    const one = token === "*" || token === ":id" ? segment !== "" : segment === token;
    return one && fits(i + 1, j + 1);
  };
  return fits(0, 0);
}

function sequences(alphabet: string[], min: number, max: number): string[][] {
  const out: string[][] = [];
  let level: string[][] = [[]];
  for (let length = 1; length <= max; length++) {
    level = level.flatMap((prefix) => alphabet.map((item) => [...prefix, item]));
    if (length >= min) out.push(...level);
  }
  return out;
}

describe("path() against an independent reference matcher", () => {
  it("agrees on every small pattern and path", () => {
    const patterns = sequences(["**", "*", "a", "b", ":id"], 1, 5);
    const paths = sequences(["a", "b", "c", ""], 1, 5).map((segments) => ({
      segments,
      text: `/${segments.join("/")}`,
    }));
    const mismatches: string[] = [];
    for (const tokens of patterns) {
      const re = path(`/${tokens.join("/")}`);
      for (const { segments, text } of paths) {
        if (re.test(text) !== reference(tokens, segments)) {
          mismatches.push(`/${tokens.join("/")} vs ${text}`);
          if (mismatches.length > 10) break;
        }
      }
    }
    expect(mismatches).toEqual([]);
  });
});

describe("path() matching cost", () => {
  // Runs in a child process so a regression times out instead of hanging the suite.
  it("stays near-linear for separated and consecutive globstars", () => {
    const module = JSON.stringify(new URL("../../src/core/matching.ts", import.meta.url).href);
    const script = `
      const { path } = await import(${module});
      const cases = [];
      for (const k of [2, 3, 4, 6]) {
        cases.push(["/a" + "/**/b".repeat(k) + "/c", "/a" + "/b".repeat(1000) + "/z"]);
      }
      cases.push(["/a/**/**/**/**/**/c", "/a" + "/b".repeat(1000) + "/z"]);
      cases.push(["/**/b/**/b/**/b/**/*", "/b".repeat(1000)]);
      for (const [pattern, miss] of cases) {
        const start = performance.now();
        path(pattern).test(miss);
        if (performance.now() - start > 100) throw new Error(pattern + " took too long");
      }
    `;
    const result = Bun.spawnSync([process.execPath, "-e", script], { timeout: 20_000 });
    expect(result.stderr.toString()).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
