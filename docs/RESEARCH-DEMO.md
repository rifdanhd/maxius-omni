# Maxius — Demo Penelitian Maxspeed
Muhammad Rifdan Dermawan · 23552011274 · Teknik Informatika UTB
RAD / kuantitatif deskriptif. Baseline deploy/dokploy 3259124; perubahan VPS belum di-commit tidak termasuk.

## Isolasi
Jangan salin .env produksi. Buat PostgreSQL **instance terpisah**, role maxius_research tanpa hak ke produksi, DB maxius_research_demo, rahasia JWT/PII baru. Atur RESEARCH_DEMO_MODE=1, NEXT_PUBLIC_RESEARCH_DEMO=1 saat build, POSTGRES_URL khusus, RESEARCH_ADMIN_PASSWORD panjang acak. Jangan konfigurasi kredensial marketplace. Gunakan ACL jaringan staging untuk menolak egress marketplace dan akses DB produksi. Tidak boleh menjalankan worker produksi.
Proxy membatasi route API ketika mode aktif; guard DB memeriksa nama database dan role (bukan pengganti isolasi jaringan). Hanya Admin Demo yang dapat mengakses API penelitian. CI menggunakan PostgreSQL disposable. Tidak ada deploy otomatis.
Jalankan npm ci, npx prisma migrate deploy, npx tsx scripts/seed-research-demo.mts, npm run build, npm start. Masuk admin-demo memakai password yang ditetapkan operator. Seed idempoten terhadap data; password dirotasi setiap seed.

## Matriks audit dan ruang lingkup
- RM1: contoh observasi 240/999/8888 (selisih 759/8648), replika sintetis, snapshot aktual dari DB; data fisik aktual perlu observasi lapangan.
- RM2: ProductVariant, ProductMapping, StockLedger, SyncJob dan StockOutbox sudah tersedia. SKU numerik kanal bukan seller SKU. Demo menggunakan UI penelitian di shell MAXIUS; manual mapping, stok masuk/keluar, snapshot mock, histori, order fixture, delapan akun.
- RM3: bukti percobaan persisten di SyncLog kind RESEARCH_RUN; CSV. Tidak ada hasil UAT yang direkayasa.
- OCC: migration lama sudah punya trigger increment version; atomicDeduct produksi menggunakan conditional decrement + lock order + unique ledger. Demo menambah perbandingan version, safetyStock, retry maksimal 3 setelah percobaan awal. Konflik yang berakhir rollback belum memiliki log durable terpisah.
- U01-U05/U08: fixture nyata, pemetaan, service stok dan order, concurrency. U05 pilih 5 atau 10; U04 5 unit dan 2x4. U06/U07: pengujian service, belum webhook HTTP end-to-end (PARTIAL). U09/U10/U12: worker dengan adapter mock; U11 retry dengan pembacaan stok terkini oleh mock (PARTIAL); U14 simulasi job usang, bukan kill proses sungguhan (PARTIAL). U13 NOT_TESTED. Rekonsiliasi snapshot manual hanya mock; bukan bukti readback resmi.
- Pengulangan: masing-masing run membuat fixture baru. Minimal 10 ulangan skenario kritis sesuai BAB III sebelum evaluasi akhir; CI hanya smoke test awal. UAT dan black box perangkat nyata harus dilakukan terpisah.
- Rumus proposal: Ds=|Sa-Sh|; Dl=|S0+sum M-Sa|; Di=|Sm,i-Sa,i|; konsistensi Ns/Nv. UI awal menghitung selisih dan persentase snapshot dari pasangan valid yang tersedia. Akurasi mapping terhadap ground truth, waktu konsistensi berdasarkan readback, recovery, duplicate/negative agregat lintas percobaan dan grafik evaluasi terpisah masih perlu dilengkapi. PASS hanya berarti kriteria service simulasi yang benar-benar diuji, bukan UAT atau live.
- Reset contoh observasi hanya mengubah satu varian dan dua snapshot; hasil run tidak dihapus. Dataset lengkap/reset penuh, stok pengaman edit, status review terstruktur, validasi mapping reference ground truth, order/webhook HTTP, transactional outbox drain teruji, UI E2E, dan pengujian regresi penuh masih perlu penyelesaian.
