"use client";

import { useSyncExternalStore } from "react";
import {
  LayoutDashboard, Package, Link2, Warehouse, ArrowLeftRight,
  ShoppingBag, ClipboardCheck, RefreshCw, History, Store, FlaskConical, ChartNoAxesCombined, Bell, Settings,
} from "lucide-react";

export const researchSections = [
  { id: "dashboard", title: "Dasbor", group: "Ringkasan", icon: LayoutDashboard, description: "Pantau persediaan, pemetaan SKU, dan kesiapan pengujian." },
  { id: "produk", title: "Produk dan Varian", group: "Inventaris", icon: Package, description: "Daftar produk master dan SKU internal yang digunakan pada dataset penelitian." },
  { id: "pemetaan", title: "Pemetaan SKU", group: "Inventaris", icon: Link2, description: "Hubungkan listing marketplace dengan SKU internal yang sesuai." },
  { id: "persediaan", title: "Persediaan", group: "Inventaris", icon: Warehouse, description: "Periksa saldo pusat, stok pengaman, stok tersedia, serta penyesuaian persediaan." },
  { id: "penyesuaian", title: "Penyesuaian Stok", group: "Inventaris", icon: ArrowLeftRight, description: "Catat barang masuk atau keluar pada persediaan demo." },
  { id: "pesanan", title: "Pesanan Marketplace", group: "Marketplace", icon: ShoppingBag, description: "Daftar pesanan yang dihasilkan oleh simulasi pengujian." },
  { id: "rekonsiliasi", title: "Rekonsiliasi", group: "Marketplace", icon: ClipboardCheck, description: "Bandingkan stok tersedia dengan snapshot mock setiap akun." },
  { id: "sinkronisasi", title: "Sinkronisasi Stok", group: "Marketplace", icon: RefreshCw, description: "Pantau target stok, status pengiriman mock, dan percobaan ulang." },
  { id: "mutasi", title: "Riwayat Mutasi", group: "Inventaris", icon: History, description: "Telusuri perubahan persediaan dan referensi setiap transaksi." },
  { id: "koneksi", title: "Integrasi Marketplace", group: "Marketplace", icon: Store, description: "Daftar akun simulasi Shopee dan TikTok Shop." },
  { id: "simulasi", title: "Laboratorium Pengujian", group: "Penelitian", icon: FlaskConical, description: "Jalankan skenario dan simpan bukti percobaan pada database demo." },
  { id: "evaluasi", title: "Hasil Evaluasi Penelitian", group: "Penelitian", icon: ChartNoAxesCombined, description: "Tinjau metrik dan ekspor bukti pengujian untuk analisis penelitian." },
  { id:"notifikasi",title:"Notifikasi Stok Rendah",group:"Inventaris",icon:Bell,description:"Periksa SKU yang tersedia di bawah batas minimum." },
  { id:"pengaturan",title:"Pengaturan Demo",group:"Penelitian",icon:Settings,description:"Atur lingkungan penelitian tanpa menghapus bukti atau mengakses produksi." },
] as const;

export const researchGroups = ["Ringkasan", "Inventaris", "Marketplace", "Penelitian"] as const;

function subscribe(callback: () => void) {
  window.addEventListener("hashchange", callback);
  window.addEventListener("popstate", callback);
  return () => {
    window.removeEventListener("hashchange", callback);
    window.removeEventListener("popstate", callback);
  };
}

function getSnapshot() {
  const index = researchSections.findIndex(section => "#" + section.id === window.location.hash);
  return index < 0 ? 0 : index;
}

export function useResearchTab() {
  return useSyncExternalStore(subscribe, getSnapshot, () => 0);
}
