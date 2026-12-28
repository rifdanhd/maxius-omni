"use client";

import { useRef, useState } from "react";
import { ArrowRight, Check, ChevronDown, Layers, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { VariantThumbnail } from "@/components/ui/variant-thumbnail";
import { authFetch } from "@/lib/utils/api-client";
import { COLOR_OPTIONS, colorMeta, listingSku, normalizeSkuPart, SKU_PART, suggestListing, type SplitChoice } from "@/lib/services/central-sku-color.policy";

type Listing = { id: string; channelSku: string; store: string; platform: string; imageUrl: string | null; variantAttributes: string | null };
type Props = {
  source: { sku: string; stock: number; warehouseStock: number; safetyStock: number; mappings: Listing[] };
  preview: { productId: string; productName: string; baseSku: string; stores: unknown[]; productImageUrl: string | null };
  snapshot: string;
  onClose: () => void;
  onSaved: (result: {updated: number; split?: boolean}) => void;
};
const field = "min-w-0 w-full rounded-lg border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary";
const fmt = (n: number) => n.toLocaleString("id-ID");
const count = (v?: string) => v && /^\d+$/.test(v) ? Number(v) : -1;
const steps = ["Listing", "Stok fisik", "Konfirmasi"];

export function SkuSplitDialog({source, preview, snapshot, onSaved, onClose}: Props) {
  const [step,setStep] = useState(0);
  const [base,setBase] = useState(preview.baseSku || source.sku);
  const [choices,setChoices] = useState(()=>source.mappings.map(suggestListing));
  const [balances,setBalances] = useState<Record<string,{stock?:string; safety?:string}>>({});
  const [query,setQuery] = useState("");
  const [confirmed,setConfirmed] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const clean = base.trim().replace(/-+$/, "");
  const grouped = new Map<string, number[]>();
  const normalized = choices.map(c=>({...c,color:normalizeSkuPart(c.color)}));
  normalized.forEach((choice,index)=>{
    const key = listingSku(clean,choice);
    const indices = grouped.get(key) ?? [];
    indices.push(index);
    grouped.set(key,indices);
  });
  const overrides = normalized.filter((c,i)=>{
    const guess=suggestListing(source.mappings[i]);
    return c.color && (guess.color!==c.color || guess.segment!==c.segment);
  }).length;
  const missing = grouped.get("")?.length ?? 0;
  const groups = Array.from(grouped).sort(([a],[b])=>a.localeCompare(b,"id"));
  const amounts = groups.map(([sku])=>({sku,stock:count(balances[sku]?.stock),
    safety:source.safetyStock ? count(balances[sku]?.safety) : 0}));
  const assigned = amounts.reduce((n,a)=>n+Math.max(a.stock,0),0);
  const reserved = amounts.reduce((n,a)=>n+Math.max(a.safety,0),0);
  const left = source.stock-assigned;
  const issue = !base.trim() || !SKU_PART.test(clean) ? "Periksa kode dasar SKU." : source.stock !== source.warehouseStock ? "Saldo gudang berbeda. Cocokkan saldo di Inventori."
    : missing ? missing+" listing perlu warna atau ukuran. Buka bagian Perlu diperiksa."
    : groups.length<2 ? "Tentukan minimal dua varian yang berbeda."
    : groups.length>200 || choices.length>3000 ? "Maksimal 200 kelompok dan 3.000 listing."
    : step===0 ? ""
    : amounts.some(a=>a.stock<0 || a.safety<0) ? "Isi setiap jumlah. Ketik 0 jika kosong."
    : amounts.some(a=>a.safety>a.stock) ? "Cadangan tidak boleh melebihi stok varian."
    : left ? "Total harus sama dengan stok awal."
    : reserved!==source.safetyStock ? "Total cadangan harus sama dengan cadangan awal." : "";
  const filtered = groups.map(([sku,ids],index)=>({sku,index,ids,visible:ids.filter(i=>{
    const m=source.mappings[i];
    return [sku,m.store,m.channelSku,m.variantAttributes,normalized[i].segment].join(" ").toLowerCase().includes(query.trim().toLowerCase());
  })})).filter(g=>g.visible.length);
  function go(n:number) {
    setStep(n); setConfirmed(false); setError(""); setQuery("");
    panel.current?.scrollTo(0,0);
  }
  function edit(i:number,patch:Partial<SplitChoice>) {
    setChoices(old=>old.map((c,j)=>j===i?{...c,...patch}:c));
    setBalances({});
  }
  async function save() {
    if (!confirmed || issue || busy) return;
    setBusy(true); setError("");
    try {
      const res = await authFetch("/api/products/variant-skus",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:"split", confirmed, productId:preview.productId, snapshot, base:clean, choices:normalized, amounts})});
      const data = await res.json();
      if (!res.ok || data.updated!==groups.length) throw Error(data.error || "Periksa kembali saldo di katalog.");
      onSaved({updated:data.updated,split:true});
    } catch(e) { setError(e instanceof Error ? e.message : "Muat ulang katalog untuk memastikan hasil penyimpanan."); }
    finally { setBusy(false); }
  }
  return <DialogContent className="flex max-h-[94dvh] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl"
    onInteractOutside={e=>e.preventDefault()} onEscapeKeyDown={e=>{if(busy)e.preventDefault();}}>
    <header className="space-y-3 border-b px-4 py-4 sm:px-6">
      <DialogTitle className="flex items-center gap-2"><Layers size={19} className="text-primary"/> Pisahkan SKU Pusat</DialogTitle>
      <DialogDescription className="sr-only">Kelompokkan listing lalu masukkan stok hasil penghitungan gudang.</DialogDescription>
      <div className="flex items-center gap-3">
        <VariantThumbnail src={preview.productImageUrl} fallbackSrc={source.mappings[0]?.imageUrl} size={42}/>
        <div className="min-w-0"><p className="truncate text-sm font-semibold" title={preview.productName}>{preview.productName}</p>
        <p className="text-xs text-muted-foreground">{source.mappings.length} listing · {preview.stores.length} toko · {fmt(source.stock)} unit · {groups.length-Number(!!missing)} varian</p></div>
      </div>
      <ol className="grid grid-cols-3 gap-1">{steps.map((label,i)=><li key={label} aria-current={step===i?"step":undefined}
        className={"flex items-center gap-1 border-b-2 pb-2 text-xs font-medium "+(i<=step?"border-primary text-primary":"border-muted text-muted-foreground")}>
        {step>i?<Check size={14}/>:i+1} {label}</li>)}</ol>
    </header>
    <div ref={panel} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 sm:px-6">
      {overrides>0&&<p className="rounded-lg border border-amber-400/60 bg-amber-500/10 p-3 text-xs">{overrides} listing ditentukan manual. Periksa kembali warna, ukuran, dan isi paket sebelum menyimpan.</p>}
      {step===0 ? <>
        <div className="grid gap-2 sm:grid-cols-[1fr_2fr]">
          <label className="text-xs font-medium">Kode dasar<input className={field+" mt-1"} value={base} maxLength={160}
            onChange={e=>{setBase(e.target.value); setBalances({});}}/></label>
          <label className="text-xs font-medium">Cari listing<span className="relative mt-1 block"><Search className="absolute left-3 top-2.5 text-muted-foreground" size={16}/>
            <input type="search" className={field+" pl-9"} placeholder="Warna, ukuran, toko atau ID" value={query} onChange={e=>setQuery(e.target.value)}/></span></label>
        </div>
        <p className="text-xs text-muted-foreground">Buka kelompok untuk memeriksa listing. Perubahan warna atau ukuran memindahkan listing dan mengosongkan isian stok. SKU penjual tetap.</p>
        {!filtered.length && <p role="status">Listing tidak ditemukan.</p>}
        <datalist id="split-colors">{COLOR_OPTIONS.map(c=><option value={c.key} key={c.key}/>)}</datalist>
        {filtered.map(({sku,ids,visible})=>{
          const first=normalized[ids[0]];
          return <details key={sku} open={!sku || !!query || undefined} className="group rounded-xl border">
            <summary className="flex cursor-pointer list-none items-center gap-2 p-3 hover:bg-muted/40">
              <span className="size-4 shrink-0 rounded-full border" style={{background:colorMeta(first.color)?.swatch}}/>
              <span className="min-w-0 flex-1"><strong className="block truncate text-sm capitalize">{sku?first.color.replaceAll("-"," ")+" · "+first.segment:"Perlu diperiksa"}</strong>
                <span className="block break-all font-mono text-xs text-muted-foreground">{sku||"Lengkapi atribut"}</span></span>
              <span className="rounded-full bg-muted px-2 py-1 text-xs">{query?visible.length+"/":""}{ids.length} listing</span>
              <ChevronDown size={15} className="group-open:rotate-180"/>
            </summary>
            {visible.map(i=>{
              const m=source.mappings[i], known=suggestListing(m);
              return <div key={m.id} className="grid gap-2 border-t p-3 sm:grid-cols-[1fr_9rem_8rem] sm:items-center">
                <div className="flex min-w-0 items-center gap-2"><VariantThumbnail src={m.imageUrl} alt="" size={36}/>
                <div className="min-w-0 break-words text-xs"><b>{m.variantAttributes||"Atribut kosong"}</b><br/>{m.store} · {m.platform}
                <p className="break-all text-muted-foreground">{m.channelSku}</p></div></div>
                <div className="grid grid-cols-2 gap-2 sm:contents">
                  <input key={choices[i].color} className={field} aria-label={"Warna "+m.channelSku} list="split-colors" placeholder="Warna" maxLength={80}
                    defaultValue={choices[i].color} onBlur={e=>{const color=normalizeSkuPart(e.target.value);if(color!==choices[i].color)edit(i,{color});}}
                    onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/>
                  <select aria-label={"Ukuran "+m.channelSku} className={field} disabled={known.segment!=="unknown"} value={choices[i].segment}
                    onChange={e=>edit(i,{segment:e.target.value as SplitChoice["segment"]})}>
                    <option value="unknown">Ukuran</option><option value="anak">Anak</option><option value="dewasa">Dewasa</option>
                  </select>
                </div>
              </div>;
            })}
          </details>;
        })}
      </> : <>
        <p className="text-sm">{step===1?"Masukkan hasil hitung fisik untuk setiap SKU. Jangan menjumlahkan stok dari masing-masing toko.":"Periksa kembali. Varian lama akan diarsipkan. Listing dipindahkan dan stok baru masuk antrean sinkronisasi toko."}</p>
        {step===1 && <div className="sticky top-0 z-10 rounded-xl border bg-background p-3 text-sm shadow-sm" aria-live="polite">
          <div className="flex flex-wrap justify-between gap-1"><b>{fmt(assigned)} / {fmt(source.stock)} unit</b>
          <span className={left<0?"text-destructive":"text-primary"}>{left<0?"Lebih ":left?"Sisa ":"Sesuai "}{left!==0&&fmt(Math.abs(left))}</span></div>
          <progress className="mt-2 h-2 w-full accent-primary" max={source.stock||1} value={assigned}/>
          {source.safetyStock>0 && <p>Cadangan {reserved} / {source.safetyStock}</p>}
        </div>}
        {groups.map(([sku,ids],i)=><div key={sku} className="flex flex-wrap items-center gap-2 border-b py-2">
          <span className="min-w-0 flex-1 basis-36"><strong className="block break-all text-sm">{sku}</strong>
            <span className="text-xs capitalize text-muted-foreground">{normalized[ids[0]].segment} · {ids.length} listing</span></span>
          {step===1 ? (["stock","safety"] as const).map(k=>k==="safety"&&!source.safetyStock?null:
            <label key={k} className="w-24 text-xs">{k==="stock"?"Stok":"Cadangan"}<input aria-label={(k==="stock"?"Stok ":"Cadangan ")+sku}
              className={field+" mt-1"} inputMode="numeric" placeholder="—" value={balances[sku]?.[k]??""}
              onChange={e=>{const value=e.target.value;if(/^\d{0,10}$/.test(value))setBalances(old=>({...old,[sku]:{...old[sku],[k]:value}}));}}/></label>)
            : <span className="text-right text-sm">{fmt(amounts[i].stock)} unit{source.safetyStock>0&&<small className="block">Cadangan {amounts[i].safety}</small>}</span>}
        </div>)}
        {step===2&&<label className="flex items-start gap-3 rounded-xl bg-muted/60 p-3 text-sm">
          <input type="checkbox" className="mt-1 size-4 shrink-0" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>
          Saya sudah memeriksa {choices.length} listing, {groups.length} varian dan total {fmt(assigned)} unit. Saya setuju memindahkan stok dan menyinkronkannya ke toko.</label>}
      </>}
    </div>
    <footer className="space-y-2 border-t p-4 sm:px-6">
      {(issue||error)&&<p role="alert" className="text-xs text-destructive">{error||issue}</p>}
      <div className="flex items-center justify-between gap-2">
        {step===0?<Button variant="outline" onClick={onClose}>Batal</Button>:<Button variant="outline" disabled={busy} onClick={()=>go(step-1)}>Kembali</Button>}
        <Button disabled={!!issue||busy||(step===2&&!confirmed)} onClick={()=>step===2?void save():go(step+1)}>
          {busy?"Menyimpan…":step===0?"Bagi stok":step===1?"Tinjau":"Simpan pembagian"} <ArrowRight size={15}/></Button>
      </div>
    </footer>
  </DialogContent>;
}
