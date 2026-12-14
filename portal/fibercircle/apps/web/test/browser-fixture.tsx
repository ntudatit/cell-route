import { ccc } from "@ckb-ccc/core";
import { createRoot } from "react-dom/client";
import { CoordinatorApi } from "../src/api";
import { App } from "../src/app";
import type { Payments } from "../src/payment";
import "../src/styles.css";

// Vite's build inputs exclude this local browser fixture.
if (!import.meta.env.DEV) throw new Error("Local development only");
const path = new URLSearchParams(location.search).get("path");
if (path?.startsWith("/") && !path.startsWith("//"))
  history.replaceState(null, "", "/fibercircle" + path);
const client = ccc.ClientPublicTestnet.open({
  urls: ["https://testnet.ckbapp.dev/"],
});
const native = new ccc.SignerCkbPrivateKey(
  client.value,
  crypto.getRandomValues(new Uint8Array(32)),
);
const wallet = {
  connect: () => native.getRecommendedAddress(),
  sign: (_address: string, message: string) => native.signMessage(message),
  disconnect: async () => {},
};
const connection = async () => {
  const address = await native.getRecommendedAddressObj();
  return {
    publicKey: "02" + address.script.hash().slice(2),
    fundingAddress: address.toString(),
    phase: "ready" as const,
  };
};
const payments: Payments = {
  configured: true,
  open: connection,
  async call(method) {
    if (method === "status") return (await connection()) as never;
    throw new Error("This fixture cannot move funds");
  },
  disconnect() {},
};

createRoot(document.getElementById("root")!).render(
  <App
    api={
      new CoordinatorApi(
        import.meta.env.VITE_COORDINATOR_URL || "http://localhost:8081",
      )
    }
    wallet={wallet}
    payments={payments}
  />,
);
