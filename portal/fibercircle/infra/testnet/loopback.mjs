import {spawn} from "node:child_process";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {nodeRpc,rpc} from "../../spikes/fiber/rpc.mjs";

const rehearsal=process.argv.includes("--rehearsal");
const url="https://testnet.ckbapp.dev/";
const genesis="0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
const hub=nodeRpc("hub");
const info=await rpc(hub,"node_info");
const address=info.addresses.find(a=>a.startsWith("/ip4/127.0.0.1/tcp/18229/ws/p2p/"));
if(info.chain_hash!==genesis||!address)throw new Error("Expected Pudge loopback hub on 18229");
const {channels}=await rpc(hub,"list_channels",[{}]);
console.log("Hub ready channels (all clients)",channels.filter(c=>c.enabled&&c.state.state_name==="ChannelReady").length);
let manifest;
if(!rehearsal){
  manifest=JSON.parse(readFileSync("deployments/testnet.json","utf8"));
  if(manifest.network!=="pudge-testnet"||manifest.hashType!=="type"||!/^0x[0-9a-f]{64}$/.test(manifest.codeHash)||!Number.isSafeInteger(manifest.outputIndex))throw new Error("Expected a reviewed Pudge deployment");
  if(await rpc(url,"get_block_hash",["0x0"])!==genesis)throw new Error("Pudge only");
  const {cell,status}=await rpc(url,"get_live_cell",[{tx_hash:manifest.txHash,index:"0x"+manifest.outputIndex.toString(16)},true]);
  if(status!=="live"||cell.output.type?.args!==manifest.typeId||createHash("sha256").update(Buffer.from(cell.data.content.slice(2),"hex")).digest("hex")!==manifest.binarySha256)throw new Error("Recheck live deployment");
}else console.log("Rehearsal only. No Circle deployment or live round.");
const children=[];
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|systemroot|temp|tmp|home|userprofile|localappdata|appdata|comspec)$/i.test(k)));
function start(args,settings){
 const child=spawn(process.execPath,args,{env:{...env,...settings},stdio:"inherit",windowsHide:true});
 children.push(child);
 child.on("exit",code=>{if(code)process.exitCode=code;stop()});
}
function stop(){for(const c of children)if(!c.killed)c.kill()}
process.on("SIGINT",stop);process.on("SIGTERM",stop);
start(["infra/testnet/parse-invoice.mjs"],{FIBER_RPC_PORT:"18227"});
start(["apps/coordinator/dist/index.js"],{
 CKB_NETWORK:"testnet",CKB_RPC_URL:url,CKB_CIRCLE_CODE_HASH:manifest?.codeHash??"",
 COORDINATOR_WEB_ORIGIN:"http://127.0.0.1:5173",COORDINATOR_DB_PATH:rehearsal?":memory:":"./data/pudge.sqlite",
 FIBER_INVOICE_RPC_URL:"http://127.0.0.1:8230/"
});
start(["node_modules/vite/bin/vite.js","apps/web","--host","127.0.0.1","--port","5173","--strictPort"],{
 VITE_CKB_NETWORK:"testnet",VITE_CKB_RPC_URL:url,VITE_FIBER_HUB_MULTIADDR:address,VITE_FIBER_HUB_PUBKEY:info.pubkey,
 VITE_COORDINATOR_URL:"http://127.0.0.1:8081",VITE_CKB_CIRCLE_CODE_HASH:manifest?.codeHash??"",
 VITE_CIRCLE_TX_HASH:manifest?.txHash??"",VITE_CIRCLE_OUTPUT_INDEX:String(manifest?.outputIndex??"")
});
