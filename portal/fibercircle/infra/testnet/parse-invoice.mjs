import { createServer } from "node:http";

const maxRequestBytes = 8_192;
const upstreamPort = Number(process.env.FIBER_RPC_PORT ?? 8227);
if (
  !Number.isInteger(upstreamPort) ||
  upstreamPort < 1 ||
  upstreamPort > 65_535
)
  throw new Error("Invalid Fiber RPC port");
const upstream = `http://127.0.0.1:${upstreamPort}/`;

function reply(response, status, message) {
  response.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(message));
}

const server = createServer(
  { requestTimeout: 10_000, headersTimeout: 5_000 },
  async (request, response) => {
    if (request.method !== "POST" || request.url !== "/") {
      reply(response, 404, { error: "Unknown endpoint" });
      return;
    }
    if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
      reply(response, 415, { error: "Expected JSON" });
      return;
    }

    let payload;
    try {
      let bytes = 0;
      const chunks = [];
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        bytes += chunk.length;
        if (bytes > maxRequestBytes) {
          response.setHeader("connection", "close");
          reply(response, 413, { error: "Request too large" });
          return;
        }
        chunks.push(chunk);
      }
      payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      reply(response, 400, { error: "Invalid JSON" });
      return;
    }

    const id = payload?.id;
    const invoice = payload?.params?.[0]?.invoice;
    if (
      payload?.jsonrpc !== "2.0" ||
      (typeof id !== "number" && typeof id !== "string" && id !== null) ||
      !Array.isArray(payload.params) ||
      payload.params.length !== 1 ||
      typeof invoice !== "string" ||
      invoice.length === 0
    ) {
      reply(response, 400, { error: "Invalid invoice request" });
      return;
    }
    if (payload.method !== "parse_invoice") {
      reply(response, 403, { error: "Method forbidden" });
      return;
    }

    try {
      // Rebuild the RPC request so caller-supplied headers and fields stay here.
      const rpc = await fetch(upstream, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(5_000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: "parse_invoice",
          params: [{ invoice }],
        }),
      });
      if (!rpc.ok) throw new Error("Fiber RPC failed");
      reply(response, 200, await rpc.json());
    } catch {
      reply(response, 502, { error: "Fiber invoice parser unavailable" });
    }
  },
);

server.listen(8230, "127.0.0.1");
