-- Phase C: hold history for Discontinued Items lines. New table only; existing rows are unchanged.
CREATE TABLE "DiscontinuedItemHoldEvent" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "event" TEXT NOT NULL,
    "oldValue" TEXT,
    "newValue" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiscontinuedItemHoldEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DiscontinuedItemHoldEvent_itemId_at_idx" ON "DiscontinuedItemHoldEvent"("itemId", "at");

ALTER TABLE "DiscontinuedItemHoldEvent" ADD CONSTRAINT "DiscontinuedItemHoldEvent_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "DiscontinuedItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
