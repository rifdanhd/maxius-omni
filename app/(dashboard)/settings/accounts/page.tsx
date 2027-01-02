"use client";

import StoreIntegration from "@/components/settings/StoreIntegration";

export default function SettingsAccountsPage() {
  return (
    <main className="mx-auto max-w-7xl space-y-4 p-4 md:p-8">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Akun Marketplace</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Periksa koneksi dan waktu sinkronisasi tiap toko. Izin kirim stok diatur terpisah dari koneksi.
        </p>
      </header>
      <StoreIntegration />
    </main>
  );
}
