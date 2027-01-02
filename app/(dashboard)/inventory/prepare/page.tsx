"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { MasterStockResult, MasterStockRow } from "@/lib/inventory/master-stock.types";
import { authFetch } from "@/lib/utils/api-client";

const panel = "rounded-xl border border-border bg-background p-4 [overflow-wrap:anywhere]";
const link = "text-sm font-medium text-primary underline underline-offset-4";

function reasons(row: MasterStockRow) {
  const missing = row.listings.filter(l => l.platformStock == null || !l.lastSyncedAt).length;
  const different = row.listings.filter(l => l.platformStock != null && l.lastSyncedAt && l.platformStock !== l.quantity).length;
  const held = row.listings.filter(l => l.status === "DISABLED").length;
  return [
    row.pending > row.available && "Pesanan melebihi stok",
    !row.listings.length && "Belum ada listing",
    (row.attributes?.length ?? 0) > 1 && "Periksa variasi atribut",
    row.listings.some(l => !l.attributes) && "Atribut belum lengkap",
    different && different + " angka berbeda",
    missing && missing + " tanpa data bertanggal",
    held && held + " ditahan",
    row.listings.some(l => l.status === "FAILED") && "Ada pengiriman gagal",
    row.listings.some(l => l.allocation.mode !== "FULL" || l.allocation.buffer !== 0) && "Periksa alokasi toko",
  ].filter(Boolean).join(" · ");
}

function download(rows: MasterStockRow[], page: number) {
  const cell = (s: string) => '"' + (/^[\s\u0000-\u001f]*[=+@-]|^\d{12,}$|^0\d/.test(s) ? "'" : "") + s.replaceAll('"', '""') + '"';
  const lines = [
    ["ID varian", "SKU", "Produk", "Varian", "Atribut untuk diperiksa", "Gudang", "Warna / ukuran fisik", "Jumlah fisik", "Sudah dipesan belum dikirim", "Waktu hitung", "Petugas"],
    ...rows.map(r => [r.id, r.sku, r.name, r.variantName ?? "", (r.attributes ?? []).join(" | "), "", "", "", "", "", ""]),
  ];
  const csv = lines.map(line => line.map(cell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], {type: "text/csv;charset=utf-8"}));
  const a = document.createElement("a");
  a.href = url;
  a.download = "MAXIUS-hitung-halaman-" + page + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export default function PrepareInventory() {
  const [term, setTerm] = useState("");
  const [filter, setFilter] = useState({ q: "", page: 1, tab: "all" });
  const [result, setResult] = useState<{ filter: typeof filter; data?: MasterStockResult; error?: string }>();
  const [baseline, setBaseline] = useState<boolean>();
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal, cache: "no-store" as const };
    const query = new URLSearchParams({ q: filter.q, tab: filter.tab, page: String(filter.page), limit: "50" });
    const timer = setTimeout(() => controller.abort(), 45000);
    let active = true;
    async function load() {
      try {
        const res = await authFetch("/api/inventory/master-stock?" + query, options);
        if (!res.ok) throw new Error();
        const data: MasterStockResult = await res.json();
        if (active) setResult({ filter, data });
      } catch {
        if (active) setResult({ filter, error: "Data stok gagal dimuat. Periksa koneksi dan coba lagi." });
      }
    }
    async function permission() {
      try {
        const res = await authFetch("/api/inventory/settings", options);
        if (!res.ok) throw new Error();
        const value = (await res.json()).settings?.stockBaselineReady;
        if (active) setBaseline(typeof value === "boolean" ? value : undefined);
      } catch {
        if (active) setBaseline(undefined);
      }
    }
    void Promise.all([load(), permission()]).finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [filter, retry]);

  const current = result?.filter === filter ? result : undefined;
  const data = current?.data;
  return <div className="mx-auto max-w-5xl space-y-5 p-4 md:p-7">
    <Link className={link} href="/inventory">← Stok Varian</Link>
    <h1 className="text-2xl font-bold">Persiapan stok awal</h1>
    <section className={panel}>
      <h2 className="font-semibold">{baseline === undefined ? "Status konfirmasi belum diketahui" : baseline ? "Konfirmasi stok awal aktif" : "Stok awal belum dikonfirmasi"}</h2>
      <p className="my-2 text-sm">Hitung setiap varian sekali di gudang. Jangan jumlahkan stok antar toko. Halaman ini hanya menampilkan data.</p>
      <ol className="grid gap-3 text-sm sm:grid-cols-3 [&>li]:rounded-lg [&>li]:bg-muted/50 [&>li]:p-3 [&_a]:inline-block [&_a]:pt-2">
        <li>1. Pisahkan warna, ukuran dan isi paket yang berbeda.<br/><Link className={link} href="/products/mapping">Hubungkan produk</Link></li>
        <li>2. Cocokkan hasil hitung dengan pesanan terbuka agar stok tidak terpotong dua kali.<br/><Link className={link} href="/inventory/opname">Hitung stok gudang</Link></li>
        <li>3. Tinjau seluruh saldo dan antrean sebelum mengizinkan pengiriman ke toko.<br/><Link className={link} href="/inventory/settings">Periksa izin</Link></li>
      </ol>
    </section>
    <form className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]" onSubmit={e => { e.preventDefault(); setFilter({...filter, page: 1, q: term.trim()}); }}>
      <input className="min-w-0 flex-1 rounded-md border bg-background p-2 text-sm" aria-label="Nama produk atau SKU" placeholder="Nama produk atau SKU" value={term} onChange={e => setTerm(e.target.value)} />
      <Button type="submit">Cari</Button>
      <select className="min-w-0 rounded-md border bg-background p-2 text-sm max-sm:col-span-2" aria-label="Jenis pemeriksaan" value={filter.tab} onChange={e => setFilter({page: 1, q: term.trim(), tab: e.target.value})}>
        <option value="all">Semua varian aktif</option><option value="oversells">Pesanan melebihi stok</option><option value="unmapped">Tanpa listing</option>
      </select>
    </form>
    {(filter.q || filter.tab !== "all") && <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="break-all">{filter.q ? "Hasil untuk “" + filter.q + "”" : "Filter aktif"}</span>
      <Button variant="outline" size="sm" onClick={() => { setTerm(""); setFilter({q: "", tab: "all", page: 1}); }}>Hapus filter</Button>
    </div>}
    {!current && <p role="status">Memuat stok…</p>}
    {current?.error && <div role="alert">{current.error} <Button onClick={() => { setResult(undefined); setRetry(n => n + 1); }}>Coba lagi</Button></div>}
    {data && <>
      <section className={panel}>
        <h2 className="font-semibold">{data.total} varian dalam hasil · {data.filters.stores.length} akun terdaftar</h2>
        <p className="my-2 text-sm">Bandingkan angka terakhir dari toko dengan target sistem. Cocokkan keduanya dengan hasil hitung fisik sebelum mengirim stok.</p>
        <Button className="h-auto max-w-full whitespace-normal py-2" variant="outline" disabled={!data.rows.length} onClick={() => download(data.rows, data.page)}>Unduh lembar hitung ({data.rows.length} varian)</Button>
        <p className="mt-2 text-xs text-muted-foreground">CSV untuk halaman ini saja. Tambah baris untuk tiap warna, ukuran dan gudang yang berbeda. Gunakan untuk mencatat hasil hitung, jangan impor langsung.</p>
      </section>
      {!data.rows.length && <p>Tidak ada varian pada halaman ini. Ubah pencarian atau filter.</p>}
      <ul className="divide-y rounded-xl border">
        {data.rows.map(row => {
          const issue = reasons(row);
          const urgent = row.pending > row.available || row.listings.some(l => l.status === "FAILED");
          return <li key={row.id} className="space-y-3 p-4 text-sm [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-semibold">{row.name}{row.variantName && " · " + row.variantName}</h3>
                <p className="font-mono text-xs text-muted-foreground">{row.sku}</p>
              </div>
              <span className="text-xs text-muted-foreground">{row.listings.length} listing · {new Set(row.listings.map(l => l.accountId)).size} toko</span>
            </div>
            <dl className="grid grid-cols-3 gap-2 rounded-lg bg-muted/50 p-3 text-xs">
              {([["Stok tercatat", row.stock], ["Cadangan", row.safetyStock], ["Menunggu proses", row.pending]] as const).map(([label, value]) =>
                <div key={label} className="flex flex-col justify-between gap-1">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="text-base font-semibold tabular-nums">{value?.toLocaleString("id-ID") ?? "—"}</dd>
                </div>)}
            </dl>
            {issue && <p className={urgent ? "font-medium text-destructive" : "font-medium"}>{issue}</p>}
            {!!row.attributes?.length && <p className="text-xs text-muted-foreground">Atribut toko · {row.attributes.join(" / ")}</p>}
            {!!row.listings.length && <details>
              <summary className="cursor-pointer py-2 font-medium text-primary">Bandingkan stok per toko</summary>
              <ul className="divide-y">
                {row.listings.map(l => {
                  const time = l.lastSyncedAt ? Date.parse(l.lastSyncedAt) : NaN;
                  const known = Number.isFinite(time) && l.platformStock != null;
                  const delta = known ? Number(l.platformStock) - l.quantity : null;
                  return <li key={l.id} className="grid items-center gap-2 py-3 sm:grid-cols-2">
                    <div>
                      <strong>{l.store} · {l.platform === "TIKTOK_SHOP" ? "TikTok Shop" : l.platform}</strong>
                      <p>{l.attributes || "Atribut belum tersedia"}</p>
                      <p className="text-xs text-muted-foreground">SKU {l.sellerSku || "—"} · ID {l.channelSku}</p>
                    </div>
                    <div>
                      <p className="tabular-nums">Toko <strong>{known ? l.platformStock : "—"}</strong> · Target <strong>{l.quantity}</strong></p>
                      <p className={delta ? "font-medium text-destructive" : "font-medium"}>{delta == null ? "Belum bisa dibandingkan" : delta === 0 ? "Sesuai target" : Math.abs(delta) + (delta > 0 ? " unit di atas target" : " unit di bawah target")}</p>
                      <p className="text-xs text-muted-foreground">{known ? new Date(time).toLocaleString("id-ID", {timeZone: "Asia/Jakarta"}) + " WIB" : "Data bertanggal belum lengkap"}{l.status === "DISABLED" ? " · Pengiriman ditahan" : l.status === "FAILED" ? " · Pengiriman gagal" : l.status === "PENDING" ? " · Dalam antrean" : ""}</p>
                    </div>
                  </li>;
                })}
              </ul>
            </details>}
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <Link className={link + " py-2"} href={"/inventory?q=" + encodeURIComponent(row.sku)}>Periksa rincian stok</Link>
              <Link className={link + " py-2"} href={row.listings.length ? "/products/mapping?q=" + encodeURIComponent(row.sku) : "/products/mapping"}>{row.listings.length ? "Periksa hubungan" : "Hubungkan produk"}</Link>
            </div>
          </li>;
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <Button variant="outline" disabled={data.page <= 1} onClick={() => setFilter({...filter, page: data.page - 1})}>Sebelumnya</Button>
        Halaman {data.page} dari {Math.max(1, Math.ceil(data.total / data.pageSize))}
        <Button variant="outline" disabled={data.page * data.pageSize >= data.total} onClick={() => setFilter({...filter, page: data.page + 1})}>Berikutnya</Button>
      </div>
    </>}
  </div>;
}
