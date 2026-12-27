"use client";

import { useState, useEffect, useCallback } from "react";
import { ArrowRight, FlaskConical, Package, Store, ClipboardCheck, AlertTriangle, CheckCircle2, Activity, Search, ChevronLeft, ChevronRight } from "lucide-react";
import { researchSections, useResearchTab } from "@/lib/research/navigation";
import { authFetch } from "@/lib/utils/api-client";
import { scenarios, type Evidence, type ScenarioId, type ResearchMetrics } from "@/lib/research/scenarios";

type Variant = { id: string; sku: string; name: string; stock: number; safetyStock: number; version: number; masterProduct: { name: string } };
type Mapping = { id: string; variantId: string | null; accountId: string; sellerSku: string | null; channelSku: string; platformStock: number | null; variantAttributes: string };
type Data = { variants: Variant[]; accounts: {id:string; platform:string; label:string}[]; mappings: Mapping[]; orders: {id:string; orderNo:string; status:string; accountId:string; items:{qty:number;channelSku:string}[]}[]; ledger: {id:string;variantId:string;reason:string;changeQty:number;stockAfter:number;referenceId:string|null;userId:string|null;accountId:string|null;createdAt:string}[]; jobs:{id:string;variantId:string;accountId:string;status:string;retryCount:number;newSellable:number}[]; runs: Evidence[] };
const box = "rounded-xl border bg-card p-4 shadow-sm sm:p-5";
const btn = "rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";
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
  NOT_TESTED: "bg-muted text-muted-foreground",
};
function csv(runs: Evidence[]) {
  const cols: (keyof Evidence)[] = ["id","scenario","kind","initial","input","expected","actual","final","status","durationMs","references","timestamp","metrics"];
  const quote = (x:unknown) => '"' + String(Array.isArray(x) ? x.join("; ") : typeof x==="object"&&x!==null?JSON.stringify(x):x ?? "").replace(/"/g, '""').replace(/^[=+@-]/, "'$&") + '"';
  const blob = new Blob(["\ufeff" + [cols.join(","),...runs.map(r=>cols.map(c=>quote(r[c])).join(","))].join("\r\n")],{type:"text/csv;charset=utf-8;"});
  const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = "maxius-bukti-simulasi.csv"; a.click(); URL.revokeObjectURL(url);
}
function Table({ headers, rows }: { headers: string[]; rows: React.ReactNode[][] }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const size = 10;
  const term = query.trim().toLocaleLowerCase("id-ID");
  const filtered = term ? rows.filter(row => row.some(cell =>
    (typeof cell === "string" || typeof cell === "number") && String(cell).toLocaleLowerCase("id-ID").includes(term)
  )) : rows;
  const totalPages = Math.max(1, Math.ceil(filtered.length / size));
  const current = Math.min(page, totalPages - 1);
  const visible = filtered.slice(current * size, (current + 1) * size);
  return <div className="min-w-0 overflow-hidden rounded-xl border bg-card shadow-sm">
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
        <tbody>{visible.map((r,i) => <tr key={current * size + i} className="border-t transition-colors hover:bg-muted/30">{r.map((c,j) => <td key={j} className="max-w-80 break-words px-4 py-3.5 align-top tabular-nums">{typeof c === "string" && Object.hasOwn(statusStyles, c) ? <span className={"inline-block whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium " + statusStyles[c]}>{c}</span> : c}</td>)}</tr>)}</tbody>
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
  const [data,setData]=useState<Data|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[variant,setVariant]=useState("research-product-0-M"),[qty,setQty]=useState(10),[direction,setDirection]=useState("IN"),[mapping,setMapping]=useState(""),[scenario,setScenario]=useState<ScenarioId>("U01"),[count,setCount]=useState(5),[platform,setPlatform]=useState("SHOPEE");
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
  async function act(body:Record<string,unknown>){setBusy(true);setMessage("");try{const r=await authFetch("/api/research",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw new Error(d.error??d.reason??"Operasi gagal");setMessage(d.status?"Hasil "+d.scenario+": "+d.status:"Operasi demo berhasil.");await load();}catch(e){setMessage(e instanceof Error?e.message:"Operasi gagal.");}finally{setBusy(false);}}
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
  const stocks=<Table headers={["SKU internal","Produk","Aktual","Pengaman","Tersedia","Version","Status stok"]} rows={data.variants.map(v=>[v.sku,v.masterProduct.name,v.stock,v.safetyStock,Math.max(0,v.stock-v.safetyStock),v.version,v.stock-v.safetyStock<=20?"Stok rendah":"Normal"])}/>;
  const discrepancies=<Table headers={["SKU","Akun","Tersedia","Stok mock","Selisih","Status snapshot"]} rows={pairs.map(({m,v,diff})=>[v.sku,name(m.accountId),Math.max(0,v.stock-v.safetyStock),m.platformStock,diff,diff===0?"Sesuai snapshot":"Tidak sesuai"])}/>;
  const section = researchSections[tab];
  const pass = data.runs.filter(r => r.status === "PASS").length;
  const incomplete = data.runs.filter(r => r.status === "FAIL" || r.status === "PARTIAL").length;
  const consistency = pairs.length ? good / pairs.length * 100 : 0;
  const mapped = data.mappings.filter(m => m.variantId !== null).length;
  const accountsShopee = data.accounts.filter(a => a.platform === "SHOPEE").length;
  const accountsTikTok = data.accounts.filter(a => a.platform === "TIKTOK_SHOP").length;
  const stats = [
    { label: "Varian sintetis", value: nf.format(data.variants.length), detail: "SKU internal", icon: Package },
    { label: "Akun simulasi", value: nf.format(data.accounts.length), detail: accountsShopee + " Shopee · " + accountsTikTok + " TikTok", icon: Store },
    { label: "Selisih snapshot", value: nf.format(currentDiff), detail: "Total selisih absolut pasangan valid", icon: AlertTriangle },
    { label: "Kesesuaian snapshot", value: pairs.length ? consistency.toFixed(1).replace(".", ",") + "%" : "—", detail: good + " dari " + pairs.length + " pasangan valid", icon: ClipboardCheck },
  ];
  return <main className="min-h-full bg-muted/25">
    <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-6 sm:px-6 lg:px-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium text-muted-foreground">{section.group} <span aria-hidden="true">/</span> Maxspeed</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{section.title}</h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">{section.description}</p>
        </div>
        <span className="inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"><FlaskConical className="size-3.5" /> Mode simulasi</span>
      </div>
      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs leading-relaxed text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <p>Data sintetis; tidak ada koneksi marketplace asli. Hasil bukan bukti pengujian live.</p>
      </div>
      {message && <p role="status" className="rounded-lg border bg-card p-3 text-sm shadow-sm">{message}</p>}
      <div key={section.id} className="min-w-0 space-y-5">
        {tab === 0 && <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {stats.map(({ label, value, detail, icon: Icon }) => <div key={label} className={box}>
              <div className="flex items-center justify-between gap-2"><p className="text-sm font-medium text-muted-foreground">{label}</p><span className="rounded-lg bg-muted p-2 text-foreground"><Icon className="size-4" /></span></div>
              <p className="mt-3 text-3xl font-semibold tracking-tight tabular-nums">{value}</p>
              <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
            </div>)}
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
    {(tab===1||tab===3)&&stocks}
    {tab===2&&<><div className={box}><p className="mb-2 text-sm">Pilih listing dan SKU internal. ID kanal tidak dipakai sebagai seller SKU.</p><div className="flex flex-wrap gap-2"><select className="max-w-full rounded-md border bg-background p-2" value={mapping} onChange={e=>setMapping(e.target.value)}><option value="">Pilih listing</option>{data.mappings.map(m=><option key={m.id} value={m.id}>{name(m.accountId)} — {m.channelSku} ({m.variantAttributes})</option>)}</select>{selector}<button className={btn} disabled={busy||!mapping} onClick={()=>void act({action:"mapping",mappingId:mapping,variantId:variant})}>Simpan mapping</button></div></div><Table headers={["Akun","ID kanal","Seller SKU asli","SKU internal","Status"]} rows={data.mappings.map(m=>[name(m.accountId),m.channelSku,m.sellerSku??"—",vname(m.variantId),m.variantId?"Terpetakan":"Perlu peninjauan"])}/></>}
    {tab===4&&<div className={box}><div className="flex flex-wrap gap-2">{selector}<select className="rounded-md border bg-background p-2" value={direction} onChange={e=>setDirection(e.target.value)}><option value="IN">Barang masuk</option><option value="OUT">Barang keluar</option></select><input aria-label="Jumlah unit" className="w-28 rounded-md border bg-background p-2" type="number" min={1} max={10000} value={qty} onChange={e=>setQty(Number(e.target.value))}/><button className={btn} disabled={busy} onClick={()=>void act({action:"adjust",variantId:variant,qty,direction,requestId:crypto.randomUUID()})}>Catat mutasi</button></div></div>}
    {tab===5&&<>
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
      <Table headers={["Order","Marketplace","Akun","Status order simulasi","Jumlah (unit)"]} rows={data.orders.map(o=>{const account=data.accounts.find(a=>a.id===o.accountId);return [o.orderNo,account?.platform==="TIKTOK_SHOP"?"TikTok Shop":account?.platform==="SHOPEE"?"Shopee":account?.platform??"—",name(o.accountId),o.status,o.items.reduce((s,i)=>s+i.qty,0)];})}/>
      <p className="text-xs text-muted-foreground">Menampilkan hingga 150 pesanan simulasi terakhir. Hasil konsistensi stok tercatat terpisah di Hasil Evaluasi Penelitian.</p>
    </>}
    {tab===6&&<><div className="flex flex-wrap gap-2">{selector}<button className={btn} disabled={busy} onClick={()=>void act({action:"reconcile",variantId:variant})}>Rekonsiliasi snapshot mock</button></div>{discrepancies}<p className="text-sm text-muted-foreground">Snapshot cocok tidak membuktikan readback API resmi.</p></>}
    {tab===7&&<><p className="text-sm">SUCCESS berarti mock berhasil dikirim, bukan bukti marketplace terverifikasi.</p><Table headers={["Job","Akun","Target","Status pengiriman","Retry"]} rows={data.jobs.map(j=>[j.id,name(j.accountId),j.newSellable,j.status,j.retryCount])}/></>}
    {tab===8&&<Table headers={["Referensi","Varian","Alasan","Sebelum","Mutasi","Sesudah","Akun / user","Waktu"]} rows={data.ledger.map(l=>[l.referenceId??l.id,vname(l.variantId),l.reason,l.stockAfter-l.changeQty,l.changeQty,l.stockAfter,(l.accountId?name(l.accountId):l.userId??"Sistem"),new Date(l.createdAt).toLocaleString("id-ID")])}/>}
    {tab===9&&<Table headers={["Platform","Akun","Koneksi"]} rows={data.accounts.map(a=>[a.platform,a.label,"Simulasi — tanpa kredensial"])}/>}
    {tab===10&&<div className={box+" space-y-3"}><p className="text-sm">Setiap percobaan membuat fixture baru. Bukti lama dipertahankan. U13 tidak diuji live.</p><div className="flex flex-wrap gap-2"><select className="rounded-md border bg-background p-2" value={scenario} onChange={e=>setScenario(e.target.value as ScenarioId)}>{scenarios.map(([id,label])=><option key={id} value={id}>{id} — {label}</option>)}</select>{scenario==="U05"&&<select className="rounded-md border bg-background p-2" value={count} onChange={e=>setCount(Number(e.target.value))}><option value={5}>5 pesanan</option><option value={10}>10 pesanan</option></select>}{scenario==="U03"&&<select className="rounded-md border bg-background p-2" value={platform} onChange={e=>setPlatform(e.target.value)}><option value="SHOPEE">Shopee</option><option value="TIKTOK_SHOP">TikTok Shop</option></select>}<button className={btn} disabled={busy} onClick={()=>void act({action:"run",scenario,count,platform})}>{busy?"Menjalankan…":"Jalankan skenario"}</button></div><button className="rounded-md border p-2 text-sm" disabled={busy} onClick={()=>{if(window.confirm("Reset hanya contoh stok 240/999/8888? Bukti pengujian tetap disimpan."))void act({action:"reset",confirm:true});}}>Reset contoh observasi</button></div>}
    {tab===11&&<><div className="grid gap-3 sm:grid-cols-3">{evaluation.map(([label,n])=><div className={box} key={label}><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-xl font-semibold">{n}</p></div>)}</div><div className={box+" space-y-3"}><h2 className="font-semibold">Selisih absolut pasangan mock sebelum dan sesudah</h2>{validBefore.length?<><p className="text-xs text-muted-foreground">Agregat {validBefore.length} percobaan dengan snapshot berpasangan; bukan sampel lapangan.</p>{[["Sebelum",before],["Sesudah",after]].map(([label,val])=><div key={label} className="space-y-1"><div className="flex justify-between text-sm"><span>{label}</span><strong>{val} unit</strong></div><div className="h-4 overflow-hidden rounded bg-muted"><div className="h-full rounded bg-primary" style={{width:(Number(val)/Math.max(before,after,1)*100)+"%"}}/></div></div>)}</>:<p className="text-sm">Belum ada percobaan snapshot berpasangan.</p>}</div></>}
    {(tab===10||tab===11)&&<><div className="flex items-center justify-between"><h2 className="font-semibold">Bukti percobaan tersimpan</h2><button className={btn} disabled={!data.runs.length} onClick={()=>csv(data.runs)}>Ekspor CSV</button></div><Table headers={["Skenario","Awal","Ekspektasi","Aktual","Akhir","Status","Durasi","Referensi"]} rows={data.runs.map(r=>[r.scenario,r.initial,r.expected,<details key={r.id}><summary>Lihat hasil</summary><pre className="whitespace-pre-wrap text-xs">{r.actual}</pre></details>,r.final??"—",r.status,r.durationMs+" ms",r.id])}/><p className="text-sm text-muted-foreground">PASS hanya untuk cakupan simulasi; PARTIAL berarti pengujian belum lengkap. Metrik dihitung dari percobaan tersimpan yang mempunyai data; UAT dan evaluasi live belum tersedia.</p></>}
      </div>
    </div>
  </main>;
}
