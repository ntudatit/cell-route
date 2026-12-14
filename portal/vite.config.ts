import { localCircleCoordinator } from "./scripts/local-circle";
import { defineConfig, loadEnv } from "vite";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import type { Connect } from "vite";
import { isFiberRoute } from "./src/utils/routes";
export { isFiberRoute, FIBER_ROUTE_PREFIXES } from "./src/utils/routes";
const isolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "cross-origin",
};

function fiberRouteIsolation() {
  const middleware: Connect.NextHandleFunction = (request, response, next) => {
    if (
      isFiberRoute(request.url) ||
      request.url?.split("?")[0] === "/fibercircle-runtime.html"
    ) {
      for (const [name, value] of Object.entries(isolationHeaders)) {
        response.setHeader(name, value);
      }
    }
    next();
  };

  return {
    name: "fiber-route-cross-origin-isolation",
    configureServer(server: { middlewares: Connect.Server }) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server: { middlewares: Connect.Server }) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd());
  const circle =
    mode !== "mainnet" &&
    (env.VITE_CKB_NETWORK || "testnet").trim().toLowerCase() === "testnet";
  const proxy = {
    "/ssri-rpc": { target: "http://127.0.0.1:9090", rewrite: () => "/" },
    ...(circle && {
      "/fibercircle-api": {
        target: "http://127.0.0.1:8081",
        rewrite: (path: string) => path.slice("/fibercircle-api".length),
      },
    }),
  };
  return {
    resolve: {
      dedupe: ["react", "react-dom"],
      alias: {
        "@cellroute/circle-tx": fileURLToPath(
          new URL("./fibercircle/apps/web/src/circle-tx.ts", import.meta.url),
        ),
        "@cellroute/fibercircle": fileURLToPath(
          new URL("./fibercircle/apps/web/src/portal.tsx", import.meta.url),
        ),
      },
    },
    define: {
      "import.meta.env.VITE_CIRCLE_RUNTIME_PATH": JSON.stringify(
        "/fibercircle-runtime.html",
      ),
      "import.meta.env.VITE_CIRCLE_ENABLED": JSON.stringify(circle),
    },
    build: {
      rollupOptions: {
        input: circle
          ? ["index.html", "fibercircle-runtime.html"]
          : ["index.html"],
      },
    },
    plugins: [
      {
        // Use the portal signer's CCC transaction classes. The isolated
        // Fiber payment runtime keeps its own SDK and client version.
        name: "circle-portal-signer",
        enforce: "pre",
        resolveId(id, importer) {
          if (
            id === "@ckb-ccc/core" &&
            importer?.endsWith("/fibercircle/apps/web/src/circle-tx.ts")
          ) {
            return this.resolve(
              id,
              fileURLToPath(new URL("./src/main.tsx", import.meta.url)),
              { skipSelf: true },
            );
          }
        },
      },
      circle && !env.VITE_COORDINATOR_URL && localCircleCoordinator(),
      fiberRouteIsolation(),
      react(),
    ],
    server: {
      watch: {
        ignored: [
          "**/fibercircle/contracts/target/**",
          "**/fibercircle/infra/invoice/target/**",
          "**/fibercircle/data/**",
        ],
      },
      port: 5173,
      strictPort: true,
      proxy,
    },
    preview: {
      port: 4173,
      strictPort: true,
      proxy,
    },
    worker: {
      format: "es",
    },
  };
});
