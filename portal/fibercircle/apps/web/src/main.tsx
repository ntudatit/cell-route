import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CoordinatorApi } from "./api";
import { App } from "./app";
import { browserPayments } from "./payment";
import type { WalletAdapter } from "./wallet";
import "./styles.css";

let loadedWallet: Promise<WalletAdapter> | undefined;
const loadWallet = () =>
  (loadedWallet ??= import("./wallet").then((module) => module.joyWallet()));
const wallet: WalletAdapter = {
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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App
      api={
        new CoordinatorApi(
          import.meta.env.VITE_COORDINATOR_URL ||
            (import.meta.env.DEV
              ? "http://localhost:8081"
              : "/fibercircle-api"),
        )
      }
      wallet={wallet}
      payments={browserPayments()}
    />
  </StrictMode>,
);
