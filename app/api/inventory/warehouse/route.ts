import { withAuth } from "@/lib/utils/api";
import { warehouseReadiness } from "@/lib/services/warehouse-readiness.service";
import { warehouseWorksheet } from "@/lib/services/warehouse-worksheet.service";

export const GET = withAuth(async (req) => {
  const params = new URL(req.url).searchParams;
  const data = await warehouseReadiness(req.businessId, params);
  const headers = { "Cache-Control": "private, no-store" };
  if (params.get("format") !== "xlsx") return Response.json(data, { headers });
  if (data.total > 20000)
    return Response.json(
      { error: "Batasi pencarian hingga 20.000 varian per lembar." },
      { status: 400, headers },
    );
  if (data.summary.warehouses.length !== 1)
    return Response.json({ error: "Lembar ini memerlukan satu gudang terdaftar." }, { status: 409, headers });
  return new Response(new Uint8Array(await warehouseWorksheet(data)), {
    headers: {
      ...headers,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="MAXIUS-Hitung-Gudang.xlsx"',
    },
  });
});
