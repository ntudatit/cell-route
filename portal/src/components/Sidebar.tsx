import { useFeatureSigner } from '../dev-console/hooks';
import {
  Activity,
  UsersRound,
  Boxes,
  ArrowLeftRight,
  Coins,
  Database,
  Droplets,
  FileCode2,
  LayoutDashboard,
  PenLine,
  Search,
  Sprout,
  WalletCards,
  Store,
  Gauge,
  Cpu,
  Network,
  CreditCard,
  Code2,
} from "lucide-react";
import { NavLink, useNavigate } from "react-router-dom";
import type { LucideIcon } from "lucide-react";
import { Logo } from "./Logo";
import { fiberAvailable } from "../utils/fiberAvailable";
import { isFiberRoute } from "../utils/routes";

const overview = [
  { to: "/platform", label: "Platform Overview", icon: LayoutDashboard },
  { to: "/explorer", label: "CKB Explorer", icon: Search },
];

const commerce = [
  { to: "/checkout", label: "Fiber Checkout", icon: CreditCard, external: true },
  { to: "/merchant", label: "Merchant Console", icon: Store, external: true },
];

const settlement = [
  { to: "/dashboard", label: "CKB Dashboard", icon: LayoutDashboard },
  { to: "/wallet", label: "Wallet", icon: WalletCards },
  { to: "/cells", label: "Live Cells", icon: Database },
  { to: "/transfer-ckb", label: "Transfer CKB", icon: ArrowLeftRight },
  { to: "/store-data", label: "Store Data", icon: FileCode2 },
  { to: "/fungible-token", label: "Fungible Token", icon: Coins },
  { to: "/dob-spore", label: "DOB / Spore", icon: Sprout },
  { to: "/spore-clusters", label: "Spore Clusters", icon: Boxes },
  { to: "/assets", label: "My Assets", icon: Boxes },
  { to: "/sign-message", label: "Sign Message", icon: PenLine },
  { to: "/activity-log", label: "Activity Log", icon: Activity },
];


const fiberOps = [
  { to: "/fiber-ops", label: "Operations Overview", icon: Gauge, external: true },
  { to: "/fiber-node", label: "Browser Fiber Node", icon: Cpu, external: true },
  { to: "/fiber-transfers", label: "Payments & Routing", icon: Network, external: true },
];

const tools = [
  { to: '/ickb', label: 'iCKB Inspector', icon: Coins },
  { to: '/rgbpp', label: 'RGB++ Inspector', icon: FileCode2 },
  { to: '/ssri', label: 'SSRI Inspector', icon: FileCode2 },
  { to: "/docs", label: "CKB Documentation", icon: Code2 },
  { to: "/faucet", label: "Testnet Faucet", icon: Droplets },
];

type NavItem = { to: string; label: string; icon: LucideIcon; external?: boolean };

function NavGroup({
  label,
  items,
  locked,
}: {
  label: string;
  items: readonly NavItem[];
  locked?: boolean;
}) {
  const navigate = useNavigate();
  return (
    <>
      <div className="sidebar-section-label">{label}</div>
      <nav>
        {items.map(({ to, label: itemLabel, icon: Icon, external }) => {
          if (locked && !['/dob-spore', '/spore-clusters'].includes(to)) {
            return (
              <button
                className="navLink navLocked"
                key={to}
                type="button"
                title="Connect wallet to unlock this feature"
                onClick={() => navigate(to)}
              >
                <Icon size={17} />
                <span>{itemLabel}</span>
                <span className="nav-lock">🔒</span>
              </button>
            );
          }

          if (external || isFiberRoute()) {
            return <a className={window.location.pathname === to ? "navLink active" : "navLink"} href={to} key={to}><Icon size={17}/><span>{itemLabel}</span></a>;
          }

          return (
            <NavLink
              className={({ isActive }) => (isActive ? "active" : "")}
              to={to}
              key={to}
            >
              <Icon size={17} />
              <span>{itemLabel}</span>
            </NavLink>
          );
        })}
      </nav>
    </>
  );
}

export function Sidebar({ network, tip, connected = false }: { network: string; tip: string; connected?: boolean }) {
  const signer = useFeatureSigner();
  const navigate = useNavigate();
  const fiberRoute = isFiberRoute();

  return (
    <aside className="sidebar">
      <button className="sidebar-logo-button" onClick={() => fiberRoute ? window.location.assign("/") : navigate(signer ? "/dashboard" : "/")}>
        <Logo />
      </button>

      <div className="sidebar-scroll">
        <NavGroup label="CKB Portal" items={overview} />
        {import.meta.env.VITE_CIRCLE_ENABLED && network === "testnet" && (
          <NavGroup label="Apps" items={[{ to: "/fibercircle", label: "FiberCircle", icon: UsersRound }]} />
        )}
        <NavGroup label="Wallet & assets" items={settlement} locked={!signer && !fiberRoute} />
        <NavGroup label="Tools" items={tools.filter(item => network === "testnet" || item.to !== "/faucet")} />
        {fiberAvailable(network) && <NavGroup label="Fiber payments" items={[...commerce, ...fiberOps]} />}
      </div>

      <div className="network-box">
        <div>
          <span className="network-live"><i /> CKB Network</span>
          <span className="connected">{connected ? "Live" : "Connecting"}</span>
        </div>
        <hr />
        <div className="network-row">
          <span>{network || "..."}</span>
          <span>#{tip || "..."}</span>
        </div>
      </div>

    </aside>
  );
}
