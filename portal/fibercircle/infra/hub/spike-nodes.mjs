import { spawn, spawnSync } from "node:child_process";
import { createECDH, randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  fundingAddress,
  nodeNames,
  nodeRpc,
  rpc,
  waitFor,
} from "../../spikes/fiber/rpc.mjs";

const [binaryArg, configArg, stateArg] = process.argv.slice(2);
if (!binaryArg || !configArg || !stateArg) {
  throw new Error(
    "Usage: node infra/hub/spike-nodes.mjs <fnn> <v0.10.1-testnet.yml> <private state directory outside repo>",
  );
}
const binary = resolve(binaryArg);
const tagConfig = readFileSync(configArg, "utf8").replaceAll("\r\n", "\n");
const stateRoot = resolve(stateArg);
const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const relativeState = relative(repositoryRoot, stateRoot);
const outsideRepository =
  isAbsolute(relativeState) ||
  relativeState === ".." ||
  relativeState.startsWith(".." + sep);
if (!outsideRepository) {
  throw new Error("Keep node keys and state outside the repository");
}
const version = spawnSync(binary, ["--version"], {
  encoding: "utf8",
}).stdout?.trim();
if (
  !version?.includes("Fiber v0.10.1 (d9b6bbd") ||
  !/^  chain: testnet$/m.test(tagConfig) ||
  !/^  rpc_url: "https:\/\/testnet\.ckbapp\.dev\/"$/m.test(tagConfig)
) {
  throw new Error(
    "Expected the pinned Fiber v0.10.1 binary and its Testnet configuration",
  );
}
console.log(version);

async function nodeInfo(url) {
  try {
    return await rpc(url, "node_info");
  } catch {
    return null;
  }
}

for (const [index, name] of nodeNames.entries()) {
  if (process.argv.includes("--hub-only") && name !== "hub") continue;
  const directory = join(stateRoot, name);
  const keyFile = join(directory, "ckb", "key");
  const passwordFile = join(directory, "password");
  const configFile = join(directory, "config.yml");
  const logFile = join(directory, "fnn.log");
  const endpoint = nodeRpc(name);
  if (!(await nodeInfo(endpoint))) {
    mkdirSync(join(directory, "ckb"), { recursive: true, mode: 0o700 });
    if (!existsSync(passwordFile)) {
      if (existsSync(keyFile))
        throw new Error("Existing key is missing its password file");
      writeFileSync(passwordFile, randomBytes(32).toString("hex"), {
        flag: "wx",
        mode: 0o600,
      });
    }
    if (!existsSync(keyFile)) {
      const key = createECDH("secp256k1");
      key.generateKeys();
      writeFileSync(
        keyFile,
        key.getPrivateKey().toString("hex").padStart(64, "0"),
        {
          flag: "wx",
          mode: 0o600,
        },
      );
    }
    const port = 18228 + index * 10;
    const extraListener =
      index === 0
        ? '\n  listening_addrs:\n    - "/ip4/127.0.0.1/tcp/18229/ws"'
        : "";
    const config = tagConfig
      .replace(
        'listening_addr: "/ip4/0.0.0.0/tcp/8228"',
        'listening_addr: "/ip4/127.0.0.1/tcp/' + port + '"' + extraListener,
      )
      .replace(
        'listening_addr: "127.0.0.1:8227"',
        'listening_addr: "127.0.0.1:' + (port - 1) + '"',
      )
      .replace(
        /  bootnode_addrs:\n(?:    - [^\n]+\n)+/,
        "  bootnode_addrs: []\n",
      )
      .replace(
        "  announce_listening_addr: true",
        [
          "  announce_listening_addr: true",
          "  announce_private_addr: true",
          "  sync_network_graph: true",
          "  min_outbound_peers: 0",
          "  announced_node_name: fibercircle-spike-" + name,
          "  auto_accept_channel_ckb_funding_amount: 0",
        ].join("\n"),
      )
      .replace("      auto_accept_amount: 1000000000\n", "");
    writeFileSync(configFile, config);
    const log = openSync(logFile, "a", 0o600);
    try {
      const child = spawn(binary, ["-c", configFile, "-d", directory], {
        detached: true,
        windowsHide: true,
        stdio: ["ignore", log, log],
        env: {
          ...process.env,
          FIBER_SECRET_KEY_PASSWORD: readFileSync(passwordFile, "utf8"),
        },
      });
      child.unref();
    } finally {
      closeSync(log);
    }
  }
  const info = await waitFor(
    name + " node_info (log " + logFile + ")",
    () => nodeInfo(endpoint),
    45_000,
  );
  if (
    info.node_name !== "fibercircle-spike-" + name ||
    info.chain_hash !==
      "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606"
  ) {
    throw new Error("Unexpected node name or chain on " + endpoint);
  }
  console.log(
    JSON.stringify({
      node: name,
      rpc: endpoint,
      pubkey: info.pubkey,
      addresses: info.addresses,
      fundingAddress: fundingAddress(info.default_funding_lock_script),
    }),
  );
}
