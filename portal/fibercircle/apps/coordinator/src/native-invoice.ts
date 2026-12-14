import { execFile } from "node:child_process";
import { ApiError } from "./model.js";
import type { ParsedInvoice } from "./invoice.js";

let active = 0;

// One bounded, stateless verifier per request. No keys or Fiber node RPC.
export async function parseSignedInvoice(binary: string, invoice: string) {
  if (Buffer.byteLength(invoice) > 8192 || !invoice.startsWith("fibt"))
    throw new ApiError(400, "Expected a Testnet invoice");
  if (active >= 4) throw new ApiError(503, "Invoice verifier busy");
  active++;
  try {
    return await new Promise<ParsedInvoice>((resolve, reject) => {
      const child = execFile(
        binary,
        [],
        { timeout: 5000, maxBuffer: 65536, windowsHide: true },
        (error, stdout) => {
          if (error) {
            reject(
              error.code === 2
                ? new ApiError(400, "Invalid signed invoice")
                : new ApiError(503, "Invoice verifier unavailable"),
            );
            return;
          }
          try {
            resolve(JSON.parse(stdout) as ParsedInvoice);
          } catch {
            reject(new ApiError(502, "Invalid invoice verifier response"));
          }
        },
      );
      child.stdin?.on("error", () =>
        reject(new ApiError(503, "Invoice verifier unavailable")),
      );
      child.stdin?.end(invoice);
    });
  } finally {
    active--;
  }
}
