import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FEATURES } from '../dev-console/features';
import { isFiberRoute } from '../utils/routes';
import { PortalLink as Link } from '../components/PortalLink';
import { UsersRound, Wallet, ShieldCheck, ArrowRight, Coins, Database, Boxes, Activity, Search, Star, PenLine } from 'lucide-react';
import { useFeatureCcc, useFeatureSigner } from '../dev-console/hooks';
import { clientNetwork } from '../utils/network';
import { AppLayout } from '../components/layout/AppLayout';
const coreServices = [
 {title:'Wallet',to:'/wallet',icon:Wallet,color:'#0078d4',type:'Account'},
 {title:'Transfer CKB',to:'/transfer-ckb',icon:ArrowRight,color:'#0078d4',type:'Settlement'},
 {title:'Live Cells',to:'/cells',icon:Database,color:'#00a4a6',type:'Storage'},
 {title:'Fungible Token',to:'/fungible-token',icon:Coins,color:'#8661c5',type:'Asset'},
 {title:'DOB / Spore',to:'/dob-spore',icon:Boxes,color:'#d98916',type:'Asset'},
 {title:'My Assets',to:'/assets',icon:Boxes,color:'#0078d4',type:'Indexer · API sign-in'},
 {title:'Sign Message',to:'/sign-message',icon:PenLine,color:'#0078d4',type:'Off-chain proof'},
 {title:'Activity Log',to:'/activity-log',icon:Activity,color:'#e26d30',type:'Tracked by API'},
 {title:'Explorer',to:'/explorer',icon:Search,color:'#0078d4',type:'Tools'},
];
const testnetServices = [...coreServices, {
 title: 'FiberCircle', to: '/fibercircle', icon: UsersRound, color: '#126a51', type: 'Rotating savings · Testnet',
}];
export function PlatformOverviewPage() {
 const {client,open}=useFeatureCcc(); const signer=useFeatureSigner(); const network=clientNetwork(client);
 const services = import.meta.env.VITE_CIRCLE_ENABLED && network === "testnet" ? testnetServices : coreServices;
 const [params]=useSearchParams(); const navigate=useNavigate(); const prompted=useRef(false);
 useEffect(()=>{
  if(params.get('connect')!=='1') {prompted.current=false;return;}
  if(signer){const next=params.get('next')??'/dashboard';const target=Object.hasOwn(FEATURES,next)?next:'/dashboard';if(isFiberRoute(target))window.location.assign(target);else navigate(target,{replace:true});}
  else if(!prompted.current){prompted.current=true;void open();}
 },[params,signer,open,navigate]);
 const [tab,setTab]=useState('all');
 const [favorites,setFavorites]=useState<string[]>(()=>{try {const saved=JSON.parse(localStorage.getItem('cellroute.favorite-services')??'null');return Array.isArray(saved)?saved.filter((v:unknown)=>typeof v==='string'&&testnetServices.some(s=>s.to===v)):['/wallet','/cells'];}catch{return ['/wallet','/cells'];}});
 useEffect(()=>{try{localStorage.setItem('cellroute.favorite-services',JSON.stringify(favorites));}catch{/* Favorites still work for this session when storage is unavailable. */}},[favorites]);
 const rows=services.filter(s=>tab==='all'||favorites.includes(s.to));
 return <AppLayout><div className="azure-home">
  <section className="home-hero" aria-label="Welcome"><div className="home-hero-copy"><span className="home-eyebrow">NERVOS CKB PORTAL</span><h1>Welcome to CellRoute</h1><p className="home-lead">Manage your CKB.<br/><em>Verify transactions.</em></p><p>Look up any transaction without connecting a wallet. Connect to inspect live Cells, transfer CKB or manage digital assets.</p><div className="home-hero-actions">{signer ? <Link className="azure-primary" to="/dashboard">Open dashboard <ArrowRight size={16}/></Link> : <button className="azure-primary" onClick={()=>void open()}>Connect wallet <ArrowRight size={16}/></button>}<a href="#service-directory">Browse services <ArrowRight size={15}/></a></div><div className="home-context"><span><i/>{network} workspace</span><span><ShieldCheck size={14}/>{signer?'Wallet connected':'Wallet-controlled signing'}</span></div></div><div className="home-system"><div className="home-system-heading"><span>YOUR WORKSPACE</span><span>Nervos CKB</span></div><Link to="/wallet" className="home-system-node"><span className="home-system-icon"><Wallet size={24}/></span><div><strong>Wallet & assets</strong><small>Connect · manage · sign</small></div><ArrowRight size={16}/></Link><div className="home-system-connector"/><Link to="/transfer-ckb" className="home-system-node"><span className="home-system-icon"><Database size={24}/></span><div><strong>Transfer CKB</strong><small>Review and sign in your wallet</small></div><ArrowRight size={16}/></Link><div className="home-system-connector"/><Link to="/explorer" className="home-system-node"><span className="home-system-icon"><Search size={24}/></span><div><strong>Transaction lookup</strong><small>Check a hash directly via RPC</small></div><ArrowRight size={16}/></Link><p><ShieldCheck size={14}/>Your keys stay with your wallet.</p></div></section>
  <section className="azure-section home-directory" id="service-directory"><div className="home-section-heading"><div><span className="home-eyebrow">EXPLORE YOUR TOOLS</span><h2>Service directory</h2></div><p>{rows.length} {rows.length===1?'service':'services'} · Pin favorites for your next visit</p></div><div className="azure-directory-toolbar"><div role="tablist" aria-label="Service directory"><button role="tab" aria-selected={tab==='all'} onClick={()=>setTab('all')}>All services</button><button role="tab" aria-selected={tab==='favorites'} onClick={()=>setTab('favorites')}>Favorites</button></div></div>
   <div className="azure-table-wrap"><table className="azure-table"><thead><tr><th>Name</th><th>Type</th><th>Favorite</th></tr></thead><tbody>{rows.map(({title,to,icon:Icon,type,color})=><tr key={to}><td><Link to={to}><Icon size={17} color={color}/>{title}</Link></td><td>{type}</td><td><button aria-label={`Favorite ${title}`} aria-pressed={favorites.includes(to)} onClick={()=>setFavorites(v=>v.includes(to)?v.filter(x=>x!==to):[...v,to])}><Star size={16} fill={favorites.includes(to)?'#0078d4':'none'}/></button></td></tr>)}</tbody></table>{!rows.length&&<div className="home-empty"><Star size={28}/><h3>Your favorites start here</h3><p>Select the star beside a service to keep it here.</p><button onClick={()=>setTab('all')}>Show all services</button></div>}</div>
  </section>
 </div></AppLayout>;
}
