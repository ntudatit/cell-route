# Fiber hub node (manual deployment)

The hub is a team-run Fiber node (`fnn`) on testnet. Members open channels to it and it routes payments
between them. The hackathon provides no shared public node, so the team runs this one.

Phase 01 uses `fnn` v0.10.1. See the [local spike runbook](../../spikes/fiber/README.md) for
the scripted loopback topology and CKB Testnet checks.
Start from its [tagged Testnet configuration](https://github.com/nervosnetwork/fiber/blob/v0.10.1/config/testnet/config.yml)
and use the [native node guide](https://www.fiber.world/docs/quick-start/run-a-node/rust) for installation.

## Steps

1. **Server and binary.** Use Linux with a persistent disk. Download the matching v0.10.1 release,
   verify the archive, install `fnn` and `fnn-cli` under `/usr/local/bin`, and check `fnn --version`.
   Create a dedicated `fnn` system user and group. Put the tagged Testnet config and private
   service-owned state under `/var/lib/fnn`. [Fiber v0.10.1 release](https://github.com/nervosnetwork/fiber/releases/tag/v0.10.1)
2. **Configuration.** Keep the Pudge RPC URL and Testnet chain settings from the release. Keep
   Fiber RPC on `127.0.0.1:8227`. Add a browser WebSocket listener under `fiber.listening_addrs`,
   for example `/ip4/127.0.0.1/tcp/8229/ws`. Serve it through a TLS reverse proxy and use an
   announced public WSS address that resolves from the web app. Open only the intended
   public P2P/TLS ports. For RUSD, apply the exact UDT whitelist and cell dependency and confirm
   peer policy before funding. [Fiber browser setup](https://www.fiber.world/docs/build/sdk/wasm-node) · [RUSD config](../../docs/FINDINGS.md#testnet-rusd)
3. **Node key.** Follow the native guide to generate a disposable Testnet funding key, then
   place it at `/var/lib/fnn/ckb/key` with mode 600 and ownership `fnn:fnn`. Create a mode
   600 root-owned `/etc/fnn/fnn.env` containing the node's unique
   `FIBER_SECRET_KEY_PASSWORD` and `RUST_LOG=info`. v0.10.1 encrypts the imported key on
   first start. Keep the password and recovery material on the server or in the operator's
   secure storage. [Native key setup](https://www.fiber.world/docs/quick-start/run-a-node/rust)
4. **Service.** Install `fnn.service` from this directory and run these commands after checking
   the paths, ownership and Testnet config:

   ~~~sh
   sudo install -m 644 infra/hub/fnn.service /etc/systemd/system/fnn.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now fnn
   sudo systemctl status fnn
   fnn-cli info
   ~~~

5. **Funding and public configuration.** Allocate Testnet CKB and, if ready, the tested RUSD
   asset. The hub side of a winner's channel must deliver the whole pot plus applicable
   reserves. Put the WSS multiaddress ending in `/p2p/<peer-id>` and the separate Fiber
   `pubkey` from `node_info` in the web environment. For the coordinator, allow only
   `parse_invoice` on its private parser endpoint. [Runtime settings](../../docs/DEPLOYMENT.md#runtime-settings)
6. **Check.** Use two funded Testnet participants for ordinary, held, settled and cancelled
   payments before a round. Verify the connection from a physical browser over the public URL.

## Operating rules

- Back up the data directory before any upgrade or config change, and stop the node cleanly first.
- Do not delete or recreate the data directory while channels are open.
- Keep each member's keys and pre-settlement secrets on their own node. The Fiber protocol relays
  a revealed preimage during settlement and may persist it for channel recovery.
  [Phase 01 evidence](../../docs/FINDINGS.md#api-findings-and-spec-9)
- Watch the hub-side balance of each channel before a round; a winner cannot receive more than the hub can
  send on their channel.
- Testnet only.
