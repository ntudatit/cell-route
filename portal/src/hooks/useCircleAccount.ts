import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { useFeatureSigner, useFeatureCcc } from "../dev-console/hooks";
import { circleAccount } from "../features/circleWallet";
import type { PortalAccount } from "../../fibercircle/apps/web/src/adapter";

// The coordinator token belongs to one live connector session. Never reuse
// the standalone app's sessionStorage or the Rust API bearer token.
export const CircleSession = createContext<PortalAccount["session"] | null>(
  null,
);

export function useCircleSessionSlot() {
  const signer = ccc.useSigner();
  const { client } = ccc.useCcc();
  return useMemo<PortalAccount["session"]>(
    () => ({ current: null }),
    [signer, client],
  );
}

export function useCircleAccount() {
  const signer = useFeatureSigner();
  const { open } = useFeatureCcc();
  const session = useContext(CircleSession)!;
  const [identity, setIdentity] = useState<{
    signer: ccc.Signer;
    address: string;
    lockHash: string;
  }>();
  const current = identity?.signer === signer ? identity : undefined;

  useLayoutEffect(() => {
    if (!signer) {
      setIdentity(undefined);
      return;
    }
    let generation = 0;
    const refresh = async () => {
      const id = ++generation;
      try {
        const account = await signer.getRecommendedAddressObj();
        if (id !== generation) return;
        const address = account.toString();
        const lockHash = account.script.hash();
        if (
          session.current?.wallet.lockHash !== lockHash ||
          session.current?.wallet.address !== address
        )
          session.current = null;
        setIdentity((previous) =>
          previous?.signer === signer &&
          previous.address === address &&
          previous.lockHash === lockHash
            ? previous
            : { signer, address, lockHash },
        );
      } catch {
        if (id === generation) {
          session.current = null;
          setIdentity({ signer, address: "", lockHash: "" });
        }
      }
    };
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      generation++;
      window.removeEventListener("focus", refresh);
    };
  }, [signer, session]);

  const binding = useMemo(() => {
    const lifetime = { active: false };
    const account = circleAccount(
      signer,
      current?.address ?? "",
      current?.lockHash ?? "",
      open,
      session,
      () => lifetime.active,
    );
    return { account, lifetime };
  }, [signer, current, open, session]);

  useLayoutEffect(() => {
    binding.lifetime.active = true;
    return () => {
      binding.lifetime.active = false;
    };
  }, [binding]);
  return signer && !current ? null : binding.account;
}
