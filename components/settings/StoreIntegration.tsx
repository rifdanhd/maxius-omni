"use client";

import { Feedback, PageState } from "@/components/ui/feedback";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { friendlyError } from "@/lib/ui/feedback";
import { notify } from "@/components/ui/notify";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useState, useEffect, useRef } from "react";
import { RefreshCw, Trash2, ShoppingBag } from "lucide-react";
import ShopeeLogo from "@/components/icons/ShopeeLogo";
import TikTokLogo from "@/components/icons/TikTokLogo";
import AddMarketplaceModal from "./AddMarketplaceModal";
import { authFetch, getActiveBusinessId, setActiveBusinessId } from "@/lib/utils/api-client";

type StoreItem = {
  id: string;
  name: string;
  platform?: string;
  businessName?: string;
  status?: string;
  canRefresh?: boolean;
  connectedAt?: string;
  tokenExpiresAt?: string | null;
  scope?: string | null;
  authorizePath?: string | null;
  isFrozen?: boolean;
  stockPushEnabled?: boolean;
  frozenReason?: string | null;
  lastSyncAt?: string | null;
};

// Pesan banner hasil OAuth (?success / ?error dari redirect callback).
const OAUTH_MESSAGES: Record<string, { ok: boolean; text: string }> = {
  success: { ok: true, text: "Toko berhasil terhubung." },
  missing_code: { ok: false, text: "Otorisasi gagal: kode dari marketplace tidak diterima." },
  auth_denied: { ok: false, text: "Otorisasi dibatalkan di halaman marketplace." },
  invalid_state: { ok: false, text: "Sesi penyambungan toko tidak valid atau sudah kedaluwarsa. Coba hubungkan ulang." },
  token_exchange_failed: { ok: false, text: "Koneksi belum berhasil dibuat. Coba hubungkan ulang." },
  token_missing: { ok: false, text: "Izin koneksi yang diterima belum lengkap. Coba hubungkan ulang." },
  save_failed: { ok: false, text: "Koneksi gagal disimpan. Hubungi admin." },
  missing_env: { ok: false, text: "Kredensial aplikasi belum dikonfigurasi di server." },
  missing_auth_url: { ok: false, text: "Penyambungan TikTok Shop belum dikonfigurasi. Hubungi admin." },
  shopee_missing_env: { ok: false, text: "Partner ID/Key Shopee belum dikonfigurasi di server." },
  shopee_token_exchange_failed: { ok: false, text: "Gagal menukar kode Shopee — coba hubungkan ulang." },
  shopee_authorize_disabled: { ok: false, text: "Penyambungan Shopee sedang dinonaktifkan. Hubungi admin." },
  account_frozen: { ok: false, text: "Toko dibekukan sehingga koneksi belum dapat diperbarui. Hubungi admin." },
  token_request_failed: { ok: false, text: "Gagal menghubungi server token TikTok — coba lagi." },
};

// Ambil daftar toko (tanpa setState — reusable dari effect & event handler).
const fetchStores = async (): Promise<StoreItem[]> => {
  const res = await authFetch("/api/stores"); // assuming we will have this API in next.js or we map to external api
  if (!res.ok) throw new Error("Failed to load stores");
  return ((await res.json()) as StoreItem[]) || [];
};

function StorePlatformLogo({ platform }: { platform?: string }) {
  return (
    <span aria-hidden="true" className={`flex h-10 w-12 shrink-0 items-center justify-center rounded-lg border border-border ${platform === "TIKTOK_SHOP" ? "bg-white" : platform === "SHOPEE" ? "bg-brand-shopee/10" : "bg-muted"}`}>
      {platform === "SHOPEE" ? <ShopeeLogo size={24} /> : platform === "TIKTOK_SHOP" ? <TikTokLogo size={24} /> : <ShoppingBag size={18} />}
    </span>
  );
}

export default function StoreIntegration() {
  const [stores, setStores] = useState<StoreItem[]>([]);
  // loading diinisialisasi true: spinner tampil sejak mount sampai load selesai,
  // sehingga effect tidak melakukan setState sinkron saat mount.
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [pushSavingId, setPushSavingId] = useState<string | null>(null);
  const pushInFlight = useRef(false);
  const [failedSyncIds, setFailedSyncIds] = useState<string[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<Pick<StoreItem, "id" | "name"> | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteNotice, setDeleteNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const deleteInFlight = useRef(false);

  useEffect(() => {
    // Banner hasil OAuth dibaca dari query string redirect callback
    // (?success / ?error=...), lalu dibersihkan dari URL.
    const params = new URLSearchParams(window.location.search);
    // Callback OAuth membawa brand tujuan (?brand=) — bila beda dgn brand
    // aktif, pindahkan dulu SEBELUM fetch daftar toko (localStorage dipakai
    // authFetch), supaya toko baru langsung terlihat tanpa reload/loop.
    const brandParam = params.get("brand");
    if (brandParam && brandParam !== getActiveBusinessId()) {
      setActiveBusinessId(brandParam);
    }
    const key = params.get("success") !== null ? "success" : params.get("error");
    if (key) {
      queueMicrotask(() =>
        setNotice(OAUTH_MESSAGES[key] ?? { ok: false, text: "Penyambungan toko belum berhasil. Coba hubungkan ulang." }),
      );
      const url = new URL(window.location.href);
      url.searchParams.delete("success");
      url.searchParams.delete("error");
      url.searchParams.delete("brand");
      window.history.replaceState(null, "", url.toString());
    } else if (brandParam) {
      const url = new URL(window.location.href);
      url.searchParams.delete("brand");
      window.history.replaceState(null, "", url.toString());
    }
    let cancelled = false;
    async function run() {
      try {
        const data = await fetchStores();
        if (!cancelled) setStores(data);
      } catch (e) {
        console.error("Gagal memuat toko:", e);
        if (!cancelled) setLoadError("Gagal memuat daftar toko dari server.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    run();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadStores = async () => {
    try {
      setLoadError(null);
      setStores(await fetchStores());
    } catch (e) {
      console.error("Gagal memuat toko:", e);
      setLoadError("Gagal memuat daftar toko dari server.");
    }
  };

  const handleSync = async (id: string) => {
    if (syncingId) return;
    setSyncingId(id);
    setNotice(null);
    try {
      const res = await authFetch(`/api/stores/${id}/sync`, { method: "POST" });
      const data = await res.json().catch(() => null) as { error?: string; message?: string; success?: boolean } | null;
      if (!res.ok || !data?.success) throw new Error(data?.error ?? "Pembaruan data belum berhasil.");
      setFailedSyncIds((ids) => ids.filter((storeId) => storeId !== id));
      setNotice({ ok: true, text: data.message ?? "Data produk toko selesai diperbarui." });
      await loadStores();
    } catch (e) {
      setFailedSyncIds((ids) => ids.includes(id) ? ids : [...ids, id]);
      setNotice({ ok: false, text: e instanceof Error ? e.message : "Gagal memperbarui data toko." });
    } finally { setSyncingId(null); }
  };

  const handlePushSetting = async (store: StoreItem, enabled: boolean) => {
    if (pushInFlight.current) return;
    pushInFlight.current = true;
    setPushSavingId(store.id);
    setNotice(null);
    try {
      const response = await authFetch(`/api/stores/${encodeURIComponent(store.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stockPushEnabled: enabled }) });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.success !== true || result.id !== store.id || result.stockPushEnabled !== enabled) throw new Error(result?.error ?? `Pengaturan push stok ${store.name} belum terkonfirmasi. Muat ulang daftar toko.`);
      setStores((current) => current.map((item) => item.id === store.id ? { ...item, stockPushEnabled: result.stockPushEnabled } : item));
      const text = `Push stok ${store.name} ${enabled ? "diaktifkan" : "dinonaktifkan"}. Periksa hasil pengiriman di Stok Pusat.`;
      setNotice({ ok: true, text });
      notify("success", text);
    } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : "Pengaturan push stok belum tersimpan." }); }
    finally { pushInFlight.current = false; setPushSavingId(null); }
  };

  const handleDelete = async () => {
    if (!deleteTarget || deleteInFlight.current) return;
    const target = deleteTarget;
    deleteInFlight.current = true;
    setDeletingId(target.id);
    setDeleteNotice(null);
    try {
      const res = await authFetch(`/api/stores/${target.id}`, {
        method: "DELETE",
        signal: AbortSignal.timeout(75_000),
      });
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const message = data && typeof data === "object" && "error" in data && typeof data.error === "string"
          ? data.error
          : "Gagal menghapus toko. Coba lagi.";
        throw new Error(message);
      }
      if (!data || typeof data !== "object" || !("success" in data) || data.success !== true) {
        throw new Error("Hasil penghapusan belum dapat dipastikan. Muat ulang daftar toko untuk memeriksa statusnya.");
      }
      setStores((current) => current.filter((store) => store.id !== target.id));
      const text = `Toko ${target.name} berhasil dihapus.`;
      setDeleteNotice({ ok: true, text });
      notify("success", text);
    } catch (e) {
      const text = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError" || e instanceof TypeError)
        ? "Respons penghapusan belum diterima. Muat ulang daftar toko untuk memeriksa statusnya sebelum mencoba lagi."
        : e instanceof Error ? e.message : "Gagal menghapus toko. Coba lagi.";
      setDeleteNotice({ ok: false, text });
      notify("error", text);
    } finally {
      deleteInFlight.current = false;
      setDeletingId(null);
      setDeleteTarget(null);
    }
  };

  const platformLabel = (platform?: string) =>
    platform === "SHOPEE" ? "Shopee" : platform === "TIKTOK_SHOP" ? "TikTok Shop" : (platform ?? "—");

  const [view, setView] = useState("all");
  const [search, setSearch] = useState("");
  const needsReview = (store: StoreItem) =>
    store.isFrozen || store.status !== "connected" || failedSyncIds.includes(store.id);
  const matchesView = (store: StoreItem, key: string) =>
    key === "all" || (key === "review" ? needsReview(store) : key === store.platform);
  const visible = stores.filter(store => matchesView(store, view) &&
    [store.name, store.businessName, platformLabel(store.platform)].some(value =>
      value?.toLowerCase().includes(search.trim().toLowerCase())));
  const filters = [
    ["all", "Semua toko"], ["review", "Perlu diperiksa"],
    ...Array.from(new Set(stores.flatMap(store => store.platform ? [store.platform] : [])))
      .map(platform => [platform, platformLabel(platform)]),
  ];

  return (
    <div className="flex flex-col h-full font-sans">
      {deleteNotice && <Feedback className="mb-4" variant={deleteNotice.ok ? "success" : "error"} title={deleteNotice.ok ? "Toko berhasil dihapus" : "Penghapusan toko belum berhasil"} description={deleteNotice.text} action={!deleteNotice.ok ? <Button variant="outline" onClick={loadStores}>Muat ulang daftar toko</Button> : undefined} />}
      {notice && <Feedback className="mb-4" variant={notice.ok ? "success" : "error"} title={notice.ok ? "Toko diperbarui" : "Koneksi belum berhasil"} description={notice.ok ? notice.text : friendlyError(notice.text, "Coba perbarui data toko lagi. Jika tetap gagal, periksa izin toko di marketplace.")} details={notice.ok ? undefined : notice.text} />}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <input type="search" value={search} onChange={e => setSearch(e.target.value)}
          aria-label="Cari toko atau marketplace" placeholder="Cari toko atau marketplace"
          className="h-10 w-full min-w-0 rounded-lg border bg-background px-3 text-sm sm:max-w-sm" />
        <button 
          onClick={() => setIsModalOpen(true)}
          className="bg-primary hover:bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-semibold transition-colors shrink-0"
        >
          Tambahkan Marketplace
        </button>
      </div>

      {!loading && !loadError && stores.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter akun">
          {filters.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}
              className="min-h-10 rounded-lg border px-3 text-sm aria-pressed:border-primary aria-pressed:bg-primary/5 aria-pressed:font-semibold">
              {label} · {stores.filter(store => matchesView(store, key)).length}
            </button>
          ))}
        </div>
      )}
      {/* Table Section */}
      <div className="flex-1 overflow-x-auto border border-border rounded-xl">
        <table className="w-full text-left border-collapse max-lg:block lg:table-fixed">
          <thead className="max-lg:sr-only">
              <tr className="bg-muted text-foreground text-xs uppercase border-b border-border">
                <th className="px-3 py-4 font-semibold w-[25%]">Nama Toko</th>
                <th className="px-3 py-4 font-semibold w-[20%]">Platform</th>
                <th className="px-3 py-4 font-semibold w-[20%]">Status</th>
                <th className="px-3 py-4 font-semibold w-[20%]">Sinkron Terakhir</th>
                <th className="px-3 py-4 font-semibold text-right w-[15%]">Atur</th>
              </tr>
            </thead>
            <tbody className="max-lg:block">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-6 py-6">
                    <div className="space-y-3" aria-busy="true">
                      {Array.from({ length: 4 }).map((_, i) => (
                        <div key={i} className="h-10 animate-pulse rounded-md bg-muted/60" />
                      ))}
                    </div>
                  </td>
                </tr>
              ) : loadError ? (
                <tr>
                  <td colSpan={5}><PageState variant="error" title="Toko belum dapat dimuat" description={loadError} action={<Button variant="outline" onClick={loadStores}>Coba lagi</Button>} /></td>
                </tr>
              ) : stores.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-6 py-8 text-center text-sm text-muted-foreground">Belum ada toko terhubung. Klik Tambahkan Marketplace di atas, pilih Shopee atau TikTok Shop, lalu berikan izin akses.</td>
              </tr>
            ) : (
              visible.length === 0 ? (
                <tr><td colSpan={5} className="p-5 text-sm">
                  Tidak ada toko sesuai filter.{" "}
                  <button type="button" className="font-medium text-primary underline" onClick={() => { setSearch(""); setView("all"); }}>Tampilkan semua</button>
                </td></tr>
              ) : visible.map((store) => (
                <tr key={store.id} className="border-b border-border transition-colors hover:bg-muted/40 [overflow-wrap:anywhere] max-lg:grid max-lg:grid-cols-1 max-lg:gap-2 max-lg:p-4 max-lg:[&>td]:block max-lg:[&>td]:p-0">
                  <td className="px-3 py-4">
                    <div className="flex items-center gap-3">
                      <StorePlatformLogo platform={store.platform} />
                      <span className="text-sm font-semibold text-foreground">{store.name}</span>
                    </div>
                  </td>
                  <td className="px-3 py-4">
                    <span className="text-sm text-foreground">{store.platform ? platformLabel(store.platform) : "—"}</span>
                    {store.scope && (
                      <div className="text-xs text-muted-foreground truncate max-w-[200px]" title={store.scope}>
                        {store.scope.split(",").length} izin akses (Scope)
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-4">
                    {failedSyncIds.includes(store.id) && <p className="mb-1 text-xs font-medium text-destructive">Pembaruan produk gagal</p>}
                    <StatusBadge status={store.isFrozen ? "inactive" : store.status === "expired" && store.canRefresh ? "pending" : store.status ?? "unlinked"} label={store.isFrozen ? "Dibekukan" : store.status === "connected" ? "Terhubung" : store.status === "expired" ? store.canRefresh ? "Menunggu pembaruan" : "Perlu dihubungkan ulang" : "Belum terhubung"} />
                    {!store.isFrozen && store.status === "expired" && store.canRefresh && (
                      <div className="mt-1 max-w-[240px] text-xs text-muted-foreground">Koneksi akan dicoba diperbarui otomatis saat data toko disinkronkan.</div>
                    )}
                    {store.businessName && (
                      <div className="text-xs text-muted-foreground mt-0.5">{store.businessName}</div>
                    )}
                    {store.stockPushEnabled !== undefined && ["SHOPEE", "TIKTOK_SHOP"].includes(store.platform ?? "") && (
                      <div className="mt-2 space-y-1.5">
                        <p className={`text-xs font-medium ${store.stockPushEnabled ? "text-success" : "text-muted-foreground"}`}>
                          Izin kirim stok {store.stockPushEnabled ? "aktif" : "nonaktif"}
                        </p>
                        <Button type="button" variant="outline" size="sm" aria-label={`${store.stockPushEnabled ? "Nonaktifkan" : "Aktifkan"} push stok ${store.name}`} disabled={pushSavingId !== null || store.isFrozen}
                          onClick={() => { void handlePushSetting(store, !store.stockPushEnabled); }}>
                          {pushSavingId === store.id ? "Menyimpan…" : `${store.stockPushEnabled ? "Nonaktifkan" : "Aktifkan"} izin stok`}
                        </Button>
                        <p className="max-w-60 text-xs text-muted-foreground">{store.stockPushEnabled ? "Pengiriman tetap mengikuti pengaturan server, brand, dan marketplace." : "Stok pusat tidak dikirim ke toko ini."}</p>
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-4">
                    <span className="text-sm text-foreground">
                      <span className="lg:hidden">Sinkron terakhir · </span>
                      {store.lastSyncAt && Number.isFinite(Date.parse(store.lastSyncAt))
                        ? new Date(store.lastSyncAt).toLocaleString("id-ID", {timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short"}) + " WIB"
                        : "Belum ada catatan"}
                    </span>
                  </td>
                  <td className="px-3 py-4">
                    <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                      {!store.isFrozen && store.authorizePath && ((store.status !== "connected" && !store.canRefresh) || failedSyncIds.includes(store.id)) && (
                        <button
                          onClick={() => {
                            const url = new URL(store.authorizePath!, window.location.origin);
                            url.searchParams.set("businessId", getActiveBusinessId());
                            window.location.assign(url.href);
                          }}
                          className="text-xs font-semibold text-primary-foreground bg-primary hover:bg-primary px-3 py-1.5 rounded transition-colors"
                          title="Hubungkan ulang via OAuth"
                        >
                          Hubungkan ulang
                        </button>
                      )}
                      <button 
                        onClick={() => handleSync(store.id)}
                        aria-label={`Perbarui data ${store.name}`}
                        disabled={syncingId !== null || store.isFrozen || (store.status !== "connected" && !store.canRefresh)}
                        className="inline-flex min-h-10 items-center gap-1.5 border px-2 text-xs text-foreground hover:bg-muted rounded transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                        title={syncingId === store.id ? "Memperbarui data produk…" : "Perbarui Data Produk Toko"}
                      >
                        <RefreshCw size={16} className={syncingId === store.id ? "animate-spin" : ""} /> Perbarui produk
                      </button>
                      <button 
                        type="button"
                        onClick={() => { setDeleteNotice(null); setDeleteTarget({ id: store.id, name: store.name }); }}
                        aria-label={`Hapus ${store.name}`}
                        disabled={deletingId !== null || syncingId !== null}
                        className="ms-auto inline-flex min-h-10 items-center gap-1.5 px-2 text-xs text-destructive hover:bg-muted rounded transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                        title="Hapus"
                      >
                        <Trash2 size={16} /> Hapus
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => { if (!open && !deleteInFlight.current) setDeleteTarget(null); }}
        title="Hapus toko ini?"
        desc={`Hapus toko ${deleteTarget?.name ?? ""} beserta pesanan dan mapping produk terkait dari Maxius? Produk master dan stok gudang tetap disimpan.`}
        confirmText={deletingId ? "Menghapus toko…" : "Hapus"}
        destructive
        isLoading={deletingId !== null}
        handleConfirm={() => { void handleDelete(); }}
      >
        {deletingId && <p role="status" className="text-sm text-muted-foreground">Sedang menghapus data toko. Tunggu hingga proses selesai.</p>}
      </ConfirmDialog>
      {isModalOpen && <AddMarketplaceModal onClose={() => setIsModalOpen(false)} />}
    </div>
  );
}
