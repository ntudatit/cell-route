import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { FIBER_ROUTE_PREFIXES, isFiberRoute } from "../vite.config";

describe("Portal isolation", () => {
  it("matches deployed Fiber pages and excludes wallet and retired routes", () => {
    const config = JSON.parse(readFileSync("vercel.json", "utf8"));
    const paths = config.headers.map((rule: { source: string }) => rule.source.replace("/:path*", ""));
    expect(paths.sort()).toEqual([...FIBER_ROUTE_PREFIXES, "/fibercircle-runtime.html"].sort());
    for (const route of FIBER_ROUTE_PREFIXES) {
      expect(isFiberRoute(route + "?tab=pay#status")).toBe(true);
      expect(isFiberRoute(route + "-other")).toBe(false);
    }
    for (const route of ["/wallet", "/fiber-funding", "/fibercircle/", "/fiber-ai", "/fiber-lab"]) {
      expect(isFiberRoute(route)).toBe(false);
    }
    expect(config.rewrites).toEqual([{ source: "/(.*)", destination: "/index.html" }]);
  });
});
