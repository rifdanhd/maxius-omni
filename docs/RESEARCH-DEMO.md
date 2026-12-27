# MAXIUS Research Edition — audit teknis dan verifikasi penelitian

Muhammad Rifdan Dermawan · 23552011274 · Universitas Teknologi Bandung · Teknik Informatika  
Objek: UMKM Maxspeed Indonesia · Metode pengembangan RAD  
Judul: Rancang Bangun dan Evaluasi Konsistensi Stok Inventori Web Multi-Marketplace (Studi Kasus: UMKM Maxspeed Indonesia).

## 1. Lingkungan dan batas keamanan

- Branch penelitian: `feat/demo-skripsi-maxspeed`. Jangan merge/deploy production dari branch ini.
- Native lokal pada `http://127.0.0.1:3100/research`, PostgreSQL 16 terpisah di port 55432; role `maxius_research`, database `maxius_research_demo`. Mode `RESEARCH_DEMO_MODE=1`, `NEXT_PUBLIC_RESEARCH_DEMO=1`, APP_ORIGIN loopback. Rahasia berbeda dari produksi, worker produksi dimatikan. Jangan menyalin .env produksi.
- Docker Compose internal network merupakan isolasi jaringan yang lebih kuat. Native lokal **bukan** jaringan terisolasi Docker; tidak menggunakan token atau provider client. API penelitian memeriksa role Admin Demo, business ID dan isDemo, nama/role/host DB, serta tidak adanya token atau kredensial akun.
- 4 Shopee: Maxspeed Indonesia, Raxen Indonesia, Kaos Kaki Sport, Elite Sock. 4 TikTok Shop: Maxspeed Indonesia, Raxen.id, Kaos Kaki Sport, Elite Sock. Seed baru memberi nama sesuai; untuk database lokal lama gunakan Pengaturan Demo → Selaraskan nama akun penelitian (tidak perlu seed ulang). Satu saldo pusat per varian, bukan penjumlahan stok kanal.
- Data master contoh adalah sintetis (6 varian); angka 240/999/8888 adalah reproduksi satu acuan observasi pada brief penelitian, bukan sampel observasi lengkap. Jangan menyebutnya statistik lapangan atau hasil integrasi nyata. Pencocokan 10 baris tabel observasi skripsi belum dilakukan; file observasi harus disediakan dan disamarkan.
- Database awal kosong pernah disiapkan terpisah; tidak ada perubahan Prisma schema dalam patch ini. Jangan reset/hapus data tanpa verifikasi backup. Reset UI hanya contoh observasi 240/999/8888 dengan mutasi tercatat; tidak menghapus bukti, order atau fixture.

## 2. Hasil audit rancangan dan implementasi

| Area | Bukti kode | Keputusan |
| --- | --- | --- |
| Saldo pusat | Prisma ProductVariant.stock, safetyStock; ProductMapping (accountId, channelSku) unik | Stok tersedia = maks(0, saldo pusat - pengaman). Saldo pusat sudah dikurangi pada alokasi, tidak dikurangi lagi saat pengiriman. |
| Version dan OCC | ProductVariant.version; updateMany bersyarat id/version/safetyStock dan stock >= qty + safetyStock; version trigger DB | Baca ulang pada konflik; maksimum 4 percobaan; verifikasi version akhir aktual. Jalur produksi lama tidak diubah. |
| Idempotensi | Order.id stabil; StockLedger unique(reason, referenceId, variantId); ReturnRequest unique(accountId, externalReturnId) | Pesanan dan perubahan stok atomik; permintaan sama tidak mengurangi ulang. Tolak ID digunakan ulang dengan input berbeda. |
| Siklus lifecycle | lib/research/order-lifecycle.ts | Demo single-SKU: alokasi, reject, replay, pengiriman, pembatalan sebelum kirim, aju retur, terima & verifikasi layak jual. Kunci order mengurutkan transition; CAS pada varian dan ledger konsisten. |
| Outbox | Trigger SQL StockLedger_transactional_outbox; StockOutbox.eventKey unik | Ledger dan outbox satu transaksi; tes menghitung jumlah outbox vs ledger. Mock worker scoped bisnis/varian, tidak mengubah saldo internal. |
| Penyesuaian | recordManualStockMovement + note; setDemoSafetyStock | Alasan wajib, guard stok pengaman, ledger perubahan fisik dan pengaman. |
| Evaluasi | SyncLog kind RESEARCH_RUN; Evidence | Simpan commit bila tersedia, timestamp, version awal/akhir, mutasi aktual, durasi, status dan referensi; ekspor CSV. Data historis sebelum fitur baru mungkin belum memiliki version/commit. |
| UI | /research, sidebar dan lab | 13 menu, tabel pencarian/pagination, notifikasi stok rendah, form order terpetakan, lifecycle, batch 10x. |

**Catatan batas:** status pesanan simulasi adalah keputusan lokal, bukan webhook HTTP atau status yang dikonfirmasi provider. Retur demo mengasumsikan seluruh item satu SKU dan operator mengonfirmasi fisik/kelayakan. Tidak menguji retur sebagian/multi-SKU. Jalur production service cancellation/return dan fulfillment tidak diubah; tidak disertifikasi aman hanya karena demo lulus. Sinkronisasi ulang mock menerapkan angka absolut stok tersedia.

## 3. Matriks uji dan cakupan

| ID | Skenario | Cakupan/bukti yang harus diperiksa |
| --- | --- | --- |
| U01 | Pemetaan dua kanal | DB mapping, seller SKU tetap dibedakan dari ID kanal |
| U02 | Barang masuk | Mutasi +10 dan saldo 250 |
| U03 | Alokasi normal | DB order 10, stok 240→230, version 1→2 |
| U04 | 2 order 4 unit / stok 5 | Satu alokasi, satu ditolak, stok 1, version 2, satu ledger -4 |
| U05 | 5 dan 10 serentak | Dua set percobaan; saldo 0, masing-masing 4/9 alokasi |
| U06 | Replay identitas order yang sama | Jalur service/DB; status PARTIAL sampai webhook HTTP asli diuji |
| U07 | Status tidak berurutan | Service pembatalan sebelum pemrosesan; PARTIAL (bukan webhook HTTP) |
| U08 | Stok 2, order 3 | Tolak lokal dan saldo/version tidak berubah |
| U09 | Mock pengiriman berhasil | Outbox/job serta snapshot model mock |
| U10 | Timeout lalu retry | Mock worker, tidak membuktikan API resmi |
| U11 | Retry setelah stok berubah | Mock terbaru; PARTIAL untuk pusher produksi |
| U12 | Sukses tetapi snapshot beda | Mock mendeteksi ketidaksesuaian |
| U13 | Verifikasi readback | Baca ulang DB snapshot mock pada pasangan valid; **API resmi belum diuji** |
| U14 | Worker berhenti pulih | Simulasi job PROCESSING usang; PARTIAL, bukan penghentian proses worker fisik |
| U15 | Pengiriman | Alokasi sekali, pengiriman berulang tidak mengubah saldo/version |
| U16 | Pembatalan duplikat | Dua event serentak dan replay alokasi, satu restore |
| U17 | Retur | Pengajuan tanpa mutasi, penerimaan layak jual memulihkan tepat sekali |
| U18 | Pengaman | Barang masuk, set safety, reject 6 dan alokasi 5 pada stok tersedia 5 |

PASS hanya berarti assertion pada service/DB/mock yang tercapai. PARTIAL dan NOT_TESTED tidak boleh disatukan sebagai lulus. UAT, black-box perangkat riil, HTTP webhook provider, readback API asli, verifikasi pemetaan dengan ground truth dan observasi lapangan masih terpisah.

## 4. Cara memperoleh bukti

- Jalankan pada Mac dengan Node 22 dan DB demo, jangan libatkan VPS produksi. Lokal UI: Laboratorium Pengujian → Jalankan skenario; Ulangi 10×; Jalankan Semua Pengujian (190 percobaan: 18 × 10 dan U05 tambahan 10 untuk tingkat konkurensi kedua). Batch berjalan berurutan; hanya permintaan di dalam skenario konkurensi yang paralel. Hentikan setelah percobaan aktif jika diperlukan.
- CI `scripts/test-research-demo.mts` menjalankan 10 pengulangan semua skenario dan kedua ukuran batch U05, satu U03 tambahan TikTok. Assertion U04 memeriksa saldo/version/mutasi aktual. `scripts/test-research-browser.mts` menguji login, pembuatan pesanan, replay, pengiriman/retur, ekspor CSV, dan penolakan request provider. CI menggunakan DB disposable; hasil tidak sama dengan percobaan Mac.
- Pada lokal, jangan jalankan seed ulang untuk menyelaraskan label (seed merotasi password). Backup dan verifikasi sebelum setiap perubahan data yang berisiko.
- Ekspor CSV dari Hasil Evaluasi Penelitian, simpan bersama commit Git, screenshot dan catatan konfigurasi. Artefak CI `research-evidence-ci.json` adalah JSON aktual jika workflow selesai. Jangan mengisi hasil sebelum pengujian selesai. PDF/Excel khusus belum dibuat.
- Metrik: selisih absolut |stok tersedia - snapshot| hanya untuk pasangan valid; persentase = pasangan sesuai / pasangan valid; akurasi = mapping fixture benar / mapping fixture diuji; verifikasi mock = snapshot sesuai dengan job sukses / job sukses. Durasi = waktu observasi lokal, bukan latency live. Perbandingan sebelum/sesudah hanya agregat percobaan yang menyimpan kedua nilai.
- Kekurangan: full reset data tidak diimplementasikan; bukti eksekusi lokal harus dikonfirmasi setelah pull dan pengujian. Native tidak membatasi egress di tingkat OS. Tidak ada laporan keberhasilan fiktif.

## 5. Prosedur konfigurasi demo

Gunakan env privat lokal yang sudah disiapkan `~/.maxius-research-local/local.env` dan Node 22. Buka hanya loopback. Login admin-demo dengan password lokal. Jangan masukkan nilai rahasia ke Git maupun chat. Untuk Compose, buat .env.research privat dengan RESEARCH_DB_PASSWORD, RESEARCH_POSTGRES_PASSWORD, JWT_SECRET, PII_ENC_KEY, RESEARCH_ADMIN_PASSWORD acak. `docker compose --env-file .env.research -f compose.research.yml up --build -d` hanya pada komputer/VM terpisah dengan kapasitas cukup.
