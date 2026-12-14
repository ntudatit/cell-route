import routers from "./routers.json";
import { CKB } from "./model";

// Pinned Testnet identities from https://www.fiber.world/docs/quick-start/network-resources
export function selectRouter(address?: string, key?: string) {
  const pubkey = key?.trim().toLowerCase().replace(/^0x/, "");
  const custom = address?.trim();
  const peer = routers.find((r) =>
    custom ? r.address === custom : r.name === "bracer",
  );
  if (peer && pubkey && peer.pubkey !== pubkey) return null;
  if (peer) return { ...peer, publicRouter: true };
  if (!custom || !pubkey || !/^(02|03)[0-9a-f]{64}$/.test(pubkey)) return null;
  return { name: "Custom", address: custom, pubkey, publicRouter: false };
}

export const router = selectRouter(
  import.meta.env.VITE_FIBER_HUB_MULTIADDR,
  import.meta.env.VITE_FIBER_HUB_PUBKEY,
);
export const minimumCKB = 500n * 100000000n;
export function fundingAllowed(
  asset: string,
  amount: bigint,
  publicRouter: boolean,
) {
  return publicRouter ? asset === CKB && amount >= minimumCKB : amount > 0n;
}
