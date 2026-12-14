import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

// Install the workspace's pinned CCC and Fiber SDKs only when its lock changes.
const cwd = "fibercircle";
const npm = (...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args],
  { cwd, stdio: "inherit" });
const marker = cwd + "/node_modules/.cellroute-lock";
const digest = createHash("sha256").update(readFileSync(cwd + "/package-lock.json")).digest("hex");
if (!existsSync(marker) || readFileSync(marker, "utf8") !== digest) {
  npm("ci", "--no-audit", "--no-fund");
  writeFileSync(marker, digest);
}
if (process.env.npm_lifecycle_event === "predev") npm("run", "ci:build:coordinator");
else npm("run", "build", "--workspace", "@fibercircle/rules");
