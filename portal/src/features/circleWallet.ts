import { ccc } from "@ckb-ccc/connector-react";
import type { PortalAccount } from "../../fibercircle/apps/web/src/adapter";
import { clientNetwork } from "../utils/network";

export function circleAccount(
  signer: ccc.Signer | undefined,
  address: string,
  lockHash: string,
  open: () => void,
  session: PortalAccount["session"],
  active: () => boolean,
): PortalAccount {
  const supported =
    !!signer &&
    !!address &&
    clientNetwork(signer.client) === "testnet" &&
    [ccc.SignerSignType.JoyId, ccc.SignerSignType.CkbSecp256k1].includes(
      signer.signType,
    );

  async function checkedSigner() {
    if (
      !active() ||
      !signer ||
      !supported ||
      clientNetwork(signer.client) !== "testnet"
    )
      throw new Error("Select a supported CKB Testnet wallet.");
    if (!(await signer.isConnected()))
      throw new Error("Portal wallet disconnected.");
    const current = await signer.getRecommendedAddressObj();
    if (
      !active() ||
      current.toString() !== address ||
      current.script.hash() !== lockHash
    )
      throw new Error("Portal wallet changed.");
    return signer;
  }

  return {
    address,
    lockHash,
    supported,
    open,
    session,
    async assertCurrent() {
      await checkedSigner();
    },
    wallet: {
      async connect() {
        await checkedSigner();
        return address;
      },
      async sign(expected, message) {
        if (expected !== address) throw new Error("Portal wallet changed.");
        const current = await checkedSigner();
        const proof = await current.signMessage(message);
        await checkedSigner();
        if (proof.signType !== current.signType)
          throw new Error("Unexpected signature type.");
        return proof;
      },
      // Signing out of FiberCircle must leave the portal wallet connected.
      async disconnect() {
        session.current = null;
      },
      async prepare(circle, action) {
        const { prepareCircle } = await import("@cellroute/circle-tx");
        const current = await checkedSigner();
        const { id, tx } = await prepareCircle(current, circle, action, {
          txHash: import.meta.env.VITE_CIRCLE_TX_HASH,
          index: Number(import.meta.env.VITE_CIRCLE_OUTPUT_INDEX),
          codeHash: import.meta.env.VITE_CKB_CIRCLE_CODE_HASH,
        });
        const client = current.client;
        const inputs = await Promise.all(
          tx.inputs.map((input) => input.getCell(client)),
        );
        const owned = (output: ccc.CellOutput) =>
          output.lock.hash() === lockHash ? output.capacity : 0n;
        const debit =
          inputs.reduce((total, cell) => total + owned(cell.cellOutput), 0n) -
          tx.outputs.reduce((total, output) => total + owned(output), 0n);
        const fee = await tx.getFee(client);
        await checkedSigner();
        return {
          id,
          debit: debit.toString(),
          fee: fee.toString(),
          async submit(sent) {
            const wallet = await checkedSigner();
            const hash = await wallet.sendTransaction(tx.clone());
            sent(hash);
            const result = await client.waitTransaction(hash, 1, 180000);
            if (result?.status !== "committed")
              throw new Error("Not committed");
            await checkedSigner();
          },
        };
      },
    },
  };
}
