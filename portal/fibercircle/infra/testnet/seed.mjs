// Run on the operator workstation after the public directory is live.
// Only Testnet login messages are signed. No CKB or Fiber transfers.
import assert from "node:assert/strict";
import { randomBytes, createHmac } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { ccc } from "@ckb-ccc/shell";

const base = process.env.VITE_COORDINATOR_URL;
const origin = process.env.PORTAL_ORIGIN || "https://cellroute.vercel.app";
const [mode, circleId, applicant] = process.argv.slice(2);
const manage = ["--pending", "--approve", "--reject"].includes(mode);
if (manage) {
  assert(/^[0-9a-f-]{36}$/.test(circleId), "Specify the public circle id");
  if (mode !== "--pending")
    assert(
      /^0x[0-9a-f]{64}$/.test(applicant),
      "Specify one pending member lock hash",
    );
}
const plan = [
  ["Saigon Coffee", 5, 100, 7],
  ["Hanoi Savings", 8, 200, 14],
  ["CKB Builders", 10, 500, 30],
];
if (mode !== "--publish" && !manage) {
  console.table(
    plan.map(([name, seats, ckb, days]) => ({ name, seats, ckb, days })),
  );
  console.log(
    "Dry run. Use --publish only with the deployed Testnet coordinator.",
  );
} else {
  assert(base && new URL(base).origin === base && base.startsWith("https://"));
  assert(new URL(origin).origin === origin && origin.startsWith("https://"));
  const api = async (path, body, session) => {
    const res = await fetch(base + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      headers: {
        Origin: origin,
        ...(body && { "Content-Type": "application/json" }),
        ...(session && { Authorization: "Bearer " + session }),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert(
      res.ok && res.headers.get("content-type")?.includes("application/json"),
      "Coordinator HTTP " + res.status,
    );
    assert.equal(res.headers.get("access-control-allow-origin"), origin);
    return res.json();
  };
  const health = await api("/health");
  assert(health.ok && health.network === "testnet");
  const known = [];
  let before = null;
  do {
    const page = await api(
      "/v1/public-circles" + (before ? "?before=" + before : ""),
    );
    known.push(...page.items);
    assert(
      page.next === null ||
        (Number.isSafeInteger(page.next) && (!before || page.next < before)),
    );
    before = page.next;
  } while (before);
  const dir = new URL("../../data/hosting/", import.meta.url);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyFile = new URL("organisers.testnet.key", dir);
  if (!manage)
    try {
      writeFileSync(keyFile, randomBytes(32), { mode: 0o600, flag: "wx" });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  const secret = readFileSync(keyFile);
  assert.equal(secret.length, 32);
  const client = ccc.ClientPublicTestnet.open({
    urls: ["https://testnet.ckbapp.dev/"],
  });
  let managed = false;
  try {
    for (const [name, n, amount, days] of plan) {
      const key = createHmac("sha256", secret)
        .update("Pudge:" + base + ":" + name)
        .digest();
      const signer = new ccc.SignerCkbPrivateKey(client.value, key);
      const wallet = await signer.getRecommendedAddressObj();
      const address = wallet.toString();
      assert(address.startsWith("ckt1"));
      let circle = known.find(
        (c) => c.name === name && c.organiser.address === address,
      );
      if (manage && circle?.id !== circleId) continue;
      if (!circle || manage) {
        const { challengeId, message, expiresAt } = await api(
          "/v1/auth/challenge",
          { address },
        );
        assert(
          /^[0-9a-f]{64}$/.test(challengeId) &&
            Number.isSafeInteger(expiresAt) &&
            expiresAt > Date.now() / 1000 &&
            expiresAt <= Date.now() / 1000 + 360,
        );
        assert.equal(
          message,
          [
            "FiberCircle sign-in",
            "Origin: " + origin,
            "Wallet: " + address,
            "Nonce: " + challengeId,
            "Expires: " + expiresAt,
          ].join("\n"),
        );
        const session = await api("/v1/auth/session", {
          challengeId,
          signature: await signer.signMessage(message),
        });
        assert(
          session.wallet.address === address &&
            session.wallet.lockHash === wallet.script.hash() &&
            /^[0-9a-f]{64}$/.test(session.token),
        );
        if (manage) {
          const route = "/v1/circles/" + circleId;
          const current = await api(route, undefined, session.token);
          assert(
            current.organiser.address === address &&
              current.status === "forming",
          );
          const pending = current.applicants.filter(
            (p) => p.decision === "pending",
          );
          if (mode === "--pending")
            console.table(
              pending.map(({ address, lockHash }) => ({ address, lockHash })),
            );
          else {
            assert(
              pending.some((p) => p.lockHash === applicant),
              "No matching pending member",
            );
            const decision = mode === "--approve" ? "approved" : "rejected";
            await api(
              route + "/members/decision",
              { lockHash: applicant, decision, vouched: false },
              session.token,
            );
            console.log(circleId, decision, applicant);
          }
          managed = true;
          break;
        }
        const units = (ckb) => String(BigInt(ckb) * 100000000n);
        circle = await api(
          "/v1/circles",
          {
            name,
            listed: true,
            period: days * 86400,
            requestWindow: 600,
            bond: units(amount * n),
            liquidityProvider: session.wallet.lockHash,
            params: {
              n,
              contribution: units(amount),
              baseDeposit: units(amount * 2),
              commission: "0",
              window: 7200,
              challengeWindow: 3600,
              feeRateBp: 0,
              lpShareBp: 2000,
              depositShareBp: 5000,
            },
          },
          session.token,
        );
      }
      assert(/^[a-f0-9-]{36}$/.test(circle.id));
      const listing = await api("/v1/public-circles/" + circle.id);
      assert(listing.organiser.address === address && listing.name === name);
      console.log(name, origin + "/fibercircle/discover/" + circle.id);
    }
    if (manage)
      assert(
        managed,
        "No public demo managed by this key matches the supplied id",
      );
  } finally {
    secret.fill(0);
    await client.dispose();
  }
}
