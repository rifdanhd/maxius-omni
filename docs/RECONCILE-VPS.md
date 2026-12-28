# Review pemulihan kode VPS lama (2026-12-27)

Base: 3259124319c4f6bc3a3792fb8617e0b9964687dd (image Dokploy lama).
Branch: fix/reconcile-vps-production. Tidak untuk deployment otomatis.

- Patch VPS: 6 file UI/tema, fallback Shopee get_shop_info, coalescing SyncJob,
  skema FK cascade; dua test Shopee tambahan.
- Test katalog: hapus konfigurasi PostgreSQL admin hardcoded; wajib env test.
- Enqueue: retry maksimal 3 kali bila worker/penulis bersamaan mengubah PENDING;
  tetap tidak melempar pada kegagalan enqueue. Test konkurensi dasar bukan bukti
  tidak ada semua kemungkinan race, termasuk urutan nilai berbeda.
- Migrasi 20261031000000_cascade_sku_orphans/migration.sql disalin byte-for-byte,
  SHA256 54f171ae5039febb4819efd21efe2cab914ef4635aee2d7c0a633493aa328e5b.
  Audit agent VPS sebelumnya melaporkan sudah diterapkan pada produksi; sebelum
  merge/deploy, verifikasi kembali checksum, finished_at, rolled_back_at dan FK
  aktual dengan SELECT-only, juga verifikasi pada database test baru. Cascade
  menghapus key/review saat parent dihapus; review implikasi bisnis diperlukan.
  Jangan menjalankan migrate resolve/reset/deploy pada produksi untuk reconcile ini.
- CI memakai runner GitHub-hosted dan PostgreSQL service sintetis. Tidak memakai
  secret produksi, SSH, GHCR write, webhook Dokploy, atau database nyata.
  Jangan jalankan test integration di VPS produksi.
- Belum ada approval untuk merge/deploy, aktivasi auto-sync, atau backfill mapping.
