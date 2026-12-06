import { NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/utils/api";
import { pullShopeeCatalog } from "@/lib/services/shopee-catalog-pull.service";

const input = z.object({
  accountId: z.string().min(1).max(128),
  cursor: z.object({ statusIndex: z.number().int().min(0).max(5), offset: z.number().int().min(0).max(1_000_000) }).strict().optional(),
}).strict();

export const POST = withAuth(async (req) => {
  const body = input.parse(await req.json());
  try {
    const result = await pullShopeeCatalog(req.businessId, body.accountId, body.cursor ?? { statusIndex: 0, offset: 0 });
    if (!result) return NextResponse.json({ error: "Toko Shopee tidak ditemukan pada bisnis aktif." }, { status: 404 });
    return NextResponse.json(result);
  } catch (error) {
    console.error("[Shopee] catalog pull failed", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, error: "Data produk belum berhasil diambil. Progres tersimpan; coba lagi atau periksa koneksi toko." }, { status: 502 });
  }
});
