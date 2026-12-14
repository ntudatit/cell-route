import { defineConfig } from "vite";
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
    if (isFiberRoute(request.url)) {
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

export default defineConfig({
  plugins: [fiberRouteIsolation(), react()],
  server: {
    watch: { ignored: ["**/fibercircle/contracts/target/**", "**/fibercircle/data/**"] },
    port: 5173,
    strictPort: true,
    proxy: { '/ssri-rpc': { target: 'http://127.0.0.1:9090', rewrite: () => '/' } },
  },
  preview: {
    port: 4173,
    strictPort: true,
    proxy: { '/ssri-rpc': { target: 'http://127.0.0.1:9090', rewrite: () => '/' } },
  },
  worker: {
    format: "es",
  },
});
