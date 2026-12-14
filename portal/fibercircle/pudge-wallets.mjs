// Operator workstation only. No key export, transaction signing or remote login.
import { ccc } from "@ckb-ccc/core";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

if (process.platform !== "win32" || process.env.CI)
  throw Error("Local Windows user required");
const root = join(process.env.LOCALAPPDATA, "CellRoute", "Pudge");
const file = join(root, "wallets.dpapi");
const origin = "http://127.0.0.1:5192";
const roles = [
  "deployer",
  "organiser",
  "member2",
  "member3",
  "member4",
  "member5",
];
function dpapi(input, encrypt) {
  const method = encrypt ? "Protect" : "Unprotect";
  const result = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security;
    $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd());
    $data=[Security.Cryptography.ProtectedData]::${method}($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);
    [Console]::Out.Write([Convert]::ToBase64String($data))`,
    ],
    { input: input.toString("base64"), encoding: "utf8", windowsHide: true },
  );
  if (result.status !== 0 || !result.stdout) throw Error("DPAPI failed");
  return Buffer.from(result.stdout, "base64");
}
async function auth(path, body, expected = 201) {
  const res = await fetch("http://127.0.0.1:8082/v1/auth/" + path, {
    method: "POST",
    redirect: "error",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  if (res.status !== expected)
    throw Error(path + " HTTP " + res.status + " expected " + expected);
  return res.json();
}
mkdirSync(root, { recursive: true });
if (!existsSync(file)) {
  const bytes = randomBytes(32 * roles.length);
  writeFileSync(file, dpapi(bytes, true), { flag: "wx" });
  bytes.fill(0);
}
const keys = dpapi(readFileSync(file), false);
if (keys.length !== 32 * roles.length) throw Error("Invalid key count");
const owner = ccc.ClientPublicTestnet.open({
  urls: ["https://testnet.ckbapp.dev/"],
  timeout: 15000,
});
const client = owner.value;
let stage = "addresses";
try {
  const signers = roles.map(
    (_, i) =>
      new ccc.SignerCkbPrivateKey(client, keys.subarray(i * 32, i * 32 + 32)),
  );
  const addresses = await Promise.all(
    signers.map((s) => s.getRecommendedAddressObj()),
  );
  const wallets = addresses.map((a, i) => ({
    role: roles[i],
    address: a.toString(),
    lockArgs: a.script.args,
  }));
  if (
    new Set(wallets.map((w) => w.address)).size !== roles.length ||
    wallets.some((w) => !w.address.startsWith("ckt1"))
  )
    throw Error("Invalid wallets");
  writeFileSync(join(root, "wallets.json"), JSON.stringify(wallets, null, 2));
  console.log(wallets[0]);
  for (const [i, { role, address }] of wallets.entries()) {
    stage = role + " challenge";
    const { challengeId, message, expiresAt } = await auth("challenge", {
      address,
    });
    if (
      !/^[a-f0-9]{64}$/.test(challengeId) ||
      !Number.isSafeInteger(expiresAt) ||
      message !==
        `FiberCircle sign-in\nOrigin: ${origin}\nWallet: ${address}\nNonce: ${challengeId}\nExpires: ${expiresAt}`
    )
      throw Error("Challenge mismatch");
    stage = role + " signature";
    if (i === 0)
      await auth(
        "session",
        { challengeId, signature: await signers[1].signMessage(message) },
        401,
      );
    const proof = {
      challengeId,
      signature: await signers[i].signMessage(message),
    };
    const session = await auth("session", proof);
    if (!session.token || session.wallet.address !== address)
      throw Error("Session mismatch");
    await auth("session", proof, 401);
    console.log(role, "signed login OK, replay rejected");
  }
  stage = "Pudge genesis";
  const genesis = await client.getBlockByNumber(0);
  if (
    genesis?.header.hash !==
    "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606"
  )
    throw Error("Wrong network");
  stage = "balance";
  for (const [i, a] of addresses.entries())
    console.log(
      roles[i],
      String(await client.getBalance([a.script])),
      "shannons",
    );
} catch (error) {
  console.error(
    stage,
    /^(challenge|session) HTTP \d+ expected \d+$/.test(error.message)
      ? error.message
      : error.name,
  );
  process.exitCode = 1;
} finally {
  keys.fill(0);
  await owner.dispose();
}
