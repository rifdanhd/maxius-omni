"use client";

import { useEffect, useState } from "react";
import { VariantThumbnail } from "@/components/ui/variant-thumbnail";
import { Button } from "@/components/ui/button";
import { authFetch } from "@/lib/utils/api-client";
import { Eye, Link2, RefreshCw, Sparkles } from "lucide-react";

type Row = { accountId: string; accountLabel: string; platformProductId: string; channelSku: string; sellerSku: string | null; title: string | null; variantName: string | null; imageUrl: string | null; stock: number; bucket: "exact" | "suggested" | "review" | "new"; score: number; candidate: { variant: string | null; id: string; sku: string; name: string; imageUrl: string | null; stock: number } | null };
type Preview = { rows: Row[]; counts: Record<Row["bucket"], number> };
type Account = { id: string; label: string; platform: string };
const labels = { exact: "Cocok lengkap", suggested: "Kandidat serupa", review: "Perlu dicek", new: "Belum ada kandidat" } as const;
async function readApiResponse<T>(response: Response): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    if (response.url.includes("/login")) throw new Error("Sesi login sudah berakhir. Silakan login kembali.");
    throw new Error(`Server mengembalikan halaman HTML, bukan JSON (HTTP ${response.status}). Coba muat ulang halaman.`);
  }
  const data = await response.json().catch(() => null) as T & { error?: string } | null;
  if (!data) throw new Error(`Respons server tidak valid (HTTP ${response.status}).`);
  if (!response.ok) throw new Error(data.error || `Permintaan gagal (HTTP ${response.status}).`);
  return data;
}

export function AutoMatchPanel({ onSaved }: { onSaved?: () => Promise<void> }) {
  const [bucket, setBucket] = useState<Row["bucket"]>("exact");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [result, setResult] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [accountId, setAccountId] = useState("");
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const key = (row: Row) => `${row.accountId}:${row.channelSku}`;
  useEffect(() => {
    authFetch("/api/accounts").then((response) => readApiResponse<{ accounts: Account[] }>(response)).then((data) => setAccounts(data.accounts.filter((account) => ["TIKTOK_SHOP","SHOPEE"].includes(account.platform)))).catch(() => setMessage("Daftar akun marketplace belum dapat dimuat."));
  }, []);
  async function runPreview() {
    setLoading(true); setMessage(null); setPreview(null); setSelected({}); setPage(0); setQuery("");
    try {
      const response = await authFetch(`/api/inventory/auto-match${accountId ? `?accountId=${encodeURIComponent(accountId)}` : ""}`);
      const data = await readApiResponse<Preview>(response);
      setPreview(data); setSelected({});
      setBucket((Object.keys(labels) as Row["bucket"][]).find(k => data.counts[k] > 0) ?? "exact");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Preview gagal."); } finally { setLoading(false); }
  }
  async function apply() {
    if (!preview) return;
    const decisions = visible.filter(row => selected[key(row)] && row.candidate)
      .map(row => ({accountId:row.accountId,channelSku:row.channelSku,variantId:row.candidate!.id, expectedBucket:row.bucket}));
    if (!decisions.length || !window.confirm(`Hubungkan ${decisions.length} varian pada halaman ini? Periksa warna, ukuran dan isi paket. Pesanan berikutnya akan memakai stok pusat yang dipilih.`)) return;
    setSaving(true); setMessage(null);
    try {
      const response = await authFetch("/api/inventory/auto-match", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decisions }) });
      const data = await readApiResponse<{ mapped: number; created: number }>(response);
      setResult(`${data.mapped} varian berhasil dihubungkan.`);
      await runPreview();
      if (onSaved) await onSaved().catch(() => setMessage("Muat ulang daftar hubungan untuk melihat hasil terbaru."));
    } catch (error) { setMessage(error instanceof Error ? error.message : "Penyimpanan gagal."); } finally { setSaving(false); }
  }
  const uses = new Map<string, number>();
  for (const {candidate} of preview?.rows ?? []) if (candidate) uses.set(candidate.id, (uses.get(candidate.id) ?? 0) + 1);
  const filtered = (preview?.rows ?? []).filter(row => row.bucket === bucket &&
    [row.title,row.channelSku,row.sellerSku,row.variantName,row.candidate?.sku,row.candidate?.variant,row.candidate?.name].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const visible = filtered.slice(page*50, page*50+50);
  const count = visible.filter(row => selected[key(row)]).length;
  const busy = saving || loading;
  function reset() { setSelected({}); setPage(0); setMessage(null); }
  return <section className="rounded-xl border bg-card p-4">
    <h2 className="flex items-center gap-2 font-semibold"><Sparkles size={17} /> Pencocokan massal</h2>
    <p className="my-2 text-sm text-muted-foreground">Pilih satu toko. Shopee memakai data yang sudah tersimpan tanpa hubungan pusat. TikTok Shop memakai daftar produk belum terhubung. Pratinjau tidak mengubah stok.</p>
    <div className="flex flex-wrap gap-2">
      <select className="min-w-0 max-w-full rounded-md border bg-background p-2 text-sm" aria-label="Akun marketplace" disabled={busy} value={accountId}
        onChange={e => { reset(); setAccountId(e.target.value); setPreview(null); setResult(""); }}>
        <option value="">Pilih toko</option>
        {accounts.map(a => <option key={a.id} value={a.id}>{a.label} · {a.platform === "SHOPEE" ? "Shopee" : "TikTok Shop"}</option>)}
      </select>
      <Button disabled={busy || !accountId} onClick={() => { setResult(""); void runPreview(); }}>{loading ? <RefreshCw className="animate-spin" /> : <Eye />} Pratinjau</Button>
    </div>
    {message && <p role="alert" className="my-2 text-sm text-destructive">{message}</p>}
    {result && <p role="status" className="my-2 text-sm">{result}</p>}
    {preview && <fieldset disabled={busy} className="mt-4 min-w-0 space-y-3">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">{(Object.keys(labels) as Row["bucket"][]).map(k =>
        <button key={k} aria-pressed={bucket===k} className="rounded-lg border p-3 text-left text-sm aria-pressed:border-primary aria-pressed:bg-primary/5" onClick={() => { reset(); setBucket(k); }}>
          {labels[k]}<strong className="block text-xl">{preview.counts[k]}</strong>
        </button>)}</div>
      <p className="text-sm">{preview.rows.length} varian diperiksa · {preview.rows.filter(r => !r.sellerSku?.trim()).length} tanpa SKU penjual. Kode marketplace tetap terpisah dari SKU pusat.</p>
      <p className="text-xs">Cocok lengkap memerlukan satu SKU unik, judul dan nama varian yang sama. Periksa juga isi paket. Pilihan dihapus saat mengganti halaman atau filter.</p>
      <input className="w-full rounded-md border bg-background p-2 text-sm" value={query} placeholder="Cari SKU, kode toko, produk atau varian" aria-label="Cari kandidat" onChange={e => {reset(); setQuery(e.target.value);}} />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {bucket === "exact" && visible.length > 0 && <label><input type="checkbox" checked={count === visible.length} onChange={e => setSelected(e.target.checked ? Object.fromEntries(visible.map(row => [key(row),true])) : {})} /> Pilih halaman ini</label>}
        <Button disabled={!count || busy} onClick={apply}><Link2 /> Hubungkan ({count})</Button>
        <button disabled={!page} className="underline disabled:opacity-40" onClick={() => {setPage(page-1); setSelected({});}}>Sebelumnya</button>
        <span>{filtered.length ? page*50+1 : 0}–{page*50+visible.length} dari {filtered.length}</span>
        <button disabled={(page+1)*50 >= filtered.length} className="underline disabled:opacity-40" onClick={() => {setPage(page+1); setSelected({});}}>Berikutnya</button>
      </div>
      {bucket === "new" && <a className="block text-sm underline" href="/products">Buka Produk Master untuk membuat varian</a>}
      {!visible.length && <p className="text-sm">Tidak ada kandidat dalam kelompok ini. Periksa kelompok lain atau ubah pencarian.</p>}
      {visible.map(row => <label key={key(row)} className="grid min-w-0 cursor-pointer items-center gap-3 rounded-2xl border border-border p-3 text-sm transition-colors hover:border-primary/50 has-[:checked]:border-primary has-[:checked]:bg-primary/5 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)]">
        <span className="flex items-center gap-2">
          <input type="checkbox" className="size-5 accent-orange-700" aria-label={`Pilih ${row.channelSku}`} disabled={!row.candidate} checked={!!selected[key(row)]} onChange={e => setSelected({...selected,[key(row)]:e.target.checked})} />
          <small className="sm:hidden">{row.candidate ? "Pilih pasangan" : "Belum bisa dipilih"}</small>
        </span>
        <span className="flex min-w-0 items-start gap-3">
          <VariantThumbnail src={row.imageUrl} alt="" size={56} />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <small className="block font-semibold text-muted-foreground">{row.accountLabel} · Produk toko</small>
            {row.title || "Tanpa judul"}
            <strong className="my-1 block">{row.variantName || "Atribut belum tersedia"}</strong>
            <small className="block">SKU penjual {row.sellerSku || "kosong"}</small>
            <small className="block text-muted-foreground">Kode {row.channelSku}</small>
          </span>
        </span>
        <span className="flex min-w-0 items-start gap-3 rounded-xl bg-muted/60 p-3">
          <VariantThumbnail src={row.candidate?.imageUrl} alt="" size={56} />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <small className="block font-semibold text-muted-foreground">Katalog pusat · {labels[row.bucket]}</small>
            {row.candidate ? <>
              {row.candidate.name}
              <strong className="my-1 block">{row.candidate.variant || "Varian tidak tercantum"}</strong>
              <code className="text-xs">{row.candidate.sku}</code>
              {(uses.get(row.candidate.id) ?? 0) > 1 && <small className="mt-2 block font-medium text-destructive">Kandidat ini muncul pada {uses.get(row.candidate.id)} baris. Cek warna, ukuran dan isi paket.</small>}
            </> : "Periksa varian di Produk Master"}
          </span>
        </span>
      </label>)}
    </fieldset>}
  </section>;
}
