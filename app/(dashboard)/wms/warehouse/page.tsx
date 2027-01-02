"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ClipboardCheck, Download, RefreshCw, Search } from "lucide-react";
import { CatalogNav } from "@/components/inventory/catalog-nav";
import { effectiveStock } from "@/lib/services/stock-level.policy";
import { authFetch } from "@/lib/utils/api-client";
import type { WarehouseReadiness } from "@/lib/services/warehouse-readiness.service";

const filters = [
  ["all", "Semua varian"],
  ["missing", "Belum dihitung"],
  ["mixed", "Cek atribut"],
  ["unmapped", "Tanpa listing"],
  ["review", "Cek jumlah"],
] as const;
const button =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border bg-background px-3 text-sm font-semibold hover:bg-muted disabled:opacity-50";
const link = "font-medium text-primary underline underline-offset-4";
const fmt = (v: number) => v.toLocaleString("id-ID");

export default function WarehousePage() {
  const [query, setQuery] = useState({ q: "", filter: "all", page: 1 });
  const [term, setTerm] = useState("");
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: WarehouseReadiness; error?: string }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const params = new URLSearchParams({ ...query, page: String(query.page) }).toString();
  const key = params + "#" + retry;
  useEffect(() => {
    const c = new AbortController();
    let active = true;
    const timer = setTimeout(() => c.abort(), 40000);
    void (async () => {
      try {
        const res = await authFetch("/api/inventory/warehouse?" + params, {
          signal: c.signal,
          cache: "no-store",
        });
        if (!res.ok) throw Error();
        const data: WarehouseReadiness = await res.json();
        if (active) setResult({ key, data });
      } catch {
        if (active) setResult({ key, error: "Data gudang gagal dimuat. Periksa koneksi lalu coba lagi." });
      } finally {
        clearTimeout(timer);
      }
    })();
    return () => {
      active = false;
      clearTimeout(timer);
      c.abort();
    };
  }, [key, params]);
  async function download() {
    setSaving(true);
    setError("");
    try {
      const res = await authFetch("/api/inventory/warehouse?" + params + "&format=xlsx", {
        cache: "no-store",
      });
      if (!res.ok) throw Error((await res.json().catch(() => null))?.error || "Gagal membuat lembar hitung.");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = "MAXIUS-Hitung-Gudang.xlsx";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal mengunduh lembar hitung.");
    } finally {
      setSaving(false);
    }
  }
  const current = result?.key === key ? result : undefined;
  const data = current?.data;
  const s = data?.summary;
  return (
    <main className="mx-auto max-w-6xl space-y-5 p-4 md:p-7">
      <CatalogNav current="/wms/warehouse" />
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Gudang Utama</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Hitung setiap varian fisik sekali untuk seluruh toko.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} onClick={() => setRetry((v) => v + 1)}>
            <RefreshCw size={15} />
            Muat ulang
          </button>
          <Link className={button} href="/inventory/prepare">Bandingkan stok toko</Link>
          <Link
            href="/inventory/opname"
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
          >
            <ClipboardCheck size={16} />
            Hitung stok
          </Link>
        </div>
      </header>
      {!current && <p role="status">Memuat data gudang…</p>}
      {current?.error && <p role="alert">{current.error}</p>}
      {s && data && (
        <>
          <section className="rounded-2xl bg-[#1e303d] p-5 text-white sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <p>
                {s.warehouses.length === 1 ? s.warehouses[0] : fmt(s.warehouses.length) + " gudang terdaftar"}{" "}
                · {fmt(s.stores)} akun toko
              </p>
              <span className="rounded-md bg-white/10 px-3 py-1">
                {s.confirmed ? "Konfirmasi stok awal aktif" : "Stok awal belum dikonfirmasi"}
              </span>
            </div>
            <h2 className="mb-3 mt-5 text-xl font-semibold">
              {s.mapped
                ? fmt(s.counted) +
                  " dari " +
                  fmt(s.mapped) +
                  " varian terhubung sudah memiliki catatan hitung"
                : "Belum ada varian terhubung"}
            </h2>
            <progress
              aria-label="Progres hitung stok"
              value={s.counted}
              max={s.mapped || 1}
              className="block h-2 w-full overflow-hidden rounded-full accent-orange-400"
            />
            <p className="mt-3 text-sm text-slate-200">
              Catatan berasal dari stok awal atau opname selesai. Selisih dan izin pengiriman tetap perlu
              diperiksa di{" "}
              <Link href="/inventory/settings" className="font-semibold underline">
                Pengaturan Inventori
              </Link>
              .
            </p>
          </section>
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
            <div className="min-w-0">
              <h2 className="font-semibold">Langkah berikutnya</h2>
              <p className="text-sm text-muted-foreground">
                {s.mixed ? "Periksa perbedaan warna, ukuran, dan isi paket sebelum menghitung."
                  : s.unmapped ? "Periksa varian tanpa listing agar barang yang sama tidak dihitung dua kali."
                  : s.missing ? "Unduh lembar Excel dan catat hasil hitung fisik setiap varian."
                  : s.review ? "Periksa saldo yang ditandai sebelum mengonfirmasi stok."
                  : s.mapped ? "Bandingkan saldo dengan pesanan terbuka dan angka terakhir dari setiap toko."
                  : "Tambahkan produk dan varian gudang terlebih dahulu."}
              </p>
            </div>
            {s.mixed || s.unmapped || s.missing || s.review ? (
              <button type="button" className={button} onClick={() => {
                setTerm("");
                setError("");
                setQuery({page: 1, q: "", filter: s.mixed ? "mixed" : s.unmapped ? "unmapped" : s.missing ? "missing" : "review"});
              }}>{s.mixed ? "Periksa atribut" : s.unmapped ? "Lihat tanpa listing" : s.missing ? "Lihat belum dihitung" : "Periksa saldo"}</button>
            ) : <Link className={button} href={s.mapped ? "/inventory/prepare" : "/products"}>{s.mapped ? "Bandingkan stok" : "Produk Master"}</Link>}
          </section>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {filters.slice(1).map(([id, label]) => (
              <button
                type="button"
                key={id}
                aria-pressed={query.filter === id}
                className="rounded-xl border bg-card p-4 text-left hover:border-primary aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary"
                onClick={() => {
                  setTerm("");
                  setError("");
                  setQuery({ page: 1, q: "", filter: query.filter === id ? "all" : id });
                }}
              >
                <span className="block text-sm text-muted-foreground">{label}</span>
                <span className="mt-1 block text-2xl font-bold tabular-nums">
                  {fmt(s[id as keyof Pick<typeof s, "missing" | "mixed" | "unmapped" | "review">])}
                </span>
              </button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            Angka di atas mencakup seluruh katalog aktif. Belum dihitung hanya mencakup varian terhubung.
            Periksa warna, ukuran, dan isi paket yang berbeda di{" "}
            <Link className={link} href="/products">
              Produk Master
            </Link>
            .
          </p>
        </>
      )}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setError("");
          setQuery({ ...query, page: 1, q: term.trim() });
        }}
      >
        <input
          className="min-h-10 min-w-0 flex-1 rounded-lg border bg-background px-3 text-sm"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder="Cari SKU, produk, warna atau ukuran"
          aria-label="Cari varian"
        />
        <button className={button} type="submit">
          <Search size={15} />
          Cari
        </button>
        <select
          className="min-h-10 w-full min-w-0 rounded-lg border bg-background px-2 text-sm sm:w-auto"
          aria-label="Filter varian"
          value={query.filter}
          onChange={(e) => {
            setError("");
            setQuery({ page: 1, q: term.trim(), filter: e.target.value });
          }}
        >
          {filters.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </form>
      {(query.filter !== "all" || query.q) && <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="break-all">{filters.find(([id]) => id === query.filter)?.[1]}{query.q && " · " + query.q}</span>
        <button className={link} onClick={() => { setTerm(""); setError(""); setQuery({page: 1, q: "", filter: "all"}); }}>Hapus filter</button>
      </div>}
      {data && s && (
        <section className="overflow-hidden rounded-xl border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <h2 className="font-semibold">{fmt(data.total)} varian dalam hasil</h2>
              <p className="text-sm text-muted-foreground">
                {s.warehouses.length === 1
                  ? "Excel mencakup semua halaman hasil. Isi jumlah fisik setelah menghitung."
                  : "Unduhan memerlukan satu gudang terdaftar."}
              </p>
            </div>
            <button
              className={button}
              disabled={saving || !data.total || s.warehouses.length !== 1}
              onClick={download}
            >
              <Download size={16} />
              {saving ? "Menyiapkan…" : "Unduh Excel"}
            </button>
          </div>
          {error && (
            <p role="alert" className="px-4 pb-3 text-sm text-destructive">
              {error}
            </p>
          )}
          {!data.rows.length && (
            <p className="border-t p-5 text-sm">
              Tidak ada varian dalam filter ini.{" "}
              <button
                className={link}
                onClick={() => {
                  setTerm("");
                  setQuery({ page: 1, q: "", filter: "all" });
                }}
              >
                Lihat semua
              </button>
            </p>
          )}
          <ul className="divide-y">
            {data.rows.map((r) => (
              <li
                key={r.id}
                className="grid grid-cols-1 items-center gap-3 p-4 text-sm first:border-t [overflow-wrap:anywhere] md:grid-cols-[minmax(0,2fr)_1fr_1fr_auto]"
              >
                <div className="min-w-0 break-words">
                  <strong>{r.sku}</strong>
                  <p>
                    {r.name}
                    {r.variantName ? " · " + r.variantName : ""}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Saldo sistem {fmt(r.stock)} · Cadangan {fmt(r.safetyStock)} · Tersedia{" "}
                    {fmt(effectiveStock(r.stock, r.safetyStock))}
                  </p>
                  {r.attributes.length === 1 && (
                    <p className="text-xs text-muted-foreground">{r.attributes[0]}</p>
                  )}
                  {r.attributes.length > 1 && (
                    <details>
                      <summary className="cursor-pointer font-medium text-orange-700 dark:text-orange-300">
                        Cek {r.attributes.length} atribut toko
                      </summary>
                      {r.attributes.join(" · ")}
                    </details>
                  )}
                  {r.reasons.map((reason) => (
                    <p className="text-destructive" key={reason}>
                      {reason}
                    </p>
                  ))}
                </div>
                <div>
                  {r.listings ? (
                    fmt(r.listings) + " listing · " + fmt(r.stores) + " toko"
                  ) : (
                    <Link href="/products/mapping" className={link}>
                      Hubungkan produk
                    </Link>
                  )}
                </div>
                <div>
                  {r.countedAt ? (
                    <span>
                      Dicatat{" "}
                      {new Date(r.countedAt).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta" })}
                    </span>
                  ) : (
                    <span className="font-semibold">Belum ada hitungan</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-3">
                  <Link className={link} href={"/products?q=" + encodeURIComponent(r.sku)}>
                    Produk
                  </Link>
                  <Link className={link} href={"/inventory?q=" + encodeURIComponent(r.sku)}>
                    Stok
                  </Link>
                </div>
              </li>
            ))}
          </ul>
          {data.pages > 1 && (
            <nav
              aria-label="Halaman varian"
              className="flex flex-wrap items-center justify-between gap-2 border-t p-3 text-sm"
            >
              <button
                className={button}
                disabled={data.page === 1}
                onClick={() => setQuery({ ...query, page: data.page - 1 })}
              >
                Sebelumnya
              </button>
              {data.page} / {data.pages}
              <button
                className={button}
                disabled={data.page === data.pages}
                onClick={() => setQuery({ ...query, page: data.page + 1 })}
              >
                Berikutnya
              </button>
            </nav>
          )}
        </section>
      )}
    </main>
  );
}
