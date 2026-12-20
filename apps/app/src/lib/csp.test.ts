import { describe, expect, it, vi } from "vitest";
import { contentSecurityPolicy } from "./csp";

// csp.ts reads env.ts (server-only, and only for NODE_ENV): here, the production server's.
vi.mock("@/lib/env", () => ({ env: { NODE_ENV: "production" } }));

/** The policy's directives by name: "frame-src" → ["'self'", "https://…"]. */
function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split("; ").map((directive) => {
      const [name, ...sources] = directive.split(" ");
      return [name, sources];
    }),
  );
}

describe("contentSecurityPolicy", () => {
  it("frames only the app's own pages unless told otherwise", () => {
    const policy = directives(contentSecurityPolicy("nonce"));
    expect(policy.get("frame-src")).toEqual(["'self'"]);
    // Nobody else frames the app's pages.
    expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
  });

  it("frames the origins in `frames`, and only lets them be framed", () => {
    const embed = "https://forms.example.com";
    const policy = directives(contentSecurityPolicy("nonce", { frames: [embed] }));
    expect(policy.get("frame-src")).toEqual(["'self'", embed]);
    for (const [name, sources] of policy) {
      if (name !== "frame-src") expect(sources, name).not.toContain(embed);
    }
  });

  it("keeps each allowance in its own directive", () => {
    const policy = directives(
      contentSecurityPolicy("nonce", {
        connect: ["https://api.example.com"],
        scripts: ["https://scripts.example.com"],
        frames: ["https://frames.example.com"],
      }),
    );
    expect(policy.get("connect-src")).toContain("https://api.example.com");
    expect(policy.get("script-src")).toContain("https://scripts.example.com");
    expect(policy.get("script-src")).toContain("'nonce-nonce'");
    expect(policy.get("frame-src")).toEqual(["'self'", "https://frames.example.com"]);
  });

  it("lets workers come only from `workers`, when given", () => {
    expect(directives(contentSecurityPolicy("nonce")).has("worker-src")).toBe(false);
    const policy = directives(contentSecurityPolicy("nonce", { workers: ["'self'", "blob:"] }));
    expect(policy.get("worker-src")).toEqual(["'self'", "blob:"]);
  });

  it("sends reports to `report`, when given", () => {
    expect(directives(contentSecurityPolicy("nonce")).has("report-uri")).toBe(false);
    const policy = directives(contentSecurityPolicy("nonce", { report: "/api/csp-report" }));
    expect(policy.get("report-uri")).toEqual(["/api/csp-report"]);
    expect(policy.get("report-to")).toEqual(["csp"]);
  });
});
