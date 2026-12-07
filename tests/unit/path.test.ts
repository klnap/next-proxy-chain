import { describe, expect, it } from "bun:test";
import { path } from "../../src/core/matching";

describe("path() glob and regex contracts", () => {
  it("matches exact paths", () => {
    const re = path("/dashboard");
    expect(re.test("/dashboard")).toBe(true);
    expect(re.test("/dashboard/settings")).toBe(false);
    expect(re.test("/en/dashboard")).toBe(false);
  });

  it("matches root path exactly", () => {
    const re = path("/");
    expect(re.test("/")).toBe(true);
    expect(re.test("/en")).toBe(false);
    expect(re.test("/foo")).toBe(false);
  });

  it("keeps RegExp start and end anchors", () => {
    const re = path(/^\/foo$/);
    expect(re.test("/foo")).toBe(true);
    expect(re.test("/foo/bar")).toBe(false);
    expect(re.test("/x/foo")).toBe(false);
  });

  it("treats trailing * as exactly one segment", () => {
    const re = path("/api/*");
    expect(re.test("/api/users")).toBe(true);
    expect(re.test("/api/users/123")).toBe(false);
    expect(re.test("/api")).toBe(false);
  });

  it("treats trailing ** as zero or more subsequent segments", () => {
    const re = path("/api/**");
    expect(re.test("/api")).toBe(true);
    expect(re.test("/api/users")).toBe(true);
    expect(re.test("/api/users/123")).toBe(true);
  });

  it("matches an internal ** as zero or more segments", () => {
    const api = path("/api/**/edit");
    expect(api.test("/api/edit")).toBe(true);
    expect(api.test("/api/products/edit")).toBe(true);
    expect(api.test("/api/a/b/edit")).toBe(true);
    expect(api.test("/api")).toBe(false);
    expect(api.test("/api/editor")).toBe(false);
    expect(api.test("/apix/edit")).toBe(false);
    expect(api.test("/api/edit/more")).toBe(false);
    const root = path("/**/edit");
    expect(root.test("/edit")).toBe(true);
    expect(root.test("/a/b/edit")).toBe(true);
    expect(root.test("/")).toBe(false);
    expect(root.test("/editor")).toBe(false);
  });

  it("collapses consecutive globstars", () => {
    expect(path("/api/**/**").test("/api")).toBe(true);
    expect(path("/api/**/**").test("/api/a/b")).toBe(true);
    expect(path("/api/**/**").test("/other")).toBe(false);
    expect(path("/api/**/**/edit").test("/api/edit")).toBe(true);
    expect(path("/api/**/**/edit").test("/api/a/b/edit")).toBe(true);
    expect(path("/api/**/**/edit").source).toBe(path("/api/**/edit").source);
  });

  it("supports several internal globstars and mixes them with * and :id", () => {
    const re = path("/a/**/b/**/c");
    expect(re.test("/a/b/c")).toBe(true);
    expect(re.test("/a/x/b/c")).toBe(true);
    expect(re.test("/a/b/y/c")).toBe(true);
    expect(re.test("/a/x/b/y/z/c")).toBe(true);
    expect(re.test("/a/b")).toBe(false);
    const one = path("/a/*/**/c");
    expect(one.test("/a/x/c")).toBe(true);
    expect(one.test("/a/x/y/c")).toBe(true);
    expect(one.test("/a/c")).toBe(false);
    expect(path("/a/**/:id").test("/a/1")).toBe(true);
    expect(path("/a/**/:id").test("/a")).toBe(false);
    expect(path("/a/**/*").test("/a/x/y")).toBe(true);
    expect(path("/a/**/*").test("/a")).toBe(false);
  });

  it("keeps * as exactly one segment next to **", () => {
    expect(path("/api/*/edit").test("/api/edit")).toBe(false);
    expect(path("/api/*/edit").test("/api/a/edit")).toBe(true);
    expect(path("/api/*/edit").test("/api/a/b/edit")).toBe(false);
  });

  it("does not backtrack catastrophically on consecutive or repeated globstars", () => {
    const miss = `/api${"/x".repeat(5000)}/miss`;
    for (const pattern of ["/api/**/**/**/**/**/edit", "/api/**/a/**/b/**/edit"]) {
      const start = performance.now();
      expect(path(pattern).test(miss)).toBe(false);
      expect(performance.now() - start).toBeLessThan(1000);
    }
  });

  it("matches :id as one path segment", () => {
    const re = path("/users/:id");
    expect(re.test("/users/123")).toBe(true);
    expect(re.test("/users/abc-def")).toBe(true);
    expect(re.test("/users")).toBe(false);
    expect(re.test("/users/123/posts")).toBe(false);
  });

  it("matches RegExp patterns without anchors when unanchored", () => {
    const re = path(/^\/v[0-9]+\/.*/);
    expect(re.test("/v1/users")).toBe(true);
    expect(re.test("/v2/admin/settings")).toBe(true);
    expect(re.test("/users")).toBe(false);
  });
});
