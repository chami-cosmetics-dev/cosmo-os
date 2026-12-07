/**
 * Saved copy of a slow item report. Built nightly into a private R2 bucket;
 * a download reuses it and rebuilds only what changed since.
 */
import { gunzipSync, gzipSync } from "node:zlib";

import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

import { resolveCustomerPhone } from "@/lib/order-sms-resolvers";
import { prisma } from "@/lib/prisma";
import { dumpPhoneKeys } from "@/lib/reports/dump-contact-fields";

/** One order: id, customer phone, and its CSV rows as cells in header order. */
export type SnapshotOrder = [id: string, phone: string, rows: string[][]];
export type DumpSnapshot = { builtAt: string; headers: string[]; orders: SnapshotOrder[] };

export const SNAPSHOT_MAX_AGE_MS = 36 * 60 * 60 * 1000;
/** Past these, rebuilding is no quicker than a full live download. */
export const SNAPSHOT_MAX_CHANGED_ORDERS = 4000;
export const SNAPSHOT_MAX_CHANGED_PHONES = 8000;

export function isSnapshotStorageConfigured() {
  return Boolean(
    process.env.REPORTS_R2_ENDPOINT &&
      process.env.REPORTS_R2_BUCKET &&
      process.env.REPORTS_R2_ACCESS_KEY_ID &&
      process.env.REPORTS_R2_SECRET_ACCESS_KEY,
  );
}

function r2() {
  return new S3Client({
    region: "auto",
    endpoint: process.env.REPORTS_R2_ENDPOINT,
    credentials: {
      accessKeyId: process.env.REPORTS_R2_ACCESS_KEY_ID!,
      secretAccessKey: process.env.REPORTS_R2_SECRET_ACCESS_KEY!,
    },
  });
}

const objectKey = (companyId: string) => `report-snapshots/${companyId}/invoice-item-warehouse-360.json.gz`;

export async function saveDumpSnapshot(companyId: string, snapshot: DumpSnapshot) {
  await r2().send(
    new PutObjectCommand({
      Bucket: process.env.REPORTS_R2_BUCKET,
      Key: objectKey(companyId),
      Body: gzipSync(JSON.stringify(snapshot)),
      ContentType: "application/gzip",
    }),
  );
}

export async function loadDumpSnapshot(companyId: string): Promise<DumpSnapshot | null> {
  try {
    const object = await r2().send(
      new GetObjectCommand({ Bucket: process.env.REPORTS_R2_BUCKET, Key: objectKey(companyId) }),
    );
    const bytes = await object.Body!.transformToByteArray();
    return JSON.parse(gunzipSync(bytes).toString("utf8")) as DumpSnapshot;
  } catch (error) {
    if (error instanceof Error && error.name === "NoSuchKey") return null;
    throw error;
  }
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
        rawPayload: true,
      },
    }),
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
