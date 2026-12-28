ALTER TABLE "MasterProduct" ADD COLUMN "masterSku" TEXT;
CREATE UNIQUE INDEX "MasterProduct_businessId_masterSku_key" ON "MasterProduct"("businessId", "masterSku");
