import { expect, it } from "vitest";
import { CKB, RUSD } from "../src/model";
import { selectRouter, fundingAllowed, minimumCKB } from "../src/router";
import routers from "../src/routers.json";

it("pins both public Testnet WSS identities and rejects mismatches", () => {
  expect(selectRouter()?.name).toBe("bracer");
  for (const r of routers) {
    expect(selectRouter(r.address, "0x" + r.pubkey)).toMatchObject({
      ...r,
      publicRouter: true,
    });
    expect(selectRouter(r.address, "02" + "0".repeat(64))).toBeNull();
    expect(r.address).toContain("/tcp/443/wss/p2p/");
  }
  const local = "/ip4/127.0.0.1/tcp/18229/ws/p2p/QmTest";
  expect(selectRouter(local)).toBeNull();
  expect(selectRouter(local, "03" + "1".repeat(64))?.publicRouter).toBe(false);
});
it("rejects 499 CKB and unsupported RUSD before calling the public router", () => {
  expect(fundingAllowed(CKB, 49900000000n, true)).toBe(false);
  expect(fundingAllowed(CKB, 50000000000n, true)).toBe(true);
  expect(fundingAllowed(RUSD, minimumCKB, true)).toBe(false);
  expect(fundingAllowed(RUSD, 1n, false)).toBe(true);
});
