import ExcelJS from "exceljs";
import type { WarehouseReadiness } from "./warehouse-readiness.service";

export async function warehouseWorksheet(data: WarehouseReadiness) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Hitung fisik", { views: [{ state: "frozen", xSplit: 1, ySplit: 1 }] });
  const headers = [
    "SKU pusat",
    "Produk",
    "Varian",
    "Atribut toko untuk ditinjau",
    "Gudang",
    "Jumlah fisik layak jual",
    "Alokasi aktif di gudang",
    "Cadangan",
    "Tanggal dan jam hitung",
    "Petugas",
    "ID varian",
  ];
  sheet.columns = headers.map((header, i) => ({
    header,
    width: [24, 42, 25, 40, 24, 21, 21, 16, 25, 24, 34][i],
  }));
  for (const r of data.rows) {
    sheet.addRow([
      r.sku,
      r.name,
      r.variantName,
      r.attributes.join(" | ").slice(0, 32000),
      data.summary.warehouses.length === 1 ? data.summary.warehouses[0] : null,
      null,
      null,
      null,
      null,
      null,
      r.id,
    ]);
  }
  for (const col of [1, 11]) sheet.getColumn(col).numFmt = "@";
  sheet.getRow(1).height = 32;
  sheet.getRow(1).eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF19394B" } };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { vertical: "middle", wrapText: true };
  });
  sheet.autoFilter = "A1:K1";
  sheet.eachRow((row, i) => {
    if (i === 1) return;
    for (const col of [6, 7, 8]) {
      const cell = row.getCell(col);
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF1DA" } };
      cell.dataValidation = {
        type: "whole",
        operator: "greaterThanOrEqual",
        formulae: [0],
        allowBlank: true,
        showErrorMessage: true,
        error: "Isi bilangan bulat nol atau lebih.",
      };
    }
  });
  const guide = book.addWorksheet("Panduan");
  guide.getColumn(1).width = 110;
  for (const text of [
    "Petunjuk hitung gudang",
    "Satu baris untuk satu SKU pusat. Pisahkan barang berbeda warna, ukuran, atau isi paket sebelum dihitung.",
    "Hitung fisik layak jual termasuk barang pesanan yang masih di gudang. Catat alokasi aktif dan cadangan terpisah.",
    "Isi 0 bila sudah dihitung dan kosong. Biarkan sel kosong bila belum dihitung. Jangan menjumlahkan stok toko.",
    "Periksa pesanan yang sudah memotong saldo sebelum mencatat hasil di MAXIUS. Jangan mengurangi pesanan dua kali.",
    "Lembar ini untuk petugas. Tidak untuk diimpor langsung.",
  ])
    guide.addRow([text]);
  guide.getRow(1).font = { bold: true };
  return book.xlsx.writeBuffer();
}
