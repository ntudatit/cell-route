import type { ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

function isolateRuntime(
  url: string | undefined,
  response: ServerResponse,
  next: () => void,
) {
  if (url?.split("?")[0] === "/fibercircle/fiber-runtime.html") {
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  }
  next();
}

export default defineConfig({
  base: "/fibercircle/",
  envDir: fileURLToPath(new URL("../../", import.meta.url)),
  plugins: [
    {
      name: "isolated-fiber-window",
      configureServer(server) {
        server.middlewares.use((req, res, next) =>
          isolateRuntime(req.url, res, next),
        );
      },
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) =>
          isolateRuntime(req.url, res, next),
        );
      },
    },
  ],
  build: {
    rolldownOptions: {
      input: {
        index: fileURLToPath(new URL("./index.html", import.meta.url)),
        payment: fileURLToPath(
          new URL("./fiber-runtime.html", import.meta.url),
        ),
      },
    },
  },
});
