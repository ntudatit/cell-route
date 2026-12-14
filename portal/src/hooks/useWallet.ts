import { useFeatureSigner } from '../dev-console/hooks';
import { useCallback, useEffect, useRef, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";

export type WalletSnapshot = {
 address: string;
 balanceCkb: string;
 loading: boolean;
 error: string;
};

export function useWallet() {
 const signer = useFeatureSigner();
 const [snapshot, setSnapshot] = useState<WalletSnapshot>({
  address: "",
  balanceCkb: "0",
  loading: false,
  error: "",
 });

 const request = useRef(0);
 const refresh = useCallback(async () => {
  const id = ++request.current;
  if (!signer) {
   setSnapshot({ address: "", balanceCkb: "0", loading: false, error: "" });
   return;
  }

  setSnapshot((current) => ({ ...current, loading: true, error: "" }));
  try {
   const [address, balance] = await Promise.all([
    signer.getRecommendedAddress(),
    signer.getBalance(),
   ]);
   if (id !== request.current) return;
   setSnapshot({
    address,
    balanceCkb: ccc.fixedPointToString(balance),
    loading: false,
    error: "",
   });
  } catch (error) {
   if (id !== request.current) return;
   setSnapshot((current) => ({
    ...current,
    loading: false,
    error: error instanceof Error ? error.message : String(error),
   }));
  }
 }, [signer]);

 useEffect(() => {
  setSnapshot({ address: "", balanceCkb: "0", loading: !!signer, error: "" });
  void refresh();
  return () => { request.current++; };
 }, [refresh, signer]);

 return { signer, ...snapshot, refresh };
}
