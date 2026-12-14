import { useState } from "react";
import {
  circlePath,
  type Circle,
  type Session,
  type CoordinatorApi,
} from "./api";
import type { WalletAdapter, Draft } from "./adapter";
import { nextAction } from "./circle-tx";
import { CKB, totalText } from "./model";

export default function CircleActions({
  circle,
  session,
  api,
  wallet,
  vi,
  refresh,
  busy,
}: {
  circle: Circle;
  session: Session;
  api: CoordinatorApi;
  wallet: WalletAdapter;
  vi: boolean;
  refresh: () => Promise<unknown>;
  busy: boolean;
}) {
  const action = nextAction(circle, session.wallet.lockHash);
  const key = "pudge:" + circle.id + ":" + session.wallet.lockHash;
  const [receipt, setReceipt] = useState(() => localStorage.getItem(key));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const fingerprint = JSON.stringify([
    action,
    circle.chainId,
    circle.chain.state,
    circle.round?.phase,
    circle.round?.commit,
    circle.applicants.map((m) => [m.index, m.fiberKey, m.position]),
  ]);
  const [draft, setDraft] = useState<{
    fingerprint: string;
    value: Draft;
  } | null>(null);
  const review = draft?.fingerprint === fingerprint ? draft.value : null;
  const copy = (en: string, vn: string) => (vi ? vn : en);
  const config = import.meta.env;
  const ready =
    config.VITE_CIRCLE_TX_HASH &&
    config.VITE_CKB_CIRCLE_CODE_HASH &&
    config.VITE_CIRCLE_OUTPUT_INDEX;
  const labels = {
    create: copy("Create circle and lock bond", "Tạo dây và khóa bảo lãnh"),
    join: copy("Lock member deposit", "Khóa tiền ký quỹ"),
    start: copy("Activate circle", "Kích hoạt dây hụi"),
    commit: copy("Publish draw commitment", "Ghi cam kết bốc thăm"),
    open: copy(
      "Open round and lock collateral",
      "Mở kỳ và khóa ký quỹ bổ sung",
    ),
    close: copy("Close settled round", "Chốt kỳ đã thanh toán"),
  };
  async function run() {
    if (!action || !wallet.prepare || pending) return;
    setPending(true);
    setError("");
    let sent = false;
    try {
      const path = circlePath(circle.id);
      const fresh = await api.call<Circle>(path, session);
      if (nextAction(fresh, session.wallet.lockHash) !== action)
        throw new Error("Stale");
      if (!review) {
        const value = await wallet.prepare(fresh, action);
        setDraft({ fingerprint, value });
        return;
      }
      setDraft(null);
      await review.submit((hash) => {
        sent = true;
        const record = hash + " · " + review.id;
        setReceipt(record);
        localStorage.setItem(key, record);
      });
      if (action === "create")
        await api.call(circlePath(circle.id, "/chain"), session, {
          chainId: review.id,
        });
    } catch {
      setError(
        sent
          ? copy(
              "Check the transaction before retrying. If creation committed, link the displayed ID in Technical details.",
              "Kiểm tra giao dịch trước khi thử lại. Nếu đã tạo dây, liên kết ID bên dưới trong Chi tiết kỹ thuật.",
            )
          : copy(
              "Check wallet, CKB balance, deployment and live state, then refresh.",
              "Kiểm tra ví, số dư CKB, cấu hình contract và trạng thái chuỗi rồi tải lại.",
            ),
      );
    } finally {
      setPending(false);
      await refresh();
    }
  }
  if (!action && !receipt && !error && !pending) return null;
  return (
    <section
      className="card"
      style={{
        padding: "1rem",
        marginBottom: "1rem",
        overflowWrap: "anywhere",
      }}
    >
      <strong>
        CKB Pudge · {action ? labels[action] : copy("Transaction", "Giao dịch")}
      </strong>
      {action && !ready && (
        <p>
          {copy(
            "Missing Testnet deployment settings.",
            "Thiếu cấu hình contract Testnet.",
          )}
        </p>
      )}
      {action && ready && (
        <>
          {review && (
            <p>
              {copy("Wallet debit including fee", "Tổng trừ từ ví gồm phí")}{" "}
              {totalText(review.debit, CKB, vi ? "vi" : "en")} ·{" "}
              {copy("Fee", "Phí")}{" "}
              {totalText(review.fee, CKB, vi ? "vi" : "en")}
              <br />
              ID {review.id}
            </p>
          )}
          <button
            className="button primary"
            disabled={busy || pending}
            onClick={() => void run()}
          >
            {pending
              ? copy("Waiting…", "Đang chờ…")
              : review
                ? copy("Sign and submit", "Ký và gửi")
                : copy("Review transaction", "Xem giao dịch")}
          </button>
          {review && (
            <button
              className="button secondary"
              disabled={pending}
              onClick={() => setDraft(null)}
            >
              {copy("Cancel", "Hủy")}
            </button>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {receipt && (
        <p>
          Tx · ID
          <br />
          <code>{receipt}</code>
        </p>
      )}
    </section>
  );
}
