"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { MasterStockResult, MasterStockRow } from "@/lib/inventory/master-stock.types";
import { authFetch } from "@/lib/utils/api-client";

const panel = "rounded-xl border border-border bg-background p-4";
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
      <p className="my-2 text-sm">Halaman ini hanya membaca data. Hitung barang sekali per varian fisik dan gudang. Jangan menjumlahkan stok antar toko.</p>
      <ol className="grid gap-3 text-sm sm:grid-cols-3">
        <li>1. Pisahkan warna, ukuran dan isi paket yang berbeda.<br/><Link className={link} href="/products/mapping">Hubungkan produk</Link></li>
        <li>2. Cocokkan hasil hitung dengan pesanan terbuka agar stok tidak terpotong dua kali.<br/><Link className={link} href="/inventory/opname">Hitung stok gudang</Link></li>
        <li>3. Tinjau seluruh saldo dan antrean sebelum mengizinkan pengiriman ke toko.<br/><Link className={link} href="/inventory/settings">Periksa izin</Link></li>
      </ol>
    </section>
    <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); setFilter({...filter, page: 1, q: term.trim()}); }}>
      <input className="min-w-0 flex-1 rounded-md border bg-background p-2 text-sm" aria-label="Nama produk atau SKU" placeholder="Nama produk atau SKU" value={term} onChange={e => setTerm(e.target.value)} />
      <Button type="submit">Cari</Button>
      <select className="rounded-md border bg-background p-2 text-sm" aria-label="Jenis pemeriksaan" value={filter.tab} onChange={e => setFilter({page: 1, q: term.trim(), tab: e.target.value})}>
        <option value="all">Semua varian aktif</option><option value="oversells">Pesanan melebihi stok</option><option value="unmapped">Tanpa listing</option>
      </select>
    </form>
    {!current && <p role="status">Memuat stok…</p>}
    {current?.error && <div role="alert">{current.error} <Button onClick={() => { setResult(undefined); setRetry(n => n + 1); }}>Coba lagi</Button></div>}
    {data && <>
      <section className={panel}>
        <h2 className="font-semibold">{data.total} varian dalam hasil · {data.filters.stores.length} akun terdaftar</h2>
        <p className="my-2 text-sm">Stok toko berasal dari pembacaan terakhir. Buka rincian untuk melihat tanggal dan target tiap listing. Atribut berbeda perlu ditinjau sebelum pemisahan.</p>
        <Button variant="outline" disabled={!data.rows.length} onClick={() => download(data.rows, data.page)}>Unduh lembar hitung ({data.rows.length} varian)</Button>
        <p className="mt-2 text-xs text-muted-foreground">CSV untuk halaman ini saja. Tambah baris untuk tiap warna, ukuran dan gudang yang berbeda. Gunakan untuk mencatat hasil hitung, jangan impor langsung.</p>
      </section>
      {!data.rows.length && <p>Tidak ada varian pada halaman ini. Ubah pencarian atau filter.</p>}
      <ul className="divide-y rounded-xl border">
        {data.rows.map(row => <li key={row.id} className="space-y-1 break-words p-4 text-sm">
          <strong>{row.sku} · {row.variantName || row.name}</strong>
          {row.variantName && <p>{row.name}</p>}
          <p>{row.listings.length} listing · {new Set(row.listings.map(l => l.accountId)).size} toko · {row.pending} unit menunggu diproses</p>
          <p className="font-medium">{reasons(row) || "Periksa jumlah fisik"}</p>
          {!!row.attributes?.length && <details><summary className="cursor-pointer">Atribut toko ({row.attributes.length})</summary>{row.attributes.join(" · ")}</details>}
          <Link className={link} href={"/inventory?q=" + encodeURIComponent(row.sku)}>Periksa rincian stok</Link>
        </li>)}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <Button variant="outline" disabled={data.page <= 1} onClick={() => setFilter({...filter, page: data.page - 1})}>Sebelumnya</Button>
        Halaman {data.page} dari {Math.max(1, Math.ceil(data.total / data.pageSize))}
        <Button variant="outline" disabled={data.page * data.pageSize >= data.total} onClick={() => setFilter({...filter, page: data.page + 1})}>Berikutnya</Button>
      </div>
    </>}
  </div>;
}
