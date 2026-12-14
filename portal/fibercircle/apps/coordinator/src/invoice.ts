import { ccc } from "@ckb-ccc/shell";
import { ApiError, ckbAsset, requireApi, type VerifyInvoice } from "./model.js";

import { parseSignedInvoice } from "./native-invoice.js";

export interface ParsedInvoice {
  currency: string;
  amount: string | null;
  signature: string | null;
  data: {
    timestamp: string;
    payment_hash: string;
    attrs: Record<string, string>[];
  };
}

async function parseRpc(
  rpcUrl: string | undefined,
  input: { invoice: string },
) {
  requireApi(rpcUrl, 503, "Fiber invoice parser is unset");
  let reply;
  try {
    const response = await fetch(rpcUrl, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "parse_invoice",
        params: [{ invoice: input.invoice }],
      }),
    });
    if (!response.ok) throw new Error("Fiber RPC response failed");
    reply = (await response.json()) as {
      result?: { invoice: ParsedInvoice };
      error?: unknown;
    };
  } catch {
    throw new ApiError(503, "Fiber invoice parser is unavailable");
  }
  if (reply.error)
    throw new ApiError(400, "Fiber rejected the invoice encoding");
  return reply.result?.invoice;
}

export function fiberInvoiceVerifier(
  rpcUrl: string | undefined,
  binary?: string,
): VerifyInvoice {
  return async (input, terms) => {
    const invoice = binary
      ? await parseSignedInvoice(binary, input.invoice)
      : await parseRpc(rpcUrl, input);
    try {
      const attrs = Object.assign({}, ...(invoice?.data.attrs ?? []));
      const asset = attrs.udt_script
        ? ccc.Script.fromBytes(attrs.udt_script).hash()
        : ckbAsset;
      const expiresAt =
        BigInt(invoice?.data.timestamp ?? "0") +
        1000n * BigInt(attrs.expiry_time ?? "0");
      requireApi(
        invoice?.currency === "Fibt" &&
          invoice.signature &&
          BigInt(invoice.amount ?? "0") === terms.amount &&
          asset === terms.asset &&
          invoice.data.payment_hash.toLowerCase() === input.hash &&
          attrs.payee_public_key?.toLowerCase() === terms.payee &&
          !attrs.fallback_addr &&
          expiresAt >= BigInt(terms.deadline) * 1000n,
        400,
        "Invoice must match the Testnet asset, contribution, hash, winner and payment window",
      );
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(502, "Fiber returned invalid invoice data");
    }
  };
}
