import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { useFeatureSigner, useFeatureCcc } from "../dev-console/hooks";
import { circleAccount } from "../features/circleWallet";
import type { PortalAccount } from "../../fibercircle/apps/web/src/adapter";

// Keep the portal proof separate from standalone sessions and the Rust API.
const key =
  "cellroute:circle:testnet:" +
  (import.meta.env.VITE_COORDINATOR_URL || "/fibercircle-api");
type Slot = PortalAccount["session"];

function sessionSlot(): Slot {
  let current: Slot["current"] = null;
  try {
    current = JSON.parse(sessionStorage.getItem(key) || "null");
  } catch {
    // A storage-restricted tab can still use the in-memory session.
  }
  return {
    get current() {
      return current;
    },
    set current(value) {
      current = value;
      try {
        if (value) sessionStorage.setItem(key, JSON.stringify(value));
        else sessionStorage.removeItem(key);
      } catch {
        // Storage may be disabled.
      }
    },
  };
}
export const CircleSession = createContext<PortalAccount["session"] | null>(
  null,
);

export function useCircleSessionSlot() {
  const signer = ccc.useSigner();
  const { client } = ccc.useCcc();
  const network = client.url;
  const slot = useMemo(sessionSlot, [signer, network]);
  const previous = useRef({ signer, network });
  useLayoutEffect(() => {
    const last = previous.current;
    if ((last.signer && last.signer !== signer) || last.network !== network)
      slot.current = null;
    previous.current = { signer, network };
  }, [signer, network, slot]);
  return slot;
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
          !session.current ||
          session.current.expiresAt <= Date.now() / 1000 ||
          session.current?.wallet?.lockHash !== lockHash ||
          session.current?.wallet?.address !== address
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
