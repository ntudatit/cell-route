export function fiberAvailable(network: string) {
  const configured = (import.meta.env.VITE_FIBER_NETWORK ?? "testnet").toLowerCase();
  return network === configured && (network === "testnet" ||
    (network === "mainnet" && import.meta.env.VITE_FIBER_MAINNET_ENABLED === "true"));
}
