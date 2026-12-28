/**
 * Saved copy of a slow item report. Built nightly into private Cloudinary storage;
 * a download reuses it and rebuilds only what changed since.
 */
import { gunzipSync, gzipSync } from "node:zlib";

import { readStoredRawFile, replaceStoredRawFile } from "@/lib/file-storage";
import { resolveCustomerPhone } from "@/lib/order-sms-resolvers";
import { attachSlimOrderRawPayloads } from "@/lib/orders/slim-raw-payload";
import { prisma } from "@/lib/prisma";
import { dumpPhoneKeys } from "@/lib/reports/dump-contact-fields";

/** One order: id, customer phone, and its CSV rows as cells in header order. */
export type SnapshotOrder = [id: string, phone: string, rows: string[][]];
export type DumpSnapshot = { builtAt: string; headers: string[]; orders: SnapshotOrder[] };

/** Stored files are capped at 10 MB; warn while there is still room to act. */
const SNAPSHOT_SIZE_WARN_BYTES = 8 * 1024 * 1024;
export const SNAPSHOT_MAX_AGE_MS = 36 * 60 * 60 * 1000;
/** Past these, rebuilding is no quicker than a full live download. */
export const SNAPSHOT_MAX_CHANGED_ORDERS = 4000;
export const SNAPSHOT_MAX_CHANGED_PHONES = 8000;

/** Opt-in: saving customer data to hosted storage is a deliberate step, not a side effect of deploying. */
export function isSnapshotStorageConfigured() {
  return process.env.REPORTS_SNAPSHOT_ENABLED === "1";
}

/** Which saved report: the 360-day item report, the 90-day invoice report (Dump 2) or the 90-day item report (Dump 3). */
export type SnapshotKind = "item-360" | "invoice-90" | "item-90";

const publicId = (companyId: string, kind: SnapshotKind) =>
  kind === "item-360"
    ? `cosmo-os/report-snapshots/${companyId}/invoice-item-warehouse-360.json.gz`
    : `cosmo-os/report-snapshots/${companyId}/${kind === "item-90" ? "invoice-item-last-90" : "invoice-last-90"}.json.gz`;

export async function saveDumpSnapshot(companyId: string, kind: SnapshotKind, snapshot: DumpSnapshot) {
  const bytes = gzipSync(JSON.stringify(snapshot));
  const size = `${kind} saved file is ${(bytes.length / 1024 / 1024).toFixed(1)} MB of the 10 MB limit`;
  if (bytes.length > SNAPSHOT_SIZE_WARN_BYTES) console.warn(`[report-snapshot] ${size}: split it before uploads start failing`);
  else console.log(`[report-snapshot] ${size}`);
  await replaceStoredRawFile(publicId(companyId, kind), bytes);
}

export async function loadDumpSnapshot(companyId: string, kind: SnapshotKind): Promise<DumpSnapshot | null> {
  const bytes = await readStoredRawFile(publicId(companyId, kind));
  return bytes ? (JSON.parse(gunzipSync(bytes).toString("utf8")) as DumpSnapshot) : null;
}

/** Orders and customer phones touched since the snapshot was built. */
export async function findSnapshotChanges(companyId: string, since: Date) {
  const updatedAt = { gt: since };
  const [orders, returns, payments, approvals, contacts, contactPhones] = await Promise.all([
    prisma.order.findMany({
      where: { companyId, updatedAt },
      select: {
        id: true,
        customerPhone: true,
        erpnextCustomerId: true,
        shippingAddress: true,
        billingAddress: true,
      },
    }).then(attachSlimOrderRawPayloads),
    prisma.orderReturn.findMany({ where: { companyId, updatedAt }, select: { orderId: true } }),
    prisma.orderPaymentEntry.findMany({ where: { updatedAt, order: { companyId } }, select: { orderId: true } }),
    prisma.approvalRequest.findMany({
      where: { companyId, updatedAt, orderId: { not: null } },
      select: { orderId: true },
    }),
    prisma.contactMaster.findMany({
      where: { companyId, updatedAt },
      select: { phoneNumber: true, phones: { select: { phoneNumber: true } } },
    }),
    prisma.contactPhone.findMany({ where: { updatedAt, contact: { companyId } }, select: { phoneNumber: true } }),
  ]);

  const orderIds = new Set<string>(orders.map((order) => order.id));
  for (const row of [...returns, ...payments, ...approvals]) {
    if (row.orderId) orderIds.add(row.orderId);
  }

  const phoneKeys = new Set<string>();
  for (const phone of [
    ...orders.map((order) => resolveCustomerPhone(order)),
    ...contacts.flatMap((contact) => [contact.phoneNumber, ...contact.phones.map((row) => row.phoneNumber)]),
    ...contactPhones.map((row) => row.phoneNumber),
  ]) {
    for (const key of dumpPhoneKeys(phone)) phoneKeys.add(key);
  }

  return { orderIds, phoneKeys };
}
