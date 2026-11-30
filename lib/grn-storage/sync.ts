import { prisma } from "@/lib/prisma";
import { syncGrnStorageInvoiceCore } from "@/lib/grn-storage/sync-core";

export type GrnStorageInvoiceInput = Parameters<typeof syncGrnStorageInvoiceCore>[1];

export async function syncGrnStorageInvoice(input: GrnStorageInvoiceInput) {
  return syncGrnStorageInvoiceCore(prisma, input);
}
