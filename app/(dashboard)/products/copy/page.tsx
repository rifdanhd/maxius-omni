"use client";

import { CatalogNav } from "@/components/inventory/catalog-nav";

import { ErrorFeedback } from "@/components/ui/feedback";
import { notify } from "@/components/ui/notify";
import { useState } from "react";
import { authFetch } from "@/lib/utils/api-client";
import { useRouter } from "next/navigation";
import { Link2, Loader2, Sparkles, Check, ArrowLeft, ArrowRight, Save, ImagePlus, ShieldCheck, Plus, Trash2, Boxes } from "lucide-react";

type CopyVariant = {
  name: string;
  price: number;
  stock: number | null;
  sku?: string;
};

type ParsedData = {
  title: string;
  description: string;
  price: number | null;
  images: string[];
  sourceUrl: string;
  sourcePlatform: string;
  variants: CopyVariant[] | null;
};

type VariantRow = {
  name: string;
  price: string;
  stock: string;
  sku: string;
};

function fmtRupiah(n: number): string {
  return "Rp" + n.toLocaleString("id-ID");
}

function PriceInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="relative">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm font-medium">
        Rp
      </span>
      <input
        type="text"
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, ""))}
        placeholder="contoh: 25000"
        className="w-full pl-10 pr-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
      />
    </div>
  );
}

export default function ProductCopyPage() {
  const router = useRouter();

  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState<"input" | "preview" | "manual">("input");
  const [error, setError] = useState<string | null>(null);


  const [parsed, setParsed] = useState<ParsedData | null>(null);
  const [form, setForm] = useState({ name: "", price: "", description: "", category: "" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [variantRows, setVariantRows] = useState<VariantRow[]>([]);



  function toggleImage(url_: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(url_)) next.delete(url_);
      else next.add(url_);
      return next;
    });
  }

  function hasVariantMode(): boolean {
    return variantRows.length > 0;
  }

  function updateVariantRow(index: number, patch: Partial<VariantRow>) {
    setVariantRows((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  function addVariantRow() {
    if (variantRows.length >= 200) { setError("Maksimal 200 varian."); return; }
    setVariantRows((rows) => [...rows, { name: "", price: rows.length ? "" : form.price, stock: "0", sku: "" }]);
  }

  function removeVariantRow(index: number) {
    setVariantRows((rows) => rows.filter((_, i) => i !== index));
  }

  async function runParse() {
    const target = url.trim();
    if (!target) {
      setError("Masukkan URL halaman produk dulu.");
      return;
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(target);
      if (!/^https?:$/.test(parsedUrl.protocol)) throw new Error("protocol");
    } catch {
      setError("URL tidak valid. Masukkan URL lengkap, contoh: https://www.tokopedia.com/…");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const res = await authFetch("/api/product-copy/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: target }),
      });
      const json = (await res.json().catch(() => null)) as
        | { ok: boolean; data?: ParsedData; code?: string; error?: string }
        | null;
      if (!res.ok || !json?.ok || !json.data) {
        const code: string = json?.code ?? "";
        if (code === "NOT_PARSEABLE") {
          setMode("manual");
          setParsed(null);
          setError(
            json?.error ?? "Data tidak bisa diambil otomatis, silakan isi manual."
          );
        } else {
          setError(json?.error ?? `Gagal mengambil data (${res.status}).`);
        }
        return;
      }
      const data = json.data;
      setParsed(data);
      setSelected(new Set(data.images));
      setVariantRows(
        Array.isArray(data.variants) && data.variants.length > 0
          ? data.variants.map((v) => ({
              name: v.name,
              price: v.price > 0 ? String(v.price) : "",
              stock: "0",
              sku: "",
            }))
          : []
      );
      setForm({
        name: data.title,
        price: data.price !== null && data.price > 0 ? String(data.price) : "",
        description: data.description,
        category: "",
      });
      setMode("preview");
    } catch (e) {
      console.error(e);
      setError("Terjadi kesalahan saat mengambil data.");
    } finally {
      setBusy(false);
    }
  }

  function startManual() {
    setError(null);
    setParsed(null);
    setSelected(new Set());
    setVariantRows([]);
    setForm({ name: "", price: "", description: "", category: "" });
    setMode("manual");
  }

  function resetToInput() {
    setMode("input");
    setError(null);
    setParsed(null);
    setVariantRows([]);
  }

  async function saveDraft() {
    const name = form.name.trim();
    if (!name) {
      setError("Nama produk wajib diisi.");
      return;
    }
    const price = form.price.replace(/[^\d]/g, "");
    const priceNum = price ? Number(price) : null;

    const variantMode = hasVariantMode();
    if (variantRows.some((row) => !row.name.trim() || row.sku.trim().length > 64)) {
      setError("Isi nama tiap varian dan batasi SKU hingga 64 karakter."); return;
    }
    const codes = variantRows.map((r) => r.sku.trim().toLowerCase()).filter(Boolean);
    if (codes.length !== new Set(codes).size) { setError("Ada SKU varian yang sama. Periksa kembali kodenya."); return; }
    const variants = variantMode
      ? variantRows
          .filter((r) => r.name.trim() || r.price || r.stock.trim() || r.sku.trim())
          .map((r) => ({
            name: r.name.trim(),
            price: r.price ? Number(r.price) : null,
            stock: r.stock !== "" ? Number(r.stock) || 0 : 0,
            sku: r.sku.trim() || null,
          }))
      : undefined;

    setSaving(true);
    setError(null);
    try {
      const images = selected.size > 0 ? [...selected] : [];
      const res = await authFetch("/api/product-copy/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          description: form.description.trim(),
          price: priceNum,
          images,
          imageUrl: images[0] ?? null,
          sourceUrl: parsed?.sourceUrl ?? null,
          category: form.category.trim() || null,
          variants,
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | { ok: boolean; error?: string }
        | null;
      if (!res.ok || !json?.ok) {
        setError(json?.error ?? `Gagal menyimpan draft (${res.status}).`);
        return;
      }
      notify("success", "Draf tersimpan di katalog pusat; belum diterbitkan ke toko. Selanjutnya periksa produk di Produk Master.");
      router.push(`/products?inactive=1&q=${encodeURIComponent(name)}`);
    } catch (e) {
      console.error(e);
      setError("Terjadi kesalahan saat menyimpan draft.");
    } finally {
      setSaving(false);
    }
  }

  const backButton = (
    <button
      onClick={resetToInput}
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground mb-4"
    >
      <ArrowLeft size={14} /> Ganti URL
    </button>
  );

  return (
    <div className="p-4 md:p-8">
      <CatalogNav current="/products/copy" />
      <div className="mb-5">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Salin Produk</h1>
      </div>

      <ol aria-label="Langkah Product Copy" className="mb-4 grid gap-2 rounded-xl border border-border bg-card p-4 text-sm sm:grid-cols-3">{["1. Tempel tautan atau isi manual", "2. Periksa produk dan varian", "3. Simpan dan buka draf"].map((step) => <li key={step} className="font-medium">{step}</li>)}</ol>
      {mode !== "input" && <p className="mb-4 rounded-lg border border-border bg-muted/40 p-3 text-sm">Periksa SKU, harga, dan stok fisik sebelum menyimpan. Angka dari halaman sumber belum tentu sama dengan persediaan gudang Anda. Foto yang tidak dipilih tidak ikut disimpan.</p>}
      <div className="mb-4 space-y-1 text-sm text-muted-foreground">
        <p>Disimpan sebagai draf di katalog pusat; belum diterbitkan ke toko.</p>
        <p>Setelah menyimpan, periksa draf di Produk Master, lengkapi harga dan gambar, lalu hubungkan produk toko melalui Hubungkan Produk.</p>
      </div>

      <div className="mb-6 flex items-start gap-3 bg-muted border border-border rounded-lg px-4 py-3 text-xs text-foreground">
        <ShieldCheck size={16} className="mt-0.5 shrink-0" />
        <p>
          Fitur untuk membantu Anda meng-input ulang produk milik Anda sendiri (misal produk lama
          yang pernah dijual di platform lain) — bukan untuk menyalin produk kompetitor.
          <strong> Pastikan Anda punya hak untuk menggunakan konten ini.</strong>
        </p>
      </div>



      {error && <ErrorFeedback error={error} className="mb-4" action={mode === "input" ? <button className="underline" onClick={startManual}>Isi manual saja</button> : undefined} />}

      {mode === "input" && (
        <div className="max-w-2xl">
          <div className="bg-card border border-border rounded-2xl shadow-sm p-6">
            <label className="font-semibold text-foreground text-sm flex items-center gap-1.5 mb-1.5">
              <Link2 size={15} /> Tautan Halaman Produk (URL)
            </label>
            <p className="text-[11px] text-muted-foreground mb-3">
              Tempel link produk dari Shopee, TikTok Shop, atau situs lainnya.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && runParse()}
                placeholder="https://www.tokopedia.com/…"
                className="min-w-0 flex-1 px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
              />
              <button
                onClick={runParse}
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary disabled:opacity-60"
              >
                {busy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
                {busy ? "Mengambil data..." : "Ambil Data"}
              </button>
            </div>
            {busy && (
              <p className="mt-3 text-xs text-muted-foreground flex items-center gap-2">
                <Loader2 size={13} className="animate-spin" /> Membaca data dari halaman produk…
              </p>
            )}
          </div>
          <div className="mt-4 bg-muted border border-border rounded-lg px-4 py-3 text-[11px] text-muted-foreground">
            Data yang diambil hanya yang tampil publik di halaman (judul, gambar, harga, deskripsi,
            dan varian bila tersedia). Stok diisi 0 bila tidak bisa dibaca — Anda memutakhirannya
            sebelum menyimpan draf.
          </div>
        </div>
      )}

      {(mode === "preview" || mode === "manual") && (
        <div className="relative">
          {backButton}
          <div className="bg-card border border-border rounded-2xl shadow-sm overflow-hidden">
            {/* Cover / form */}
            <div className="p-6">
              {/* Preview hasil scrape */}
              {mode === "preview" && parsed && (
                <div className="mb-6 flex items-start justify-between gap-3 flex-wrap border-b border-border pb-5">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-muted text-foreground text-[11px] font-semibold">
                      {parsed.sourcePlatform}
                    </span>
                    {parsed.price !== null && (
                      <span className="text-xs text-foreground font-semibold">
                        {fmtRupiah(parsed.price)}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground max-w-md truncate" title={parsed.sourceUrl}>
                    Sumber: {parsed.sourceUrl.replace(/^https?:\/\//, "")}
                  </p>
                </div>
              )}

              <div className="grid gap-5 lg:grid-cols-1 md:grid-cols-2">
                {/* Gambar */}
                <div>
                  <label className="font-semibold text-foreground text-sm flex items-center gap-1.5 mb-1.5">
                    <ImagePlus size={15} /> Gambar Produk
                  </label>
                  <p className="text-[11px] text-muted-foreground mb-2">
                    Centang gambar yang ingin dipakai ({selected.size} dipilih)
                  </p>
                  {parsed && parsed.images.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      {parsed.images.map((src) => {
                        const on = selected.has(src);
                        return (
                          <button
                            key={src}
                            type="button"
                            onClick={() => toggleImage(src)}
                            className={`relative aspect-square rounded-md border overflow-hidden bg-muted ${
                              on ? "border-ring ring-2 ring-ring" : "border-border"
                            }`}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={src} alt="produk" className="w-full h-full object-cover" />
                            {on && (
                              <span className="absolute top-1 right-1 w-5 h-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
                                <Check size={12} />
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="border border-dashed border-border rounded-md px-4 py-8 text-center text-xs text-muted-foreground">
                      Tidak ada gambar yang berhasil diambil. Simpan dulu, tambahkan gambar nanti.
                    </div>
                  )}
                </div>

                {/* Field produk */}
                <div className="space-y-4">
                  <div>
                    <label className="font-semibold text-foreground text-sm block mb-1.5">
                      Nama Produk <span className="text-muted-foreground">*</span>
                    </label>
                    <input
                      type="text"
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      className="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                    />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {!hasVariantMode() && (
                      <div>
                        <label className="font-semibold text-foreground text-sm block mb-1.5">
                          Harga (Rp)
                        </label>
                        <PriceInput value={form.price} onChange={(v) => setForm({ ...form, price: v })} />
                      </div>
                    )}
                    <div>
                      <label className="font-semibold text-foreground text-sm block mb-1.5">
                        Kategori <span className="text-muted-foreground font-normal">(opsional)</span>
                      </label>
                      <input
                        type="text"
                        value={form.category}
                        onChange={(e) => setForm({ ...form, category: e.target.value })}
                        placeholder="contoh: Makanan Ringan"
                        className="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="font-semibold text-foreground text-sm block mb-1.5">
                      Deskripsi
                    </label>
                    <textarea
                      rows={6}
                      value={form.description}
                      onChange={(e) => setForm({ ...form, description: e.target.value })}
                      placeholder="Deskripsi produk…"
                      className="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring resize-y"
                    />
                  </div>
                </div>
              </div>

              {!hasVariantMode() && <button type="button" className="m-4 rounded-md border px-4 py-2 text-sm" onClick={addVariantRow}>Tambah varian</button>}
              {hasVariantMode() && (
                <div className="border-t border-border px-6 py-6">
                  <div className="flex items-center gap-2 mb-1">
                    <Boxes size={16} className="text-foreground" />
                    <h2 className="font-semibold text-foreground">Daftar Varian</h2>
                    <span className="text-[11px] text-muted-foreground font-normal">
                      ({variantRows.length} varian)
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground mb-4">
                    Stok awal dimulai dari nol. Gunakan stok fisik gudang dan SKU pusat. SKU kosong dibuat otomatis untuk draf.
                  </p>
                  <div className="overflow-x-auto">
                    <table className="max-md:block w-full text-sm">
                      <thead className="max-md:sr-only">
                        <tr className="bg-muted text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                          <th className="px-4 py-3">Nama Varian</th>
                          <th className="px-4 py-3 w-40">Harga (Rp)</th>
                          <th className="px-4 py-3 w-28">Stok</th>
                          <th className="px-4 py-3 w-52">SKU pusat</th>
                          <th className="px-4 py-3 w-12"></th>
                        </tr>
                      </thead>
                      <tbody className="max-md:block max-md:p-2 divide-y divide-border">
                        {variantRows.map((row, i) => (
                          <tr key={i} className="max-md:grid max-md:gap-2 max-md:rounded-xl max-md:border max-md:bg-card max-md:p-3 max-md:mb-3 align-top">
                            <td className="max-md:block max-md:max-w-full max-md:min-w-0 max-md:whitespace-normal max-md:break-words max-md:p-0 max-md:text-left px-4 py-2"><span className="mb-1 block text-xs font-medium text-muted-foreground md:hidden">Nama varian</span>
                              <input
                                type="text"
                                value={row.name}
                                onChange={(e) => updateVariantRow(i, { name: e.target.value })}
                                placeholder="mis. Hitam - M"
                                className="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                              />
                            </td>
                            <td className="max-md:block max-md:max-w-full max-md:min-w-0 max-md:whitespace-normal max-md:break-words max-md:p-0 max-md:text-left px-4 py-2"><span className="mb-1 block text-xs font-medium text-muted-foreground md:hidden">Harga (Rp)</span>
                              <PriceInput value={row.price} onChange={(v) => updateVariantRow(i, { price: v })} />
                            </td>
                            <td className="max-md:block max-md:max-w-full max-md:min-w-0 max-md:whitespace-normal max-md:break-words max-md:p-0 max-md:text-left px-4 py-2"><span className="mb-1 block text-xs font-medium text-muted-foreground md:hidden">Stok fisik</span>
                              <input
                                type="text"
                                inputMode="numeric"
                                value={row.stock}
                                onChange={(e) =>
                                  updateVariantRow(i, { stock: e.target.value.replace(/[^\d]/g, "") })
                                }
                                placeholder="0"
                                className="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                              />
                            </td>
                            <td className="max-md:block max-md:max-w-full max-md:min-w-0 max-md:whitespace-normal max-md:break-words max-md:p-0 max-md:text-left px-4 py-2"><span className="mb-1 block text-xs font-medium text-muted-foreground md:hidden">SKU pusat</span>
                              <input
                                type="text"
                                maxLength={64} value={row.sku}
                                onChange={(e) => updateVariantRow(i, { sku: e.target.value })}
                                placeholder="kosongkan agar kode dibuat otomatis"
                                className="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                              />
                            </td>
                            <td className="max-md:block max-md:max-w-full max-md:min-w-0 max-md:whitespace-normal max-md:break-words max-md:p-0 max-md:text-left px-4 py-2">
                              <button
                                type="button"
                                onClick={() => removeVariantRow(i)}
                                className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted"
                                title="Hapus varian"
                              >
                                <Trash2 size={15} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <button
                    type="button"
                    onClick={addVariantRow}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm text-foreground hover:bg-muted"
                  >
                    <Plus size={14} /> Tambah varian
                  </button>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-border flex items-center justify-between gap-3 flex-wrap bg-muted/60">
              <p className="text-[11px] text-muted-foreground">
                Hasil ambil otomatis bisa tidak 100% akurat — periksa & edit dulu sebelum menyimpan.
              </p>
              <button
                onClick={saveDraft}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2 text-sm font-medium text-primary-foreground hover:bg-primary disabled:opacity-60"
              >
                {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                {saving ? "Menyimpan…" : "Simpan sebagai Draf (Draft) Produk"}
                {!saving && <ArrowRight size={14} />}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
