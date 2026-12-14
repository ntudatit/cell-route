import { router } from "./router";
import type { Relay } from "./api";
import type { Locale } from "./i18n";

export interface Connection {
  local?: string;
  remote?: string;
  publicKey: string;
  fundingAddress: string;
  phase: "connected" | "opening" | "ready";
}

export type Observation =
  "Open" | "Received" | "Paid" | "Cancelled" | "Expired";
export interface PaymentCommands {
  status: { input: { asset: string }; output: Connection };
  fund: { input: { asset: string; amount: string }; output: Connection };
  create: {
    input: { asset: string; amount: string; seconds: number; scope: string };
    output: Pick<Relay, "invoice" | "hash">;
  };
  createCommission: {
    input: { asset: string; amount: string };
    output: Pick<Relay, "invoice" | "hash"> & { payee: string };
  };
  pay: {
    input: {
      asset: string;
      amount: string;
      invoice: string;
      hash: string;
      payee: string;
    };
    output: boolean;
  };
  observe: { input: { hashes: string[] }; output: Record<string, Observation> };
  retireCommission: { input: { hash: string }; output: boolean };
  settle: { input: { hash: string }; output: boolean };
  refund: {
    input: { hash: string; wasHeld: boolean };
    output: "cancelled" | "refunded" | "settled";
  };
}

export const routingFeeCap = 10_000_000n;

export interface Payments {
  configured: boolean;
  open(lock: string, asset: string, locale: Locale): Promise<Connection>;
  call<K extends keyof PaymentCommands>(
    method: K,
    input: PaymentCommands[K]["input"],
  ): Promise<PaymentCommands[K]["output"]>;
  disconnect(): void;
}

export function browserPayments(): Payments {
  let channel: BroadcastChannel | undefined;
  let lock: string | undefined;
  let channelId: string | undefined;
  const tabKey = "fibercircle-runtime";
  const configured = Boolean(router);
  const outstanding = new Map<string, () => void>();

  function disconnect() {
    for (const abandon of outstanding.values()) abandon();
    channel?.close();
    channel = undefined;
    lock = undefined;
  }

  function openChannel(id: string) {
    channel ??= new BroadcastChannel(`fibercircle-payment:${id}`);
    return channel;
  }

  function call<K extends keyof PaymentCommands>(
    method: K,
    input: PaymentCommands[K]["input"],
  ): Promise<PaymentCommands[K]["output"]> {
    if (!channel) throw new Error("payment-runtime-required");
    const bus = channel;
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      function clear() {
        clearInterval(interval);
        clearTimeout(timeout);
        bus.removeEventListener("message", onReply);
        outstanding.delete(id);
      }
      function abandon() {
        clear();
        reject(new Error("payment-runtime-unavailable"));
      }
      function onReply(
        event: MessageEvent<{
          id: string;
          reply: true;
          ok: boolean;
          result: PaymentCommands[K]["output"];
        }>,
      ) {
        if (event.data?.id !== id || event.data.reply !== true) return;
        clear();
        if (event.data.ok) resolve(event.data.result);
        else reject(new Error("payment-runtime-rejected"));
      }
      const message = { id, method, input };
      // Only the initial status handshake needs retransmission while the new tab loads.
      const interval =
        method === "status"
          ? setInterval(() => bus.postMessage(message), 500)
          : undefined;
      const timeout = setTimeout(
        abandon,
        method === "status" ? 18_000 : 45_000,
      );
      outstanding.set(id, abandon);
      bus.addEventListener("message", onReply);
      bus.postMessage(message);
    });
  }

  return {
    configured,
    call,
    disconnect,
    open(newLock, asset, locale) {
      if (!configured) throw new Error("payment-runtime-not-configured");
      if (lock !== newLock) {
        disconnect();
        const saved = sessionStorage.getItem(tabKey + newLock);
        channelId = saved ?? crypto.randomUUID();
        sessionStorage.setItem(tabKey + newLock, channelId);
        lock = newLock;
      }
      openChannel(channelId!);
      const target = new URL(
        import.meta.env.VITE_CIRCLE_RUNTIME_PATH ||
          import.meta.env.BASE_URL + "fiber-runtime.html",
        location.origin,
      );
      target.hash = new URLSearchParams({
        id: channelId!,
        lock: newLock,
        locale,
      }).toString();
      window.open(
        target,
        "fibercircle-payment-" + channelId,
        "popup,width=480,height=640",
      );
      return call("status", { asset });
    },
  };
}
