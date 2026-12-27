-- Cascade bersih-bersih: hapus antrean review & master SKU key saat produk/varian/mapping dihapus
ALTER TABLE "MasterSkuKey" DROP CONSTRAINT "MasterSkuKey_variantId_fkey";
ALTER TABLE "MasterSkuKey" ADD CONSTRAINT "MasterSkuKey_variantId_fkey"
  FOREIGN KEY ("variantId") REFERENCES "ProductVariant"(id)
  ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "SkuMappingReview" DROP CONSTRAINT "SkuMappingReview_mappingId_fkey";
ALTER TABLE "SkuMappingReview" ADD CONSTRAINT "SkuMappingReview_mappingId_fkey"
  FOREIGN KEY ("mappingId") REFERENCES "ProductMapping"(id)
  ON UPDATE CASCADE ON DELETE CASCADE;
