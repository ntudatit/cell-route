import { useFeatureSigner, useFeatureCcc } from '../dev-console/hooks';
import { clientNetwork } from "../utils/network";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ccc } from "@ckb-ccc/connector-react";
import {
 Activity,
 ArrowLeftRight,
 Coins,
 Database,
 FileCode2,
 PenLine,
 Sprout,
 WalletCards,
} from "lucide-react";
import {
 backendApi,
 type DashboardResponse,
 type NetworkResponse,
} from "../api/backend";
import { AppLayout, PageHero } from "../components/layout/AppLayout";
import { RecentTransactions } from "../components/RecentTransactions";
import { LoadingSpinner } from "../components/Loading";
import { useBackendAuth } from "../auth/AuthProvider";
import { useWallet } from "../hooks/useWallet";

const emptyDashboard: DashboardResponse = {
 network: "",
 tipBlockNumber: "",
 trackedTransactions: 0,
 recentTransactions: [],
};

export function Dashboard() {
 const wallet = useWallet();
 const auth = useBackendAuth();
 const signer = useFeatureSigner();
 const { client, open } = useFeatureCcc();
 const navigate = useNavigate();

 const [network, setNetwork] = useState<NetworkResponse>({
  network: "",
 });
 const [dashboard, setDashboard] = useState<DashboardResponse>(emptyDashboard);
 const [liveCellCount, setLiveCellCount] = useState<number | null>(null);
 const request = useRef(0);
 const canReadActivity = !!wallet.address && auth.authenticated && auth.walletAddress === wallet.address;
 const [backendError, setBackendError] = useState("");
 const [backendLoading, setBackendLoading] = useState(false);
 const [cellsLoading, setCellsLoading] = useState(false);

 const loadBackend = useCallback(async () => {
  const id = ++request.current;
  try {
   setBackendLoading(true);
   setBackendError("");
   const networkInfo = await backendApi.getNetwork();
   if (id !== request.current) return;
   setNetwork(networkInfo);

   if (networkInfo.network.toLowerCase() !== clientNetwork(client)) {
    setDashboard(emptyDashboard);
    throw new Error("Activity service uses another network; connect a matching backend.");
   }
   if (wallet.address && auth.authenticated && auth.walletAddress === wallet.address) {
    const data = await backendApi.getDashboard(wallet.address);
    if (id === request.current) setDashboard(data);
   } else {
    setDashboard(emptyDashboard);
   }
  } catch (error) {
   if (id !== request.current) return;
   setDashboard(emptyDashboard);
   setBackendError(error instanceof Error ? error.message : String(error));
  } finally {
   if (id === request.current) setBackendLoading(false);
  }
 }, [wallet.address, client, auth.authenticated, auth.walletAddress]);

 useEffect(() => {
  let active = true;
  setLiveCellCount(null);
  if (!signer) return;
  setCellsLoading(true);
  void (async () => {
   try {
    let count = 0;
    for await (const _cell of signer.findCells({}, true, "desc", 50)) {
     if (!active || ++count >= 50) break;
    }
    if (active) setLiveCellCount(count);
   } catch {
    if (active) setLiveCellCount(null);
   } finally {
    if (active) setCellsLoading(false);
   }
  })();
  return () => { active = false; };
 }, [signer]);

 useEffect(() => {
  setDashboard(emptyDashboard);
  void loadBackend();
  return () => { request.current++; };
 }, [loadBackend]);

 useEffect(() => {
  const hasPending = dashboard.recentTransactions.some(
   tx => !["committed", "rejected"].includes((tx.status || "").toLowerCase()),
  );
  if (!wallet.address || !hasPending) return;
  const id = window.setInterval(() => void loadBackend(), 5000);
  return () => window.clearInterval(id);
 }, [wallet.address, dashboard.recentTransactions, loadBackend]);

 function goFeature(path: string) {
  if (!signer) {
   open();
   return;
  }
  navigate(path);
 }

 const frontendNetwork =
  clientNetwork(client);

 const networkMismatch =
  network.network &&
  network.network !== "offline" &&
  network.network.toLowerCase() !== frontendNetwork;

 const activityRows = useMemo(
  () => dashboard.recentTransactions.slice(0, 6),
  [dashboard.recentTransactions],
 );

 return (
  <AppLayout>
   <PageHero
    eyebrow="Overview"
    title="CKB Dashboard"
    description="Wallet balance and live Cells come from CKB. Activity includes only transactions tracked by the connected service."
   />

   {backendError && (
    <div className="alert error">Backend unavailable: {backendError}</div>
   )}

   {networkMismatch && (
    <div className="alert warning">
     Network mismatch: CCC is {frontendNetwork}, backend is {network.network}.
    </div>
   )}

   <section className="dashboard-kpis">
    <article className="kpi-card">
     <span>Total Balance</span>
     <strong>{wallet.loading || wallet.error ? "—" : wallet.balanceCkb} <small>CKB</small></strong>
     <p>Connected wallet</p>
    </article>

    <article className="kpi-card">
     <span>Live Cells</span>
     <strong>{cellsLoading ? <LoadingSpinner size={22}/> : liveCellCount === 50 ? "50+" : liveCellCount ?? "—"}</strong>
     <p>Up to first 50 queried Cells</p>
    </article>

    <article className="kpi-card">
     <span>Transactions</span>
     <strong>{backendLoading ? <LoadingSpinner size={22}/> : canReadActivity && !backendError ? dashboard.trackedTransactions : "—"}</strong>
     <p>{canReadActivity ? "Tracked by API" : "Sign in to view tracked activity"}</p>
    </article>

    <article className="kpi-card">
     <span>Network</span>
     <strong className="kpi-network">{frontendNetwork}</strong>
     <p>Tip #{dashboard.tipBlockNumber || "—"}</p>
    </article>
   </section>

   <div className="dashboard-product-grid">
    <section className="panel recent-product">
     <div className="panel-title-row">
      <div>
       <span className="page-eyebrow">Activity</span>
       <h2>Recent Activities</h2>
      </div>
      <Link to="/activity-log">View all</Link>
     </div>

     <RecentTransactions
      rows={activityRows}
      onRefresh={() => void loadBackend()}
      loading={backendLoading}
     />
    </section>

    <section className="panel quick-actions-panel">
     <span className="page-eyebrow">Quick actions</span>
     <h2>Build on CKB</h2>

     <div className="dashboard-actions">
      <button onClick={() => goFeature("/wallet")}><WalletCards/><span><b>Wallet</b><small>Connect and inspect account</small></span></button>
      <button onClick={() => goFeature("/cells")}><Database/><span><b>Live Cells</b><small>Query Cell state</small></span></button>
      <button onClick={() => goFeature("/transfer-ckb")}><ArrowLeftRight/><span><b>Transfer CKB</b><small>Compose and sign transaction</small></span></button>
      <button onClick={() => goFeature("/store-data")}><FileCode2/><span><b>Store Data</b><small>Write bytes into Cell data</small></span></button>
      <button onClick={() => goFeature("/fungible-token")}><Coins/><span><b>Fungible Token</b><small>Work with xUDT</small></span></button>
      <button onClick={() => goFeature("/dob-spore")}><Sprout/><span><b>DOB / Spore</b><small>Create digital objects</small></span></button>
      <button onClick={() => goFeature("/sign-message")}><PenLine/><span><b>Sign Message</b><small>Off-chain wallet proof</small></span></button>
      <button onClick={() => goFeature("/activity-log")}><Activity/><span><b>Activity Log</b><small>Backend-tracked transactions</small></span></button>
     </div>
    </section>
   </div>
  </AppLayout>
 );
}
