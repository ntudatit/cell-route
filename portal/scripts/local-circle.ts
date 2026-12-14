import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import type { Plugin } from "vite";

// Only start the local Testnet service on demand, never in preview or builds.
export function localCircleCoordinator(): Plugin {
  return {
    name: "local-circle-coordinator",
    configureServer(server) {
      let child: ChildProcess | undefined;
      let starting: Promise<void> | undefined;
      const stop = () => child?.kill();
      process.once("exit", stop);
      server.httpServer?.once("close", () => {
        process.off("exit", stop);
        stop();
      });

      async function ready() {
        try {
          const response = await fetch("http://127.0.0.1:8081/health", {
            signal: AbortSignal.timeout(800),
          });
          await response.body?.cancel();
          return true;
        } catch {
          return false;
        }
      }

      async function start(origin: string) {
        if (await ready()) return;
        if (!child) {
          child = spawn(
            process.execPath,
            [
              "--env-file-if-exists=.env.coordinator",
              "apps/coordinator/dist/index.js",
            ],
            {
              cwd: "fibercircle",
              stdio: "inherit",
              env: {
                ...process.env,
                COORDINATOR_PORT: "8081",
                COORDINATOR_HOST: "127.0.0.1",
                COORDINATOR_WEB_ORIGIN: origin,
              },
            },
          );
          child.once("exit", () => {
            child = undefined;
          });
        }
        for (let i = 0; i < 200 && child; i++) {
          await delay(100);
          if (await ready()) return;
        }
        throw new Error("FiberCircle coordinator unavailable");
      }

      server.middlewares.use("/fibercircle-api", async (req, res, next) => {
        const host = req.headers.host ?? "";
        if (!/^(localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(host)) return next();
        try {
          starting ??= start(
            (server.config.server.https ? "https://" : "http://") + host,
          ).finally(() => {
            starting = undefined;
          });
          await starting;
          next();
        } catch {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({ error: "FiberCircle coordinator unavailable" }),
          );
        }
      });
    },
  };
}
