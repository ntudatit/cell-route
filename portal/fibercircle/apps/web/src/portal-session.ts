import type { PortalAccount } from "./adapter";
import type { Session } from "./api";

export function matchesAccount(
  account: PortalAccount,
  session: Session | null,
) {
  return (
    !!session &&
    account.supported &&
    typeof session.token === "string" &&
    !!session.token &&
    Number.isSafeInteger(session.expiresAt) &&
    session.expiresAt > Date.now() / 1000 &&
    session.wallet?.address === account.address &&
    session.wallet.lockHash === account.lockHash
  );
}

export async function acceptSession(account: PortalAccount, session: Session) {
  await account.assertCurrent();
  if (!matchesAccount(account, session))
    throw new Error("Wallet session changed");
  account.session.current = session;
}

export function validateChallenge(
  data: { challengeId: string; message: string; expiresAt: number },
  address: string,
) {
  const lines =
    typeof data?.message === "string" ? data.message.split("\n") : [];
  if (
    lines.length !== 5 ||
    lines[0] !== "FiberCircle sign-in" ||
    !/^Origin: https?:\/\/[^\s/]+$/.test(lines[1] ?? "") ||
    !/^[0-9a-f]{64}$/.test(data.challengeId) ||
    lines[2] !== "Wallet: " + address ||
    lines[3] !== "Nonce: " + data.challengeId ||
    lines[4] !== "Expires: " + data.expiresAt ||
    !Number.isSafeInteger(data.expiresAt) ||
    data.expiresAt <= Date.now() / 1000
  ) {
    throw new Error("Invalid FiberCircle challenge");
  }
}
