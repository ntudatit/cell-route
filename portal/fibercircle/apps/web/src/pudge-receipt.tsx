import proof from "../../../deployments/round-1.json";
import deployment from "../../../deployments/testnet.json";

export function PudgeReceipt({ vi }: { vi: boolean }) {
  const labels = vi
    ? [
        "Triển khai contract",
        "Tạo dây",
        "Cọc 1",
        "Cọc 2",
        "Cọc 3",
        "Cọc 4",
        "Cọc 5",
        "Kích hoạt",
        "Cam kết bốc thăm",
        "Mở kỳ",
        "Chốt kỳ",
      ]
    : [
        "Deploy contract",
        "Create circle",
        "Deposit 1",
        "Deposit 2",
        "Deposit 3",
        "Deposit 4",
        "Deposit 5",
        "Activate",
        "Draw commitment",
        "Open round",
        "Close round",
      ];
  const hashes = [deployment.txHash, ...proof.txs.map((t) => t.hash)];
  return (
    <details className="technical" style={{ margin: "0 0 16px" }}>
      <summary>
        {vi
          ? "Biên nhận Pudge Testnet · 5 thành viên · 4 CKB"
          : "Pudge Testnet receipt · 5 members · 4 CKB"}
      </summary>
      <div style={{ padding: "0 16px 16px", fontSize: 14, lineHeight: 1.6 }}>
        <p>
          {vi
            ? "Kỳ 1 đã chốt ngày 14/12/2026. Đây là dữ liệu của lần chạy thật bằng ví thử nghiệm và node Fiber cục bộ, tách biệt với ví dụ mô phỏng bên dưới."
            : "Round 1 closed on 14 Dec 2026 using test wallets and local Fiber nodes. This record is separate from the interactive simulation below."}
        </p>
        <div
          style={{
            display: "flex",
            gap: "6px 16px",
            flexWrap: "wrap",
            margin: "12px 0",
          }}
        >
          {hashes.map((h, i) => (
            <a
              style={{ color: "var(--primary)" }}
              key={h}
              target="_blank"
              rel="noopener noreferrer"
              href={"https://pudge.explorer.nervos.org/transaction/" + h}
            >
              {labels[i]} ↗
            </a>
          ))}
        </div>
        <p>
          {vi
            ? "Mỗi người góp 1 CKB. Node người nhận ghi nhận thêm 4 CKB. L1 lưu mã băm hóa đơn, trạng thái thanh toán được kiểm tra trên Fiber."
            : "Four contributions of 1 CKB increased the recipient’s balance by 4 CKB. L1 records invoice hashes. Settlement was verified on Fiber."}
        </p>
        {proof.payments.map((p) => (
          <code
            style={{
              display: "block",
              overflowWrap: "anywhere",
              marginTop: 6,
              fontSize: 12,
            }}
            key={p.hash}
          >
            {p.hash}
          </code>
        ))}
      </div>
    </details>
  );
}
