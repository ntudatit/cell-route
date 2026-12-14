import { ccc } from "@ckb-ccc/core";
import { JoyId } from "@ckb-ccc/joy-id";
import type { Signature, Circle } from "./api";
import { prepareCircle, type Action } from "./circle-tx";

export interface Draft {
  id: string;
  debit: string;
  fee: string;
  submit: (sent: (hash: string) => void) => Promise<void>;
}

export interface WalletAdapter {
  prepare?: (circle: Circle, action: Action) => Promise<Draft>;
  connect(): Promise<string>;
  sign(address: string, message: string): Promise<Signature>;
  disconnect(): Promise<void>;
}

export function joyWallet(): WalletAdapter {
  let connection: JoyId.CkbSigner | undefined;
  let clientOwner: ReturnType<typeof ccc.ClientPublicTestnet.open> | undefined;
  function signer() {
    if (
      import.meta.env.VITE_CKB_NETWORK &&
      import.meta.env.VITE_CKB_NETWORK !== "testnet"
    )
      throw new Error("Testnet required");
    if (!connection) {
      clientOwner = ccc.ClientPublicTestnet.open({
        urls: [
          import.meta.env.VITE_CKB_RPC_URL || "https://testnet.ckbapp.dev/",
        ],
        timeout: 7000,
      });
      connection = new JoyId.CkbSigner(
        clientOwner.value,
        "FiberCircle",
        location.origin + import.meta.env.BASE_URL + "brand.png",
      );
    }
    return connection;
  }
  return {
    async prepare(circle, action) {
      const current = signer();
      const { id, tx } = await prepareCircle(current, circle, action, {
        txHash: import.meta.env.VITE_CIRCLE_TX_HASH,
        index: Number(import.meta.env.VITE_CIRCLE_OUTPUT_INDEX),
        codeHash: import.meta.env.VITE_CKB_CIRCLE_CODE_HASH,
      });
      const client = current.client;
      const lock = (await current.getRecommendedAddressObj()).script;
      const inputs = await Promise.all(tx.inputs.map((i) => i.getCell(client)));
      const debit =
        inputs.reduce(
          (n, i) =>
            i.cellOutput.lock.eq(lock) ? n + i.cellOutput.capacity : n,
          0n,
        ) -
        tx.outputs.reduce((n, o) => (o.lock.eq(lock) ? n + o.capacity : n), 0n);
      return {
        id,
        debit: debit.toString(),
        fee: (await tx.getFee(client)).toString(),
        async submit(sent) {
          const hash = await current.sendTransaction(tx);
          sent(hash);
          const result = await client.waitTransaction(hash, 1, 180000);
          if (result?.status !== "committed") throw new Error("Not committed");
        },
      };
    },
    async connect() {
      const current = signer();
      if (!(await current.isConnected())) await current.connect();
      return current.getRecommendedAddress();
    },
    async sign(address, message) {
      const current = signer();
      const expected = await ccc.Address.fromString(address, current.client);
      if (
        !(await current.isConnected()) ||
        (await current.getRecommendedAddressObj()).script.hash() !==
          expected.script.hash()
      ) {
        throw new Error("Wallet session changed");
      }
      return current.signMessage(message);
    },
    async disconnect() {
      if (connection) await connection.disconnect();
      await clientOwner?.dispose();
      clientOwner = undefined;
      connection = undefined;
    },
  };
}
