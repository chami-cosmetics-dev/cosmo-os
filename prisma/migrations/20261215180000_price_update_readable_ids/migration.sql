-- Persistent document numbers; preserve internal keys and all existing links.
ALTER TABLE "PriceUpdateRequest" ADD COLUMN "requestNumber" INTEGER;
CREATE SEQUENCE "PriceUpdateRequest_requestNumber_seq" OWNED BY "PriceUpdateRequest"."requestNumber";
WITH numbered AS (
  SELECT "id", ROW_NUMBER() OVER (ORDER BY "createdAt", "id")::INTEGER AS number
  FROM "PriceUpdateRequest"
)
UPDATE "PriceUpdateRequest" AS request SET "requestNumber" = numbered.number
FROM numbered WHERE request."id" = numbered."id";
SELECT setval('"PriceUpdateRequest_requestNumber_seq"',
  COALESCE(MAX("requestNumber"), 0) + 1, false) FROM "PriceUpdateRequest";
ALTER TABLE "PriceUpdateRequest" ALTER COLUMN "requestNumber" SET DEFAULT nextval('"PriceUpdateRequest_requestNumber_seq"');
ALTER TABLE "PriceUpdateRequest" ALTER COLUMN "requestNumber" SET NOT NULL;
CREATE UNIQUE INDEX "PriceUpdateRequest_requestNumber_key" ON "PriceUpdateRequest"("requestNumber");
