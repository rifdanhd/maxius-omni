"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { ArrowRight, FlaskConical, Package, Store, ClipboardCheck, AlertTriangle, CheckCircle2, Activity, Search, ChevronLeft, ChevronRight, Boxes, ShoppingBag, Truck, RefreshCw, ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { researchSections, useResearchTab } from "@/lib/research/navigation";
import { authFetch } from "@/lib/utils/api-client";
import { scenarios, criticalScenarios, type Evidence, type ScenarioId, type ResearchMetrics } from "@/lib/research/scenarios";

type AdjustmentReceipt = { sku:string; note:string; referenceId:string; ledgerId:string; duplicate:boolean; before:{stock:number;version:number;safetyStock:number}; after:{stock:number;version:number;safetyStock:number} };
type Variant = { updatedAt:string; id: string; sku: string; name: string; stock: number; safetyStock: number; version: number; minStock: number | null; masterProduct: { name: string; threshold: number } };
type Mapping = { id: string; variantId: string | null; accountId: string; sellerSku: string | null; channelSku: string; platformStock: number | null; variantAttributes: string; updatedAt:string };
type Data = { variants: Variant[]; accounts: {id:string; platform:string; label:string}[]; mappings: Mapping[]; orders: {id:string; orderNo:string; status:string; accountId:string; items:{qty:number;channelSku:string;variantId:string|null;variant:{sku:string}|null}[];returnRequest:{status:string;returnItem:{id:string;qty:number;restockedAt:string|null;restockLedgerId:string|null}[]}[]}[]; ledger: {id:string;variantId:string;reason:string;changeQty:number;stockAfter:number;referenceId:string|null;note:string|null;userId:string|null;accountId:string|null;createdAt:string}[]; jobs:{id:string;variantId:string;accountId:string;status:string;retryCount:number;newSellable:number;updatedAt:string;lastError:string|null}[]; runs: Evidence[] };
const box = "rounded-2xl border border-border bg-card p-4 sm:p-5";
const btn = "inline-flex min-h-10 items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";
const nf = new Intl.NumberFormat("id-ID");
const statusStyles: Record<string,string> = {
  PASS: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  SUCCESS: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  "Sesuai snapshot": "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  Terpetakan: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  Normal: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  FAIL: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  "Tidak sesuai": "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  PARTIAL: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  "Perlu peninjauan": "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  "Stok rendah": "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  Habis: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  NOT_TESTED: "bg-muted text-muted-foreground",
  ALLOCATION_REJECTED: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  AWAITING_SHIPMENT: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  IN_TRANSIT: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  CANCELLED: "bg-muted text-muted-foreground",
  RETURN_REQUESTED: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  RETURNED: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
};
const orderStatusLabels: Record<string,string> = {
  ALLOCATION_REJECTED:"Ditolak lokal", AWAITING_SHIPMENT:"Siap dikirim", IN_TRANSIT:"Dalam pengiriman",
  CANCELLED:"Dibatalkan", RETURN_REQUESTED:"Retur diajukan", RETURNED:"Dikembalikan",
};
const photoColors = [
  { match: /\bBLUE\b|\bBIRU\b/i, label:"Biru", position:"0% 50%" },
  { match: /\bBLACK\b|\bHITAM\b/i, label:"Hitam", position:"50% 50%" },
  { match: /\bWHITE\b|\bPUTIH\b/i, label:"Putih", position:"100% 50%" },
];
function ProductPhoto({ value, large=false }: { value:string; large?:boolean }) {
  const photo=photoColors.find(c=>c.match.test(value));
  const size=large?"aspect-square w-full":"size-12 shrink-0";
  return photo
    ? <div role="img" aria-label={"Ilustrasi kaos kaki "+photo.label.toLowerCase()} className={size+" rounded-lg border bg-muted bg-no-repeat"} style={{backgroundImage:"url('/research-assets/socks-demo.webp')",backgroundSize:"300% auto",backgroundPosition:photo.position}}/>
    : <div role="img" aria-label="Ilustrasi produk tidak tersedia" className={size+" grid place-items-center rounded-lg border bg-muted text-muted-foreground"}><Package className={large?"size-12":"size-5"} /></div>;
}
function csv(runs: Evidence[]) {
  const cols: (keyof Evidence)[] = ["id","scenario","kind","initial","input","expected","actual","final","status","durationMs","references","timestamp","metrics","commit","scope","initialVersion","finalVersion","ledger","outboxCount"];
  const quote = (x:unknown) => '"' + String(Array.isArray(x) ? JSON.stringify(x) : typeof x==="object"&&x!==null?JSON.stringify(x):x ?? "").replace(/"/g, '""').replace(/^[=+@-]/, "'$&") + '"';
  const blob = new Blob(["\ufeff" + [cols.join(","),...runs.map(r=>cols.map(c=>quote(r[c])).join(","))].join("\r\n")],{type:"text/csv;charset=utf-8;"});
  const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = "maxius-bukti-simulasi.csv"; a.click(); URL.revokeObjectURL(url);
}
function Table({ headers, rows, toolbar }: { headers: string[]; rows: React.ReactNode[][]; toolbar?: React.ReactNode }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const size = 10;
  const term = query.trim().toLocaleLowerCase("id-ID");
  const filtered = term ? rows.filter(row => row.some(cell =>
    (typeof cell === "string" || typeof cell === "number") && (String(cell)+" "+(orderStatusLabels[String(cell)]??"")).toLocaleLowerCase("id-ID").includes(term)
  )) : rows;
  const totalPages = Math.max(1, Math.ceil(filtered.length / size));
  const current = Math.min(page, totalPages - 1);
  const visible = filtered.slice(current * size, (current + 1) * size);
  return <div className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card">
    {toolbar && <div className="border-b px-4 pt-3">{toolbar}</div>}
    <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
      <div className="relative w-full max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input aria-label="Cari data tabel" placeholder="Cari SKU, akun, atau status..." value={query}
          onChange={e => { setQuery(e.target.value); setPage(0); }}
          className="h-10 w-full rounded-lg border bg-background pl-9 pr-3 text-sm" />
      </div>
      <span className="text-xs tabular-nums text-muted-foreground">{nf.format(filtered.length)} data</span>
    </div>
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted/60"><tr>{headers.map(h => <th key={h} scope="col" className="whitespace-nowrap px-4 py-3 text-xs font-semibold text-muted-foreground">{h}</th>)}</tr></thead>
        <tbody>{visible.map((r,i) => <tr key={current * size + i} className="border-t transition-colors hover:bg-muted/30">{r.map((c,j) => <td key={j} className="max-w-80 break-words px-4 py-3.5 align-top tabular-nums">{typeof c === "string" && Object.hasOwn(statusStyles, c) ? <span className={"inline-block whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium " + statusStyles[c]}>{orderStatusLabels[c]??c}</span> : c}</td>)}</tr>)}</tbody>
      </table>
      {!visible.length && <div className="px-4 py-12 text-center text-sm text-muted-foreground">{rows.length ? "Tidak ada data yang cocok dengan pencarian." : "Belum ada data."}</div>}
    </div>
    {filtered.length > size && <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
      <p className="text-xs text-muted-foreground">{current * size + 1}–{Math.min((current + 1) * size, filtered.length)} dari {filtered.length}</p>
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Halaman sebelumnya" disabled={current === 0} onClick={() => setPage(current - 1)} className="rounded-md border p-2 disabled:opacity-40"><ChevronLeft className="size-4" /></button>
        <span className="text-xs tabular-nums">{current + 1} / {totalPages}</span>
        <button type="button" aria-label="Halaman berikutnya" disabled={current + 1 >= totalPages} onClick={() => setPage(current + 1)} className="rounded-md border p-2 disabled:opacity-40"><ChevronRight className="size-4" /></button>
      </div>
    </div>}
  </div>;
}
export default function ResearchPage() {
  const tab = useResearchTab();
  const [data,setData]=useState<Data|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[variant,setVariant]=useState("research-product-0-M"),[qty,setQty]=useState(10),[mapping,setMapping]=useState(""),[scenario,setScenario]=useState<ScenarioId>("U01"),[count,setCount]=useState(5),[platform,setPlatform]=useState("SHOPEE");
  const [note,setNote]=useState(""),[safety,setSafety]=useState(5),[account,setAccount]=useState("research-SHOPEE-0"),[alternate,setAlternate]=useState(""),[orderCount,setOrderCount]=useState(1),[selectedOrderId,setSelectedOrderId]=useState(""),[batchProgress,setBatchProgress]=useState("");
  const [orderStatus,setOrderStatus]=useState("ALL"),[orderPlatform,setOrderPlatform]=useState("ALL");
  const [stockFilter,setStockFilter]=useState("ALL");
  const [reconcileAccount,setReconcileAccount]=useState("ALL");
  const [adjustQty,setAdjustQty]=useState(1),[direction,setDirection]=useState<"IN"|"OUT">("IN"),[receipt,setReceipt]=useState<AdjustmentReceipt|null>(null),[adjustError,setAdjustError]=useState("");
  const adjustmentRequest=useRef<{key:string;id:string}|null>(null);
  const stopBatch=useRef(false);
  const load=useCallback(async()=>{try{const r=await authFetch("/api/research");if(!r.ok)throw new Error("Akses / dataset demo belum siap.");setData(await r.json());}catch(e){setMessage(e instanceof Error?e.message:"Gagal memuat.");}},[]);
  useEffect(()=>{
    let active=true;
    authFetch("/api/research").then(async r=>{
      if(!r.ok) throw new Error("Akses / dataset demo belum siap.");
      const result=await r.json();
      if(active)setData(result);
    }).catch(e=>{if(active)setMessage(e instanceof Error?e.message:"Gagal memuat.");});
    return ()=>{active=false;};
  },[]);
  async function act(body:Record<string,unknown>){setBusy(true);setMessage("");try{const r=await authFetch("/api/research",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw new Error(d.error??d.reason??"Operasi gagal");setMessage(d.message??(d.status?"Hasil "+d.scenario+": "+d.status:"Operasi demo berhasil."));if(d.results?.[0]?.orderId)setSelectedOrderId(d.results[0].orderId);await load();}catch(e){setMessage(e instanceof Error?e.message:"Operasi gagal.");}finally{setBusy(false);}}
  async function submitAdjustment(v:Variant) {
    setBusy(true);setAdjustError("");setReceipt(null);setMessage("");
    const input={action:"adjust",variantId:v.id,qty:adjustQty,direction,note:note.trim(),expectedVersion:v.version};
    const key=JSON.stringify(input);
    const request=adjustmentRequest.current?.key===key?adjustmentRequest.current:{key,id:crypto.randomUUID()};
    adjustmentRequest.current=request;
    try {
      const response=await authFetch("/api/research",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...input,requestId:request.id})});
      const result=await response.json();
      if(!response.ok){
        setAdjustError(result.error??"Penyesuaian gagal.");
        if(response.status<500){adjustmentRequest.current=null;await load();}
        return;
      }
      setReceipt(result as AdjustmentReceipt);adjustmentRequest.current=null;setNote("");await load();
    }catch(e){setAdjustError(e instanceof Error?e.message:"Permintaan gagal. Periksa koneksi dan ulangi dengan masukan yang sama.");}
    finally{setBusy(false);}
  }
  async function runBatch(all: boolean) {
    const selected = all ? scenarios.map(([id])=>id) : [scenario];
    const tasks = selected.flatMap(id=>Array.from({length:all&&!criticalScenarios.includes(id)?1:10},()=>id==="U05"?[{id,count:5},{id,count:10}]:[{id,count:5}]).flat());
    stopBatch.current=false;setBusy(true);setMessage("");let done=0,fail=0,partial=0;
    try {
      for(const task of tasks){
        if(stopBatch.current)break;
        setBatchProgress("Pengujian "+(done+1)+"/"+tasks.length+" — "+task.id);
        const r=await authFetch("/api/research",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"run",scenario:task.id,count:task.count,platform})});
        if(!r.ok)throw new Error("Permintaan pengujian gagal.");const result=await r.json() as Evidence;
        done++;if(result.status==="FAIL"||result.status==="NOT_TESTED")fail++;if(result.status==="PARTIAL")partial++;
      }
      setMessage("Batch: "+done+"/"+tasks.length+" selesai; "+fail+" gagal/belum diuji, "+partial+" parsial. Bukti disimpan per percobaan.");
    }catch(e){setMessage(e instanceof Error?e.message:"Batch gagal.");}finally{await load();setBatchProgress("");setBusy(false);}
  }
  if(!data)return <div className="p-6">{message||"Memuat data penelitian..."}</div>;
  const name=(id:string)=>data.accounts.find(a=>a.id===id)?.label??id;
  const vname=(id:string|null)=>data.variants.find(v=>v.id===id)?.sku??id??"Belum dipetakan";
  const pairs=data.mappings.flatMap(m=>{const v=data.variants.find(v=>v.id===m.variantId);return v&&m.platformStock!==null?[{m,v,diff:Math.abs(m.platformStock-Math.max(0,v.stock-v.safetyStock))}]:[];});
  const good=pairs.filter(p=>p.diff===0).length;
  const currentDiff=pairs.reduce((s,p)=>s+p.diff,0);
  const metrics=data.runs.flatMap(r=>r.metrics?[r.metrics]:[]);
  const sum=(field:keyof ResearchMetrics)=>metrics.reduce((s,m)=>s+(m[field]??0),0);
  const ratio=(n:keyof ResearchMetrics,d:keyof ResearchMetrics)=>sum(d)?(sum(n)/sum(d)*100).toFixed(1)+"%":"Belum diuji";
  const validBefore=metrics.filter(m=>m.diffBefore!==undefined&&m.diffAfter!==undefined);
  const avgMs=metrics.filter(m=>m.consistencyMs!==undefined);
  const evaluation=[["Selisih ledger",metrics.length?sum("ledgerDifference"):"Belum diuji"],["Mutasi duplikat",metrics.length?sum("duplicateMutations"):"Belum diuji"],["Mutasi negatif",metrics.length?sum("negativeMutations"):"Belum diuji"],["Akurasi mapping fixture",ratio("mappingCorrect","mappingTested")],["Kesesuaian mock",ratio("consistentPairs","validPairs")],["Sinkronisasi mock terverifikasi",ratio("verified","sent")],["Pemulihan mock",ratio("recoverySucceeded","recoveryFailed")],["Waktu observasi konsistensi mock",avgMs.length?(sum("consistencyMs")/avgMs.length).toFixed(1)+" ms":"Belum diuji"],["Skenario belum dicoba",scenarios.filter(([id])=>!data.runs.some(r=>r.scenario===id&&r.status!=="NOT_TESTED")).length]];
  const before=validBefore.reduce((s,m)=>s+(m.diffBefore??0),0), after=validBefore.reduce((s,m)=>s+(m.diffAfter??0),0);
  const selector=<select className="rounded-md border bg-background p-2" value={variant} onChange={e=>setVariant(e.target.value)}>{data.variants.map(v=><option key={v.id} value={v.id}>{v.sku}</option>)}</select>;
  const adjustedVariant=data.variants.find(v=>v.id===variant);
  const adjustmentPreview=adjustedVariant?adjustedVariant.stock+(direction==="IN"?adjustQty:-adjustQty):0;
  const invalidQty=!Number.isSafeInteger(adjustQty)||adjustQty<1||adjustQty>10000;
  const insufficient=!!adjustedVariant&&direction==="OUT"&&adjustQty>Math.max(0,adjustedVariant.stock-adjustedVariant.safetyStock);
  const productGroups=Array.from(data.variants.reduce((groups,v)=>{const key=v.masterProduct.name;groups.set(key,[...(groups.get(key)??[]),v]);return groups;},new Map<string,Variant[]>()));
  const lowVariants=data.variants.filter(v=>Math.max(0,v.stock-v.safetyStock)<=(v.minStock??v.masterProduct.threshold));
  const stockTabs = [
    { id:"ALL", label:"Semua", count:data.variants.length },
    { id:"EMPTY", label:"Habis", count:data.variants.filter(v=>Math.max(0,v.stock-v.safetyStock)===0).length },
    { id:"LOW", label:"Menipis", count:lowVariants.filter(v=>v.stock-v.safetyStock>0).length },
    { id:"UNMAPPED",label:"Belum terhubung",count:data.variants.filter(v=>!data.mappings.some(m=>m.variantId===v.id)).length },
  ];
  const visibleStocks=data.variants.filter(v=>stockFilter==="ALL"||(stockFilter==="EMPTY"&&v.stock-v.safetyStock<=0)||(stockFilter==="LOW"&&v.stock-v.safetyStock>0&&lowVariants.some(l=>l.id===v.id))||(stockFilter==="UNMAPPED"&&!data.mappings.some(m=>m.variantId===v.id)));
  const stockToolbar=<div className="flex gap-4 overflow-x-auto" aria-label="Filter stok">{stockTabs.map(t=><button type="button" key={t.id} aria-pressed={stockFilter===t.id} onClick={()=>setStockFilter(t.id)} className={"shrink-0 border-b-2 px-1 pb-3 text-sm font-medium "+(stockFilter===t.id?"border-primary text-foreground":"border-transparent text-muted-foreground hover:text-foreground")}>{t.label} <span className="ml-1 rounded-md bg-muted px-1.5 py-0.5 text-xs">{t.count}</span></button>)}</div>;
  const stocks=<Table toolbar={stockToolbar} headers={["Foto","SKU internal","Produk","Di gudang","Stok pengaman","Bisa dijual","Versi data","Ambang minimum","Pembaruan terakhir","Status stok"]} rows={visibleStocks.map(v=>[<ProductPhoto key={v.id} value={v.sku}/>,v.sku,v.masterProduct.name,v.stock,v.safetyStock,Math.max(0,v.stock-v.safetyStock),v.version,v.minStock??v.masterProduct.threshold,new Date(v.updatedAt).toLocaleString("id-ID"),v.stock-v.safetyStock<=0?"Habis":lowVariants.some(low=>low.id===v.id)?"Stok rendah":"Normal"])}/>;
  const selectedMapping=data.mappings.find(m=>m.id===mapping);
  const eligibleAccounts=data.accounts.filter(a=>data.mappings.some(m=>m.accountId===a.id&&m.variantId===variant));
  const selectedOrder=data.orders.find(o=>o.id===selectedOrderId);
  const orderReferences=new Set([selectedOrderId,...(selectedOrder?.returnRequest.flatMap(r=>r.returnItem.map(i=>i.id))??[])]);
  const selectedLedger=data.ledger.filter(l=>l.referenceId&&orderReferences.has(l.referenceId));
  const selectedJobs=data.jobs.filter(j=>selectedOrder?.items.some(i=>i.variantId===j.variantId));
  const discrepancies=<Table headers={["SKU","Akun","Tersedia","Stok mock","Selisih absolut","Pembaruan snapshot","Status snapshot"]} rows={pairs.filter(({m,v})=>v.id===variant&&(reconcileAccount==="ALL"||m.accountId===reconcileAccount)).map(({m,v,diff})=>[v.sku,name(m.accountId),Math.max(0,v.stock-v.safetyStock),m.platformStock,diff,new Date(m.updatedAt).toLocaleString("id-ID"),diff===0?"Sesuai snapshot":"Tidak sesuai"])}/>;
  const section = researchSections[tab];
  const pass = data.runs.filter(r => r.status === "PASS").length;
  const incomplete = data.runs.filter(r => r.status === "FAIL" || r.status === "PARTIAL").length;
  const consistency = pairs.length ? good / pairs.length * 100 : 0;
  const mapped = data.mappings.filter(m => m.variantId !== null).length;
  const accountsShopee = data.accounts.filter(a => a.platform === "SHOPEE").length;
  const accountsTikTok = data.accounts.filter(a => a.platform === "TIKTOK_SHOP").length;
  const totalStock=data.variants.reduce((n,v)=>n+v.stock,0);
  const totalSellable=data.variants.reduce((n,v)=>n+Math.max(0,v.stock-v.safetyStock),0);
  const allocatedOrders=data.orders.filter(o=>o.status==="AWAITING_SHIPMENT").length;
  const orderTabs=[{id:"ALL",label:"Semua"},{id:"AWAITING_SHIPMENT",label:"Siap dikirim"},{id:"IN_TRANSIT",label:"Dalam pengiriman"},{id:"CANCELLED",label:"Dibatalkan"},{id:"RETURN_REQUESTED",label:"Retur diajukan"},{id:"RETURNED",label:"Dikembalikan"},{id:"ALLOCATION_REJECTED",label:"Ditolak lokal"}];
  const platformOrders=data.orders.filter(o=>orderPlatform==="ALL"||data.accounts.find(a=>a.id===o.accountId)?.platform===orderPlatform);
  const visibleOrders=platformOrders.filter(o=>orderStatus==="ALL"||o.status===orderStatus);
  const productCatalog=<section className={box+" space-y-4"}>
    <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-semibold">Katalog produk demo</h2><p className="mt-1 text-xs text-muted-foreground">Foto ilustrasi sintetis, bukan foto produk asli Maxspeed. Saldo diambil dari database demo.</p></div></div>
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{productGroups.map(([product,variants])=><article key={product} className="overflow-hidden rounded-xl border">
      <div className="p-3"><ProductPhoto value={variants[0].sku} large/></div>
      <div className="space-y-3 px-4 pb-4"><h3 className="font-semibold">{product}</h3>
      <div className="flex items-start justify-between gap-2 text-xs text-muted-foreground"><span>{variants.length} varian</span><span>{nf.format(variants.reduce((n,v)=>n+v.stock,0))} unit di gudang</span></div>
      <div className="space-y-2 border-t pt-3">{variants.map(v=><div key={v.id} className="flex flex-wrap items-center justify-between gap-1 text-xs"><span className="font-medium">{v.sku}</span><span className="tabular-nums text-muted-foreground">{nf.format(Math.max(0,v.stock-v.safetyStock))} bisa dijual</span></div>)}</div>
      <a href="#persediaan" onClick={()=>{setVariant(variants[0].id);setStockFilter("ALL");}} className="inline-flex items-center gap-2 text-sm font-medium underline-offset-4 hover:underline">Kelola persediaan <ArrowRight className="size-4"/></a>
      </div>
    </article>)}</div>
  </section>;
  const stats = [
    { label: "Stok gudang", value: nf.format(totalStock), detail: data.variants.length + " varian master · unit fisik demo", icon: Boxes, href:"#persediaan" },
    { label: "Bisa dijual", value: nf.format(totalSellable), detail: "Saldo setelah stok pengaman", icon: Package, href:"#persediaan" },
    { label: "Siap dikirim", value: nf.format(allocatedOrders), detail: "Dari maksimal 150 pesanan terbaru", icon: Truck, href:"#pesanan" },
    { label: "Stok menipis / habis", value: nf.format(lowVariants.length), detail: "Varian perlu perhatian", icon: AlertTriangle, href:"#notifikasi" },
  ];
  return <main className="min-h-full">
    <div className="mx-auto max-w-[1400px] space-y-6 p-4 md:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          
          <h1 className="text-2xl font-bold tracking-tight text-foreground md:text-[28px]">{section.title}</h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">{section.description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2"><Button variant="outline" disabled={busy} onClick={()=>void load()}><RefreshCw className="size-4"/> Muat ulang</Button><span className="inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"><FlaskConical className="size-3.5" /> Demo penelitian</span></div>
      </div>
      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs leading-relaxed text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <p>Data sintetis; tidak ada koneksi marketplace asli. Hasil bukan bukti pengujian live.</p>
      </div>
      {message && <p role="status" className="rounded-lg border bg-card p-3 text-sm shadow-sm">{message}</p>}
      <div key={section.id} className="min-w-0 space-y-5">
        {tab === 0 && <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {stats.map(({ label, value, detail, icon: Icon, href }) => <a href={href} key={label} className={box+" group block transition-colors hover:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"}>
              <div className="flex items-center justify-between gap-2"><p className="text-sm font-medium text-muted-foreground">{label}</p><span className="rounded-lg bg-muted p-2 text-foreground"><Icon className="size-4" /></span></div>
              <p className="mt-3 text-3xl font-semibold tracking-tight tabular-nums">{value}</p>
              <p className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">{detail}<ArrowUpRight className="size-4 shrink-0 opacity-60 group-hover:opacity-100"/></p>
            </a>)}
          </div>
          <section className={box+" space-y-3"}>
            <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">Produk di gudang</h2><p className="text-xs text-muted-foreground">Foto ilustrasi demo</p></div><a href="#produk" className="text-sm font-medium underline-offset-4 hover:underline">Lihat katalog <span aria-hidden="true">→</span></a></div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{productGroups.map(([product,variants])=><a href="#produk" key={product} className="flex min-w-0 items-center gap-3 rounded-xl border p-3 hover:bg-muted/50"><ProductPhoto value={variants[0].sku}/><div className="min-w-0"><p className="truncate text-sm font-medium">{product}</p><p className="mt-1 text-xs text-muted-foreground">{nf.format(variants.reduce((n,v)=>n+Math.max(0,v.stock-v.safetyStock),0))} unit bisa dijual · {variants.length} varian</p></div></a>)}</div>
          </section>
          <div className="grid min-w-0 gap-4 xl:grid-cols-[1.4fr_1fr]">
            <section className={box+" space-y-4"}>
              <div className="flex items-center justify-between"><div><h2 className="font-semibold">Ringkasan inventori</h2><p className="mt-1 text-xs text-muted-foreground">Saldo SKU master pada database demo.</p></div><a href="#persediaan" className="text-sm font-medium underline-offset-4 hover:underline">Lihat inventori</a></div>
              {[{label:"Di gudang",value:totalStock,color:"bg-slate-500"},{label:"Bisa dijual",value:totalSellable,color:"bg-emerald-500"},{label:"Tidak tersedia untuk dijual",value:Math.max(0,totalStock-totalSellable),color:"bg-amber-500"}].map(item=><div key={item.label} className="space-y-1.5"><div className="flex justify-between text-sm"><span>{item.label}</span><strong>{nf.format(item.value)} unit</strong></div><div className="h-2.5 rounded-full bg-muted"><div className={"h-full rounded-full "+item.color} style={{width:100*item.value/Math.max(1,totalStock)+"%"}}/></div></div>)}
            </section>
            <section className={box+" space-y-3"}>
              <h2 className="font-semibold">Operasional marketplace</h2>
              <a href="#koneksi" className="flex items-center justify-between gap-2 rounded-xl border p-3 hover:bg-muted/50"><span className="flex items-center gap-2 text-sm"><Store className="size-4 text-orange-600"/>Shopee</span><strong>{accountsShopee} akun</strong></a>
              <a href="#koneksi" className="flex items-center justify-between gap-2 rounded-xl border p-3 hover:bg-muted/50"><span className="flex items-center gap-2 text-sm"><Store className="size-4"/>TikTok Shop</span><strong>{accountsTikTok} akun</strong></a>
              <a href="#rekonsiliasi" className="flex items-center justify-between gap-2 rounded-xl border p-3 hover:bg-muted/50"><span className="flex items-center gap-2 text-sm"><ClipboardCheck className="size-4"/>Kesesuaian snapshot mock</span><strong>{pairs.length?consistency.toFixed(1)+"%":"—"}</strong></a>
              <p className="text-xs text-muted-foreground">Selisih absolut snapshot mock: {nf.format(currentDiff)} unit. Tidak dijumlahkan menjadi stok gudang.</p>
            </section>
          </div>
          <div className="grid min-w-0 gap-4 xl:grid-cols-[1.4fr_1fr]">
            <section className={box + " min-w-0 space-y-5"}>
              <div><h2 className="font-semibold">Perbandingan kondisi awal</h2><p className="mt-1 text-xs text-muted-foreground">Angka acuan observasi pada brief penelitian, direplikasi sebagai fixture sintetis.</p></div>
              {[{ name: "Stok fisik", value: 240, color: "bg-emerald-500" }, { name: "Shopee", value: 999, color: "bg-orange-500" }, { name: "TikTok Shop", value: 8888, color: "bg-slate-800 dark:bg-slate-300" }].map(item => <div key={item.name} className="space-y-2">
                <div className="flex items-center justify-between text-sm"><span>{item.name}</span><strong className="tabular-nums">{nf.format(item.value)} unit</strong></div>
                <div className="h-3 overflow-hidden rounded-full bg-muted"><div className={"h-full rounded-full " + item.color} style={{ width: (item.value / 8888 * 100) + "%" }} /></div>
              </div>)}
              <div className="grid grid-cols-2 gap-3 border-t pt-4 text-sm">
                <div><p className="text-xs text-muted-foreground">Selisih Shopee</p><strong className="tabular-nums">{nf.format(759)} unit</strong></div>
                <div><p className="text-xs text-muted-foreground">Selisih TikTok</p><strong className="tabular-nums">{nf.format(8648)} unit</strong></div>
              </div>
            </section>
            <section className={box + " min-w-0 space-y-5"}>
              <div><h2 className="font-semibold">Kesiapan penelitian</h2><p className="mt-1 text-xs text-muted-foreground">Berdasarkan data dan percobaan yang tersimpan.</p></div>
              <div><div className="flex items-center justify-between gap-2 text-sm"><span>Pemetaan SKU</span><strong className="tabular-nums">{mapped}/{data.mappings.length}</strong></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-blue-500" style={{ width: (data.mappings.length ? mapped / data.mappings.length * 100 : 0) + "%" }} /></div></div>
              <div><div className="flex items-center justify-between gap-2 text-sm"><span>Kesesuaian snapshot</span><strong className="tabular-nums">{good}/{pairs.length}</strong></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-emerald-500" style={{ width: consistency + "%" }} /></div></div>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg border bg-muted/25 p-3"><div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><CheckCircle2 className="size-4 text-emerald-600" /> PASS</div><p className="mt-2 text-2xl font-semibold tabular-nums">{pass}</p></div>
                <div className="rounded-lg border bg-muted/25 p-3"><div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Activity className="size-4 text-amber-600" /> FAIL / PARSIAL</div><p className="mt-2 text-2xl font-semibold tabular-nums">{incomplete}</p></div>
              </div>
              <a href="#simulasi" className="flex items-center justify-between rounded-lg border px-3 py-2.5 text-sm font-medium transition hover:bg-muted">Buka simulasi pengujian <ArrowRight className="size-4" /></a>
            </section>
          </div>
        </>}
    {tab===1&&productCatalog}
    {tab===3&&<><div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{stockTabs.map(t=><button type="button" key={t.id} aria-pressed={stockFilter===t.id} onClick={()=>setStockFilter(t.id)} className={box+" text-left transition-colors "+(stockFilter===t.id?"border-ring":"hover:border-ring")}><p className="text-sm text-muted-foreground">{t.label}</p><p className="mt-2 text-2xl font-semibold tabular-nums">{nf.format(t.count)}</p></button>)}</div><div className="flex justify-end"><a href="#penyesuaian" className={btn}>Catat penyesuaian stok <ArrowRight className="ml-2 size-4"/></a></div>{stocks}</>}
    {tab===2&&<><div className={box}><p className="mb-2 text-sm">Pilih listing dan SKU internal. ID kanal tidak dipakai sebagai seller SKU.</p><div className="flex flex-wrap gap-2"><select className="max-w-full rounded-md border bg-background p-2" value={mapping} onChange={e=>setMapping(e.target.value)}><option value="">Pilih listing</option>{data.mappings.map(m=><option key={m.id} value={m.id}>{name(m.accountId)} — {m.channelSku} ({m.variantAttributes})</option>)}</select>{selector}<button className={btn} disabled={busy||!selectedMapping||!adjustedVariant} onClick={()=>void act({action:"mapping",mappingId:mapping,variantId:variant})}>Simpan mapping</button></div>{selectedMapping&&<div className="mt-3 rounded-lg border bg-muted/25 p-3 text-sm"><p>Akun: {name(selectedMapping.accountId)} · Seller SKU: {selectedMapping.sellerSku??"Tidak tersedia"}</p><p>Mapping sebelumnya: {vname(selectedMapping.variantId)} → target: {adjustedVariant?.sku??"Pilih varian"}</p><p className="text-xs text-muted-foreground">Validasi struktur: akun dan varian demo tersedia. Kesesuaian produk tetap perlu diperiksa admin.</p></div>}</div><Table headers={["Foto","Akun","ID kanal","Seller SKU asli","SKU internal","Status"]} rows={data.mappings.map(m=>[<ProductPhoto key={m.id} value={m.variantAttributes}/>,name(m.accountId),m.channelSku,m.sellerSku??"—",vname(m.variantId),m.variantId?"Terpetakan":"Perlu peninjauan"])}/></>}
    {tab===4&&<>
      <form className={box+" space-y-5"} onSubmit={e=>{e.preventDefault();if(adjustedVariant&&!invalidQty&&!insufficient&&note.trim()&&!busy)void submitAdjustment(adjustedVariant);}}>
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">Mencatat Penyesuaian Stok</h2><p className="mt-1 text-sm text-muted-foreground">Barang masuk terverifikasi atau barang keluar dari gudang demo.</p></div><a href="#mutasi" className="inline-flex items-center gap-2 text-sm font-medium hover:underline">Riwayat mutasi <ArrowRight className="size-4"/></a></div>
        <div className="grid gap-4 md:grid-cols-[1.4fr_1fr_0.7fr]">
          <label className="grid gap-2 text-sm font-medium">SKU / varian<select aria-label="SKU / varian" disabled={busy} className="h-11 w-full rounded-lg border bg-background px-3" value={variant} onChange={e=>{setVariant(e.target.value);setReceipt(null);setAdjustError("");}}>{data.variants.map(v=><option key={v.id} value={v.id}>{v.sku}</option>)}</select></label>
          <label className="grid gap-2 text-sm font-medium">Jenis perubahan<select disabled={busy} className="h-11 rounded-lg border bg-background px-3" value={direction} onChange={e=>setDirection(e.target.value as "IN"|"OUT")}><option value="IN">Barang masuk (+)</option><option value="OUT">Barang keluar (−)</option></select></label>
          <label className="grid gap-2 text-sm font-medium">Jumlah<input aria-label="Jumlah penyesuaian" disabled={busy} className="h-11 rounded-lg border bg-background px-3" type="number" min={1} max={10000} value={adjustQty} onChange={e=>setAdjustQty(Number(e.target.value))}/></label>
        </div>
        <label className="grid gap-2 text-sm font-medium">Alasan penyesuaian<textarea disabled={busy} aria-label="Alasan penyesuaian" placeholder="Contoh: Barang diterima dan diperiksa di gudang" rows={2} maxLength={250} className="rounded-lg border bg-background p-3" value={note} onChange={e=>setNote(e.target.value)}/></label>
        {adjustedVariant&&<div className="rounded-xl border bg-muted/25 p-4 space-y-4">
          <div className="flex items-center gap-3"><ProductPhoto value={adjustedVariant.sku}/><div><p className="font-semibold">{adjustedVariant.sku}</p><p className="text-sm text-muted-foreground">{adjustedVariant.masterProduct.name}</p></div></div>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">{[["Saldo terkini",adjustedVariant.stock+" unit"],["Versi data",adjustedVariant.version],["Bisa dijual",Math.max(0,adjustedVariant.stock-adjustedVariant.safetyStock)+" unit"],["Perkiraan saldo",invalidQty||insufficient?"Tidak valid":adjustmentPreview+" unit"]].map(([label,value])=><div key={label}><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{value}</p></div>)}</div>
          <p className="text-xs text-muted-foreground">Stok pengaman: {adjustedVariant.safetyStock} unit. Perkiraan belum tersimpan; saldo dan versi akan divalidasi kembali oleh database.</p>
        </div>}
        {insufficient&&<p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">Stok tersedia tidak mencukupi. Stok pengaman tidak boleh digunakan.</p>}
        {adjustError&&<p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{adjustError}</p>}
        <div className="flex flex-wrap items-center gap-3"><button type="submit" className={btn} disabled={busy||!adjustedVariant||!note.trim()||invalidQty||insufficient}>{busy?"Menyimpan…":"Simpan penyesuaian"}</button><p className="text-xs text-muted-foreground">Validasi konflik versi dan kecukupan stok.</p></div>
      </form>
      {receipt&&<section aria-label="Bukti penyesuaian" className={box+" space-y-4"}>
        <div className="flex gap-2 items-center"><CheckCircle2 className="size-5 text-emerald-600"/><h2 className="font-semibold">{receipt.duplicate?"Permintaan sudah tercatat; tidak ada mutasi baru":"Penyesuaian tersimpan"}</h2></div>
        <p className="text-sm text-muted-foreground">{receipt.sku} — {receipt.note}. {receipt.duplicate?"Saldo terkini saat permintaan ulang.":"Saldo dan versi aktual dari transaksi PostgreSQL."}</p>
        <div className="grid gap-3 sm:grid-cols-2"><div className="rounded-lg border p-4"><p className="text-xs text-muted-foreground">Saldo sebelum → sesudah</p><p className="mt-1 text-xl font-semibold tabular-nums">{receipt.before.stock} → {receipt.after.stock}</p></div><div className="rounded-lg border p-4"><p className="text-xs text-muted-foreground">Versi sebelum → sesudah</p><p className="mt-1 text-xl font-semibold tabular-nums">{receipt.before.version} → {receipt.after.version}</p></div></div>
        <p className="break-all text-xs text-muted-foreground">Referensi: {receipt.referenceId}</p><a href="#mutasi" className="text-sm font-medium hover:underline">Lihat riwayat mutasi →</a>
      </section>}
      <section className={box+" space-y-3"}><h2 className="font-semibold">Stok pengaman</h2><p className="text-sm text-muted-foreground">Mengatur jumlah yang disisihkan dari stok tersedia tanpa mengurangi saldo fisik. Gunakan SKU dan alasan pada formulir di atas.</p><div className="flex flex-wrap items-end gap-3"><label className="grid gap-1 text-sm">Stok pengaman<input type="number" min={0} max={adjustedVariant?.stock??0} value={safety} onChange={e=>setSafety(Number(e.target.value))} className="h-10 w-32 rounded-md border bg-background p-2"/></label><button className={btn} disabled={busy||!adjustedVariant||!note.trim()||!Number.isSafeInteger(safety)||safety<0||safety>adjustedVariant.stock} onClick={()=>{setReceipt(null);setAdjustError("");void act({action:"safety_stock",variantId:variant,value:safety,note,requestId:crypto.randomUUID()});}}>Simpan stok pengaman</button></div></section>
    </>}
    {tab===5&&<>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[{label:"Pesanan terbaru",value:data.orders.length,icon:ShoppingBag},{label:"Siap dikirim",value:allocatedOrders,icon:Truck},{label:"Dalam pengiriman",value:data.orders.filter(o=>o.status==="IN_TRANSIT").length,icon:Package},{label:"Retur diajukan",value:data.orders.filter(o=>o.status==="RETURN_REQUESTED").length,icon:Activity}].map(({label,value,icon:Icon})=><div key={label} className={box}><div className="flex justify-between gap-2 text-sm text-muted-foreground">{label}<Icon className="size-4 shrink-0"/></div><p className="mt-2 text-2xl font-semibold tabular-nums">{nf.format(value)}</p></div>)}</div>
      <section className={box + " space-y-4"}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="font-semibold">Buat pesanan simulasi</h2><p className="mt-1 max-w-2xl text-sm text-muted-foreground">Jalankan U03: satu pesanan 10 unit, dengan stok awal fixture 240. Percobaan membuat SKU pengujian tersendiri dan menyimpan bukti; stok master dan akun marketplace asli tidak digunakan.</p></div>
          <a href="#simulasi" className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition hover:bg-muted">Skenario lainnya <ArrowRight className="size-4" /></a>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid w-full gap-1.5 text-sm font-medium sm:w-52">Platform pesanan simulasi
            <select className="h-10 rounded-lg border bg-background px-3" value={platform} onChange={e=>setPlatform(e.target.value)} disabled={busy}>
              <option value="SHOPEE">Shopee</option><option value="TIKTOK_SHOP">TikTok Shop</option>
            </select>
          </label>
          <button type="button" className={btn} disabled={busy} onClick={()=>void act({action:"run",scenario:"U03",count:5,platform})}>{busy?"Menjalankan…":"Buat pesanan simulasi"}</button>
        </div>
        {!data.orders.length&&<p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">Belum ada pesanan. Buat pesanan simulasi untuk melihat hasilnya di tabel di bawah ini.</p>}
      </section>
      <section className={box+" space-y-4"}>
        <h2 className="font-semibold">Pesanan pada SKU master demo</h2>
        <p className="text-sm text-muted-foreground">Satu saldo pusat melayani semua akun. Jumlah di marketplace tidak dijumlahkan menjadi stok fisik. Pesanan dengan stok tidak cukup dicatat sebagai ditolak lokal.</p>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <label className="grid gap-1 text-sm">SKU internal{selector}</label>
          <label className="grid gap-1 text-sm">Akun utama<select className="rounded-md border p-2" value={account} onChange={e=>setAccount(e.target.value)}><option value="">Pilih akun</option>{eligibleAccounts.map(a=><option key={a.id} value={a.id}>{a.platform==="TIKTOK_SHOP"?"TikTok Shop":"Shopee"} — {a.label}</option>)}</select></label>
          <label className="grid gap-1 text-sm">Akun kedua (opsional)<select className="rounded-md border p-2" value={alternate} onChange={e=>setAlternate(e.target.value)}><option value="">Gunakan akun utama</option>{eligibleAccounts.filter(a=>a.id!==account).map(a=><option key={a.id} value={a.id}>{a.platform==="TIKTOK_SHOP"?"TikTok Shop":"Shopee"} — {a.label}</option>)}</select></label>
          <label className="grid gap-1 text-sm">Jumlah unit per pesanan<input type="number" min={1} max={10000} className="rounded-md border p-2" value={qty} onChange={e=>setQty(Number(e.target.value))}/></label>
          <label className="grid gap-1 text-sm">Permintaan serentak<select className="rounded-md border p-2" value={orderCount} onChange={e=>setOrderCount(Number(e.target.value))}>{[1,2,5,10].map(n=><option key={n} value={n}>{n} pesanan</option>)}</select></label>
        </div>
        <div className="flex items-center gap-3 rounded-xl border bg-muted/20 p-3"><ProductPhoto value={vname(variant)}/><div><p className="text-sm font-medium">{vname(variant)}</p><p className="text-sm text-muted-foreground">Saldo tersedia: <strong className="text-foreground">{Math.max(0,(data.variants.find(v=>v.id===variant)?.stock??0)-(data.variants.find(v=>v.id===variant)?.safetyStock??0))} unit</strong></p></div></div>
        <button className={btn} disabled={busy||!eligibleAccounts.some(a=>a.id===account)||!!alternate&&!eligibleAccounts.some(a=>a.id===alternate)||!Number.isSafeInteger(qty)||qty<1||qty>10000} onClick={()=>void act({action:"order_create",variantId:variant,accountId:account,alternateAccountId:alternate,qty,count:orderCount,requestId:crypto.randomUUID()})}>Kirim pesanan simulasi</button>
      </section>
      <Table toolbar={<><div className="flex gap-4 overflow-x-auto" aria-label="Filter status pesanan">{orderTabs.map(t=><button key={t.id} type="button" aria-pressed={orderStatus===t.id} onClick={()=>setOrderStatus(t.id)} className={"shrink-0 border-b-2 px-1 pb-3 text-sm font-medium "+(orderStatus===t.id?"border-primary text-foreground":"border-transparent text-muted-foreground hover:text-foreground")}>{t.label} <span className="ml-1 text-xs text-muted-foreground">{platformOrders.filter(o=>t.id==="ALL"||o.status===t.id).length}</span></button>)}</div><div className="flex flex-wrap items-center gap-2 border-t py-3"><label className="text-sm font-medium" htmlFor="research-order-platform">Marketplace</label><select id="research-order-platform" value={orderPlatform} onChange={e=>setOrderPlatform(e.target.value)} className="h-10 rounded-lg border border-input bg-background px-3 text-sm"><option value="ALL">Semua marketplace</option><option value="SHOPEE">Shopee</option><option value="TIKTOK_SHOP">TikTok Shop</option></select></div></>} headers={["Order","Marketplace","Akun","Foto","SKU","Status order simulasi","Jumlah (unit)","Detail"]} rows={visibleOrders.map(o=>{const account=data.accounts.find(a=>a.id===o.accountId);return [o.orderNo,account?.platform==="TIKTOK_SHOP"?"TikTok Shop":account?.platform==="SHOPEE"?"Shopee":account?.platform??"—",name(o.accountId),<ProductPhoto key={o.id} value={o.items[0]?.variant?.sku??""}/>,o.items.map(i=>i.variant?.sku??i.channelSku).join(", "),o.status,o.items.reduce((s,i)=>s+i.qty,0),<button key={o.id} className="rounded-md border px-2 py-1 text-xs hover:bg-muted" onClick={()=>setSelectedOrderId(o.id)}>Lihat detail</button>];})}/>
      {selectedOrder&&<section className={box+" space-y-3"}><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Detail pesanan: {selectedOrder.orderNo}</h2><span className="text-sm font-medium">{selectedOrder.status}</span></div>
        <div className="flex flex-wrap gap-2">{([{event:"REPLAY",label:"Ulangi webhook alokasi",allowed:true},{event:"SHIP",label:"Tandai dikirim",allowed:selectedOrder.status==="AWAITING_SHIPMENT"},{event:"CANCEL",label:"Batalkan pesanan",allowed:["AWAITING_SHIPMENT","CANCELLED"].includes(selectedOrder.status)},{event:"RETURN_REQUEST",label:"Ajukan retur",allowed:["IN_TRANSIT","RETURN_REQUESTED"].includes(selectedOrder.status)},{event:"RETURN_RECEIVE",label:"Verifikasi retur diterima & layak jual",allowed:["RETURN_REQUESTED","RETURNED"].includes(selectedOrder.status)}]).map(item=><button key={item.event} className={btn} disabled={busy||!item.allowed} onClick={()=>{if(item.event==="RETURN_RECEIVE"&&!window.confirm("Barang demo benar-benar disimulasikan diterima dan layak dijual?"))return;void act({action:"order_event",orderId:selectedOrder.id,event:item.event,confirm:item.event==="RETURN_RECEIVE"});}}>{item.label}</button>)}</div>
        <h3 className="font-medium text-sm">Mutasi terkait pesanan (maks. 200 mutasi terbaru)</h3>
        <Table headers={["Alasan","Saldo sebelum","Mutasi","Saldo sesudah","Referensi"]} rows={selectedLedger.map(l=>[l.reason,l.stockAfter-l.changeQty,l.changeQty,l.stockAfter,l.referenceId])}/>
        <h3 className="font-medium text-sm">Pekerjaan sinkronisasi SKU terkait</h3>
        <p className="text-xs text-muted-foreground">Pekerjaan dapat dipakai bersama oleh beberapa pesanan pada SKU yang sama.</p>
        <Table headers={["Akun","Target","Status","Retry"]} rows={selectedJobs.map(j=>[name(j.accountId),j.newSellable,j.status,j.retryCount])}/>
      </section>}
      <p className="text-xs text-muted-foreground">Menampilkan hingga 150 pesanan simulasi terakhir. Hasil konsistensi stok tercatat terpisah di Hasil Evaluasi Penelitian.</p>
    </>}
    {tab===6&&<><div className={box+" flex flex-wrap items-end gap-3"}><label className="grid gap-1 text-sm">SKU / varian{selector}</label><label className="grid gap-1 text-sm">Akun marketplace<select className="rounded-md border bg-background p-2" value={reconcileAccount} onChange={e=>setReconcileAccount(e.target.value)}><option value="ALL">Semua akun</option>{data.accounts.map(a=><option key={a.id} value={a.id}>{a.label}</option>)}</select></label><button className={btn} disabled={busy} onClick={()=>void act({action:"reconcile",variantId:variant})}>Rekonsiliasi semua akun mock SKU ini</button></div>{discrepancies}<p className="text-sm text-muted-foreground">Waktu merupakan pembaruan baris mapping, bukan bukti pemeriksaan API. Snapshot cocok tidak membuktikan readback API resmi.</p></>}
    {tab===7&&<><div className={box+" flex flex-wrap items-center gap-2"}>{selector}<button className={btn} disabled={busy} onClick={()=>void act({action:"sync_mock",variantId:variant})}>Proses outbox & sinkronisasi mock</button></div><p className="text-sm">SUCCESS berarti mock berhasil dikirim, bukan bukti marketplace terverifikasi.</p><Table headers={["Job","Akun tujuan","SKU","Target","Status pengiriman","Retry","Pembaruan","Kesalahan terakhir"]} rows={data.jobs.map(j=>[j.id,name(j.accountId),vname(j.variantId),j.newSellable,j.status,j.retryCount,new Date(j.updatedAt).toLocaleString("id-ID"),j.lastError??"—"])}/></>}
    {tab===8&&<Table headers={["Referensi","Varian","Alasan","Catatan","Sebelum","Mutasi","Sesudah","Akun / user","Waktu"]} rows={data.ledger.map(l=>[l.referenceId??l.id,vname(l.variantId),l.reason,l.note??"—",l.stockAfter-l.changeQty,l.changeQty,l.stockAfter,(l.accountId?name(l.accountId):l.userId??"Sistem"),new Date(l.createdAt).toLocaleString("id-ID")])}/>}
    {tab===9&&<Table headers={["Platform","Akun","Status otorisasi","Izin dan batasan"]} rows={data.accounts.map(a=>[a.platform,a.label,"Tidak diotorisasi — simulasi","Mock lokal; API asli dan akses stok asli tidak tersedia"])}/>}
    {tab===10&&<div className={box+" space-y-3"}><p className="text-sm">Setiap percobaan membuat fixture baru. Bukti lama dipertahankan. U13 membaca ulang snapshot mock; API marketplace resmi tidak diuji.</p><div className="flex flex-wrap gap-2"><select className="rounded-md border bg-background p-2" value={scenario} onChange={e=>setScenario(e.target.value as ScenarioId)}>{scenarios.map(([id,label])=><option key={id} value={id}>{id} — {label}</option>)}</select>{scenario==="U05"&&<select className="rounded-md border bg-background p-2" value={count} onChange={e=>setCount(Number(e.target.value))}><option value={5}>5 pesanan</option><option value={10}>10 pesanan</option></select>}{scenario==="U03"&&<select className="rounded-md border bg-background p-2" value={platform} onChange={e=>setPlatform(e.target.value)}><option value="SHOPEE">Shopee</option><option value="TIKTOK_SHOP">TikTok Shop</option></select>}<button className={btn} disabled={busy} onClick={()=>void act({action:"run",scenario,count,platform})}>{busy?"Menjalankan…":"Jalankan skenario"}</button></div><button className="rounded-md border p-2 text-sm" disabled={busy} onClick={()=>{if(window.confirm("Reset hanya contoh stok 240/999/8888? Bukti pengujian tetap disimpan."))void act({action:"reset",confirm:true});}}>Reset contoh observasi</button><div className="flex flex-wrap gap-2"><button className={btn} disabled={busy} onClick={()=>void runBatch(true)}>Jalankan Semua Pengujian</button><button className="rounded-md border p-2 text-sm" disabled={busy} onClick={()=>void runBatch(false)}>Ulangi Pengujian 10×</button>{batchProgress&&<button className="rounded-md border p-2 text-sm" onClick={()=>{stopBatch.current=true;}}>Hentikan setelah percobaan ini</button>}</div>{batchProgress&&<p role="status" className="text-sm">{batchProgress}</p>}</div>}
    {tab===11&&<><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[["Jumlah percobaan",data.runs.length],["Lulus",pass],["Gagal/parsial",incomplete],["Skenario belum diuji",scenarios.filter(([id])=>!data.runs.some(r=>r.scenario===id&&r.status!=="NOT_TESTED")).length]].map(([label,value])=><div className={box} key={label}><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-semibold">{value}</p></div>)}</div><div className="grid gap-3 sm:grid-cols-3">{evaluation.map(([label,n])=><div className={box} key={label}><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-xl font-semibold">{n}</p></div>)}</div><div className={box+" space-y-3"}><h2 className="font-semibold">Selisih absolut pasangan mock sebelum dan sesudah</h2>{validBefore.length?<><p className="text-xs text-muted-foreground">Agregat {validBefore.length} percobaan dengan snapshot berpasangan; bukan sampel lapangan.</p>{[["Sebelum",before],["Sesudah",after]].map(([label,val])=><div key={label} className="space-y-1"><div className="flex justify-between text-sm"><span>{label}</span><strong>{val} unit</strong></div><div className="h-4 overflow-hidden rounded bg-muted"><div className="h-full rounded bg-primary" style={{width:(Number(val)/Math.max(before,after,1)*100)+"%"}}/></div></div>)}</>:<p className="text-sm">Belum ada percobaan snapshot berpasangan.</p>}</div></>}
    {(tab===10||tab===11)&&<><div className="flex items-center justify-between"><h2 className="font-semibold">Bukti percobaan tersimpan</h2><button className={btn} disabled={!data.runs.length} onClick={()=>csv(data.runs)}>Ekspor CSV</button></div><Table headers={["Skenario","Waktu","Awal","Version awal","Ekspektasi","Aktual","Akhir","Version akhir","Status","Durasi","Referensi"]} rows={data.runs.map(r=>[r.scenario,new Date(r.timestamp).toLocaleString("id-ID"),r.initial,r.initialVersion??"—",r.expected,<details key={r.id}><summary>Lihat hasil</summary><pre className="whitespace-pre-wrap text-xs">{r.actual}</pre><p className="text-xs">Commit: {r.commit??"Tidak tercatat (versi lama)"}</p>{r.ledger&&<pre className="whitespace-pre-wrap text-xs">{JSON.stringify(r.ledger,null,2)}</pre>}</details>,r.final??"—",r.finalVersion??"—",r.status,r.durationMs+" ms",r.id])}/><p className="text-sm text-muted-foreground">PASS hanya untuk cakupan simulasi; PARTIAL berarti pengujian belum lengkap. Metrik dihitung dari percobaan tersimpan yang mempunyai data; UAT dan evaluasi live belum tersedia.</p></>}
        {tab===12&&<><div className={box}><p className="text-sm">Notifikasi dihitung dari stok tersedia (saldo pusat dikurangi pengaman) terhadap batas minimum varian atau produk. {lowVariants.length} varian perlu ditinjau.</p></div><Table headers={["SKU","Produk","Stok tersedia","Batas minimum","Status"]} rows={lowVariants.map(v=>[v.sku,v.masterProduct.name,Math.max(0,v.stock-v.safetyStock),v.minStock??v.masterProduct.threshold,Math.max(0,v.stock-v.safetyStock)===0?"Habis":"Stok rendah"])}/></>}
        {tab===13&&<section className={box+" space-y-4"}><h2 className="font-semibold">Lingkungan demo penelitian</h2><p className="text-sm">Satu gudang pusat, 8 akun simulasi, database khusus penelitian. Tidak ada kredensial marketplace asli.</p><button className={btn} disabled={busy} onClick={()=>void act({action:"demo_labels"})}>Selaraskan nama akun penelitian</button><div className="border-t pt-4"><h3 className="font-medium">Reset data demo (contoh observasi)</h3><p className="text-sm text-muted-foreground">Mengembalikan contoh 240/999/8888 saja melalui mutasi yang dicatat. Pesanan, fixture dan bukti penelitian tidak dihapus. Reset penuh membutuhkan backup dan prosedur terpisah.</p><button className="mt-2 rounded-md border p-2 text-sm" disabled={busy} onClick={()=>{if(window.confirm("Reset hanya contoh observasi? Bukti pengujian tetap disimpan."))void act({action:"reset",confirm:true});}}>Reset Data Demo — contoh observasi</button></div></section>}
      </div>
    </div>
  </main>;
}
