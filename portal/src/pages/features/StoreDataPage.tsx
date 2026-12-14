import { currentScope } from '../../dev-console/features';
import { beginOperation } from '../../dev-console/store';
import { useFeatureSigner } from '../../dev-console/hooks';
import { FormEvent, useEffect, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { Copy } from "lucide-react";
import { AppLayout, PageHero } from "../../components/layout/AppLayout";
import { parseFeeRate, clientNetwork } from "../../utils/network";
import { sendReviewedTransaction, type ReviewedTransaction } from "../../utils/reviewedTransaction";
import { recordSubmittedTransaction } from "../../utils/submission";

function utf8ToHex(value: string): `0x${string}` {
 const bytes = new TextEncoder().encode(value);
 return `0x${Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("")}`;
}

function hexToUtf8(value: string) {
 const clean = value.startsWith("0x") ? value.slice(2) : value;
 const bytes = new Uint8Array(
  (clean.match(/.{1,2}/g) ?? []).map(pair => Number.parseInt(pair, 16)),
 );
 return new TextDecoder().decode(bytes);
}

export function StoreDataPage() {
 const featureConsoleScope = currentScope();

 const signer = useFeatureSigner();
 const [message, setMessage] = useState("");
 const [feeRate, setFeeRate] = useState("1000");
 const [encoded, setEncoded] = useState("");
 const [txHash, setTxHash] = useState("");
 const [decoded, setDecoded] = useState("");
 const [status, setStatus] = useState("");

 const [review, setReview] = useState<ReviewedTransaction & { fee: string }>();
 const [busy, setBusy] = useState(false);
 useEffect(() => {
  setReview(undefined);
  setStatus("");
 }, [message, feeRate, signer]);

 async function store(event: FormEvent) {
 const featureOperation = beginOperation(featureConsoleScope, 'action', 'store');
 try {

  event.preventDefault();
  if (busy || !message.trim()) return;
  if (!signer) {
   setStatus("Connect a wallet first.");
   return;
  }

  try {
   setBusy(true);
   if (!review) {
    const rate = parseFeeRate(feeRate);
    setStatus("Preparing transaction…");
    const owner = await signer.getRecommendedAddressObj();
    const tx = ccc.Transaction.from({
     outputs: [{ lock: owner.script }],
     outputsData: [utf8ToHex(message)],
    });
    await tx.completeInputsByCapacity(signer);
    await tx.completeFeeBy(signer, rate);
    const fee = ccc.fixedPointToString(await tx.getFee(signer.client));
    setReview({ tx, sender: owner.toString(), signer, fee });
    setStatus("Review the public data and capacity before signing.");
    return;
   }
   setReview(undefined);
   setStatus("Waiting for wallet approval…");
   const hash = await sendReviewedTransaction(review, signer);
   setEncoded(utf8ToHex(message));
   setDecoded("");
   setTxHash(hash);
   setStatus(await recordSubmittedTransaction(signer.client, {
    txHash: hash,
    walletAddress: review.sender,
    amountCkb: ccc.fixedPointToString(review.tx.outputs[0].capacity),
    direction: "SEND",
   }));
  } catch (error) { featureOperation.fail(error);
   setStatus(error instanceof Error ? error.message : String(error));
  } finally { setBusy(false); }

 } catch (featureError) { featureOperation.fail(featureError); throw featureError; } finally { featureOperation.complete(); }
}

 async function readOutput() {
 const featureOperation = beginOperation(featureConsoleScope, 'action', 'readOutput');
 try {

  if (!signer || !txHash) return;

  try {
   setBusy(true);
   setDecoded("");
   setStatus("Reading output #0...");
   const cell = await signer.client.getCellLive(
    { txHash, index: "0x0" },
    true,
   );

   if (!cell) {
    setStatus("Output is unavailable. Check transaction status and whether the Cell has been spent.");
    return;
   }

   setDecoded(hexToUtf8(cell.outputData));
   setStatus("Live Cell data decoded successfully.");
  } catch (error) { featureOperation.fail(error);
   setStatus(error instanceof Error ? error.message : String(error));
  } finally { setBusy(false); }

 } catch (featureError) { featureOperation.fail(featureError); throw featureError; } finally { featureOperation.complete(); }
}

 return (
  <AppLayout>
   <PageHero
    eyebrow="CKB Cell Data"
    title="Store Data on Cell"
    description="Encode UTF-8 text into outputsData, store it in a CKB Cell, then read and decode the live output."
   />

   <div className="store-data-grid">
    <section className="panel">
     <form className="product-form" onSubmit={store}>
      <label>
       Data (UTF-8)
       <textarea disabled={busy} rows={6} value={message} onChange={e => setMessage(e.target.value)}/>
      </label>

      <label>
       Fee Rate (Shannons/KB)
       <input disabled={busy} value={feeRate} onChange={e => setFeeRate(e.target.value)} type="number"/>
      </label>

      <p>Text is public and may remain in chain history permanently. Never enter secrets.</p>
      {review && <div className="mono-break">
       <strong>CKB {clientNetwork(review.signer.client)} · {new TextEncoder().encode(message).length} bytes</strong>
       <p>Owner · {review.sender}</p>
       <p>Cell capacity · {ccc.fixedPointToString(review.tx.outputs[0].capacity)} CKB</p>
       <p>Transaction fee · {review.fee} CKB</p>
      </div>}
      <button className="primary action-wide" disabled={busy || !message.trim()}>
       {review ? "Sign and publish" : "Review transaction"}
      </button>
     </form>

     {status && <p className="status-line">{status}</p>}
    </section>

    <section className="panel result-panel">
     <span className="page-eyebrow">Last submitted transaction</span>

     <div className="result-field">
      <span>Transaction Hash</span>
      <div>
       <code>{txHash || "—"}</code>
       {txHash && (
        <button className="copy-mini" onClick={() => navigator.clipboard.writeText(txHash)}>
         <Copy size={14}/>
        </button>
       )}
      </div>
     </div>

     <div className="result-field">
      <span>Output Index</span>
      <strong>0</strong>
     </div>

     <div className="result-field">
      <span>Cell Data (Hex)</span>
      <code>{encoded || "—"}</code>
     </div>

     <button className="btn secondary action-wide" disabled={!txHash || busy} onClick={() => void readOutput()}>
      Read Live Cell
     </button>

     <div className="result-field">
      <span>Cell Data (UTF-8)</span>
      <strong>{decoded || "—"}</strong>
     </div>
    </section>
   </div>
  </AppLayout>
 );
}
