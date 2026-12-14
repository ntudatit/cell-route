import { IckbInspectorPage } from './pages/features/IckbInspectorPage';
import { RgbppInspectorPage } from './pages/features/RgbppInspectorPage';
import { SsriInspectorPage } from './pages/features/SsriInspectorPage';
import { FeatureDevConsole } from "./dev-console/FeatureDevConsole";
import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { fiberAvailable } from "./utils/fiberAvailable";
import { clientNetwork } from "./utils/network";
import { useFeatureCcc } from "./dev-console/hooks";
import { WalletRouteGuard } from "./components/WalletRouteGuard";
import { Dashboard } from "./pages/Dashboard";
import { WalletPage } from "./pages/app/WalletPage";
import { TransactionsPage } from "./pages/app/TransactionsPage";
import { CellsPage } from "./pages/app/CellsPage";
import { ExplorerPage } from "./pages/app/ExplorerPage";
import { FaucetPage } from "./pages/app/FaucetPage";
import { DocsPage } from "./pages/app/DocsPage";
import { TransferCkbPage } from "./pages/features/TransferCkbPage";
import { StoreDataPage } from "./pages/features/StoreDataPage";
import { FungibleTokenPage } from "./pages/features/FungibleTokenPage";
import { DobSporePage } from "./pages/features/DobSporePage";
import { SignMessagePage } from "./pages/features/SignMessagePage";
import { ConnectWalletsGuide } from "./pages/guides/ConnectWalletsGuide";
import { ComposeTransactionsGuide } from "./pages/guides/ComposeTransactionsGuide";
import { SignMessagesGuide } from "./pages/guides/SignMessagesGuide";
import { UdtTokensGuide } from "./pages/guides/UdtTokensGuide";
import { SporeProtocolGuide } from "./pages/guides/SporeProtocolGuide";
import { NodeBackendGuide } from "./pages/guides/NodeBackendGuide";
import { AssetPortfolioPage } from "./pages/app/AssetPortfolioPage";
import { SporeClusterPage } from "./pages/features/SporeClusterPage";
import { ProjectLoading } from "./components/ProjectLoading";
import { FiberRuntimeProvider } from "./fiber-wasm/FiberRuntimeContext";
import { PlatformOverviewPage } from "./pages/PlatformOverviewPage";

const FiberCirclePage = import.meta.env.VITE_CIRCLE_ENABLED
  ? lazy(() => import("./pages/FiberCirclePage").then(m => ({ default: m.FiberCirclePage })))
  : null;
const BrowserFiberNodePage = lazy(() => import("./pages/fiberops/BrowserFiberNodePage").then(m => ({ default: m.BrowserFiberNodePage })));
const FiberOpsOverviewPage = lazy(() => import("./pages/fiberops/FiberOpsOverviewPage").then(m => ({ default: m.FiberOpsOverviewPage })));
const FiberMerchantPage = lazy(() => import("./pages/features/FiberMerchantPage").then(m => ({ default: m.FiberMerchantPage })));
const FiberTransferConsolePage = lazy(() => import("./pages/fiberops/FiberTransferConsolePage").then(m => ({ default: m.FiberTransferConsolePage })));
const ExternalFundingPage = lazy(() => import("./pages/fiberops/ExternalFundingPage").then(m => ({ default: m.ExternalFundingPage })));
const FiberCheckoutPage = lazy(() => import("./pages/checkout/FiberCheckoutPage").then(m => ({ default: m.FiberCheckoutPage })));

const SimpleLockLabPage = import.meta.env.MODE === "labs" ? lazy(() => import("./pages/features/SimpleLockLabPage").then(m => ({ default: m.SimpleLockLabPage }))) : null;

function Protected({ children }: { children: ReactNode }) {
  return <WalletRouteGuard>{children}</WalletRouteGuard>;
}

function FiberFeature({ children }: { children: ReactNode }) {
  const { client } = useFeatureCcc();
  if (!fiberAvailable(clientNetwork(client))) return <div role="status">Fiber is unavailable on this network. <a href="/">Return to CKB Portal</a></div>;
  return <FiberRuntimeProvider>{children}</FiberRuntimeProvider>;
}

export default function App() {
  return (
    <><ProjectLoading /><Suspense fallback={<div className="route-loading" role="status">Loading CellRoute…</div>}><Routes>
      <Route path="/" element={<PlatformOverviewPage />} />
      <Route path="/platform" element={<PlatformOverviewPage />} />
      {FiberCirclePage && <Route path="/fibercircle/*" element={<FiberCirclePage />} />}
      <Route path="/checkout" element={<FiberFeature><FiberCheckoutPage /></FiberFeature>} />
      <Route path="/merchant" element={<FiberFeature><FiberMerchantPage /></FiberFeature>} />
      <Route path="/dashboard" element={<Protected><Dashboard /></Protected>} />
      <Route path="/wallet" element={<Protected><WalletPage /></Protected>} />
      <Route path="/cells" element={<Protected><CellsPage /></Protected>} />
      <Route path="/transfer-ckb" element={<Protected><TransferCkbPage /></Protected>} />
      <Route path="/ickb" element={<IckbInspectorPage />} />
      <Route path="/rgbpp" element={<RgbppInspectorPage />} />
      <Route path="/ssri" element={<SsriInspectorPage />} />
      {SimpleLockLabPage && <Route path="/simple-lock" element={<SimpleLockLabPage />} />}
      <Route path="/store-data" element={<Protected><StoreDataPage /></Protected>} />
      <Route path="/fungible-token" element={<Protected><FungibleTokenPage /></Protected>} />
      <Route path="/dob-spore" element={<DobSporePage />} />
      <Route path="/spore-clusters" element={<SporeClusterPage />} />
      <Route path="/sign-message" element={<Protected><SignMessagePage /></Protected>} />
      <Route path="/activity-log" element={<Protected><TransactionsPage /></Protected>} />
      <Route path="/assets" element={<Protected><AssetPortfolioPage /></Protected>} />
      <Route path="/transactions" element={<Navigate to="/activity-log" replace />} />
      <Route path="/explorer" element={<ExplorerPage />} />
      <Route path="/faucet" element={<FaucetPage />} />
      <Route path="/docs" element={<DocsPage />} />
      <Route path="/connect-wallets" element={<ConnectWalletsGuide />} />
      <Route path="/compose-transactions" element={<ComposeTransactionsGuide />} />
      <Route path="/sign-messages" element={<SignMessagesGuide />} />
      <Route path="/udt-tokens" element={<UdtTokensGuide />} />
      <Route path="/spore-protocol" element={<SporeProtocolGuide />} />
      <Route path="/node-backend" element={<NodeBackendGuide />} />
      <Route path="/fiber-funding" element={<Protected><ExternalFundingPage /></Protected>} />
      <Route path="/fiber-node" element={<FiberFeature><BrowserFiberNodePage /></FiberFeature>} />
      <Route path="/fiber-merchant" element={<FiberFeature><FiberMerchantPage /></FiberFeature>} />
      <Route path="/fiber-transfers" element={<FiberFeature><FiberTransferConsolePage /></FiberFeature>} />
      <Route path="/fiber-ops" element={<FiberFeature><FiberOpsOverviewPage /></FiberFeature>} />
      <Route path="/fiber-ops/readiness" element={<Navigate to="/fiber-ops#readiness" replace />} />
      <Route path="/fiber-ops/channels" element={<Navigate to="/fiber-ops#channels" replace />} />
      <Route path="/fiber-ops/reconciliation" element={<Navigate to="/fiber-ops#reconciliation" replace />} />
      <Route path="/fiber-ops/incidents" element={<Navigate to="/fiber-ops#incidents" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes></Suspense><FeatureDevConsole /></>
  );
}
