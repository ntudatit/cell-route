import { CoordinatorApi } from "./api";
import { browserPayments } from "./payment";
import type { WalletAdapter } from "./wallet";

let loadedWallet: Promise<WalletAdapter> | undefined;
const loadWallet = () =>
  (loadedWallet ??= import("./wallet").then((module) => module.joyWallet()));
export const wallet: WalletAdapter = {
  async prepare(circle, action) {
    return (await loadWallet()).prepare!(circle, action);
  },
  async connect() {
    return (await loadWallet()).connect();
  },
  async sign(address, message) {
    return (await loadWallet()).sign(address, message);
  },
  async disconnect() {
    if (loadedWallet) await (await loadedWallet).disconnect();
  },
};

export { CoordinatorApi, browserPayments };
