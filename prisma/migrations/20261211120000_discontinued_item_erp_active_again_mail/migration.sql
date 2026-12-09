-- Phase E: when the weekly active-again mail reported a line's "enabled again in ERP" closing.
-- New nullable column only; existing rows are unchanged.
ALTER TABLE "DiscontinuedItem" ADD COLUMN "erpActiveAgainNotifiedAt" TIMESTAMP(3);
