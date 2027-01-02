# Backup & Rollback — Fase 2 Perbaikan Arsip/Sync Shopee

Perubahan Fase 2 tidak menambah migrasi Prisma/skema. Yang berubah hanya kode
(`fix/shopee-import-archive`):

- impor & sinkron Shopee mengarsipkan varian (`ProductVariant.isArchived = true`)
  dan menandai mapping `ProductMapping.platformStatus = 'UNMATCHED'` untuk listing
  yang benar-benar nonaktif/hilang;
- status listing nonaktif disimpan apa adanya (`UNLIST`, `BANNED`, `REVIEWING`,
  `SELLER_DELETE`, `SHOPEE_DELETE`);
- impor Shopee dari UI wajib konfirmasi (`confirmCreateMasters: true`);
- sinkron Shopee mendukung `dryRun: true`.

Karena hanya kode, rollback aplikasi cukup kembali ke image/commit sebelumnya.
Rollback data hanya diperlukan bila hasil arsip/`UNMATCHED` salah.

## 1. Backup sebelum deploy / menjalankan sinkron penuh

Jalankan di server yang memiliki akses PostgreSQL produksi. Ganti `$POSTGRES_URL`
dengan URL produksi (jangan commit/tulis ke log).

```bash
set -euo pipefail
TS=$(date +%Y%m%d-%H%M%S)
mkdir -p backups
# 1) Dump penuh (custom format, bisa dipilih tabel saat restore)
pg_dump "$POSTGRES_URL" -Fc -f "backups/maxius-pre-shopee-fase2-$TS.dump"
sha256sum "backups/maxius-pre-shopee-fase2-$TS.dump" > "backups/maxius-pre-shopee-fase2-$TS.dump.sha256"
ls -lh "backups/maxius-pre-shopee-fase2-$TS.dump"
```

Verifikasi dump bisa dibaca (tanpa mengubah produksi):

```bash
pg_restore --list "backups/maxius-pre-shopee-fase2-$TS.dump" | head -20
```

Opsional — snapshot tabel yang paling terdampak (untuk rollback selektif):

```bash
psql "$POSTGRES_URL" -v ON_ERROR_STOP=1 -c "
  CREATE TABLE IF NOT EXISTS \"_backup_mapping_$TS\" AS TABLE \"ProductMapping\";
  CREATE TABLE IF NOT EXISTS \"_backup_variant_$TS\" AS TABLE \"ProductVariant\";
"
```

Simpan dump di dua lokasi (server + storage terpisah). Jangan lanjut deploy/sinkron
bila ukuran dump 0 byte atau `pg_restore --list` gagal.

## 2. Urutan aman setelah deploy

1. Jalankan sinkron Shopee dalam **mode simulasi** (dry-run) dulu:
   UI Produk Marketplace › Shopee › Sinkronkan → centang **Mode simulasi (dry-run)**.
   Atau API:
   ```bash
   curl -sS -X POST "$APP_ORIGIN/api/marketplace/shopee/products/sync" \
     -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"accountIds":["<accountId>"],"dryRun":true}'
   ```
   Periksa `accounts[].willArchive` (channelSku, SKU varian, alasan). Tidak ada
   data yang berubah pada tahap ini.
2. Pastikan daftar `willArchive` sesuai dugaan (tidak ada varian yang masih aktif
   di toko lain; arsip hanya bila semua mapping varian nonaktif).
3. Baru jalankan sinkron tanpa dry-run.

## 3. Rollback aplikasi (kode/image)

Karena tidak ada migrasi skema, rollback tidak memerlukan `prisma migrate`:

- Image Docker: deploy ulang tag sebelumnya, mis.
  `ghcr.io/rifdanhd/maxius-omni:<commit-sebelumnya>`, lalu restart service.
- Git: `git revert <commit-fase2>` di branch rilis, atau checkout commit
  sebelumnya dan jalankan build/deploy normal.

Tidak perlu menyentuh database untuk rollback kode.

## 4. Rollback data (bila hasil arsip/UNMATCHED salah)

Pilihan A — restore selektif dari tabel backup (disarankan; tidak menimpa data lain):

```bash
psql "$POSTGRES_URL" -v ON_ERROR_STOP=1 <<SQL
BEGIN;
-- contoh: pulihkan mapping yang berubah sejak snapshot
UPDATE "ProductMapping" pm
SET "platformStatus" = b."platformStatus",
    "platformStatusRaw" = b."platformStatusRaw",
    "lastSyncedAt" = b."lastSyncedAt"
FROM "_backup_mapping_$TS" b
WHERE pm.id = b.id AND pm."accountId" IN ('<accountId>');
UPDATE "ProductVariant" pv
SET "isArchived" = b."isArchived"
FROM "_backup_variant_$TS" b
WHERE pv.id = b.id;
COMMIT;
SQL
```

Pilihan B — restore penuh dari dump (menimpa seluruh database; semua perubahan
setelah dump akan hilang, hanya untuk darurat):

```bash
# Hentikan aplikasi/worker dulu agar tidak ada penulisan selama restore.
gunzip -c backups/pre-deploy-<timestamp>.sql.gz | psql "$POSTGRES_URL"
# atau untuk dump custom:
pg_restore --clean --if-exists --no-owner -d "$POSTGRES_URL" \
  "backups/maxius-pre-shopee-fase2-$TS.dump"
```

Pilihan C — koreksi manual terarah tanpa backup tabel:

```sql
-- Pulihkan varian yang terlanjur diarsipkan (periksa daftar dulu!)
SELECT id, sku, "isArchived" FROM "ProductVariant" WHERE id IN ('<variantId>');
UPDATE "ProductVariant" SET "isArchived" = false WHERE id IN ('<variantId>');
-- Pulihkan status mapping yang terlanjur UNMATCHED:
SELECT id, "channelSku", "platformStatus" FROM "ProductMapping" WHERE id IN ('<mappingId>');
UPDATE "ProductMapping" SET "platformStatus" = 'NORMAL' WHERE id IN ('<mappingId>');
```

Selalu jalankan `BEGIN; ... COMMIT;` dan hitung baris terdampak sebelum commit.
Setelah rollback data, jalankan ulang dry-run untuk memastikan rencana arsip sudah
sesuai sebelum sinkron berikutnya.
