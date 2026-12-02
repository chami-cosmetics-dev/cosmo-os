import "server-only";

import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from "node:crypto";

import { computeSupplierOrderSnapshot } from "@/lib/osf/supplier-orders-reorder";
import type { WorkingOrderRow } from "@/lib/osf/supplier-orders-draft";
import { prisma } from "@/lib/prisma";

export const COSMO_OSF_CONTRACT_VERSION = "cosmo-osf-push.v1" as const;

/**
 * Keep each Portal POST under Vercel's default ~4.5MB body limit.
 * Full Main OSF (~3k lines + imageUrl/snapshots) must be split.
 */
export const OSF_PORTAL_PUSH_CHUNK_SIZE = 400;

export type PortalPushSuccess = {
  importId: string;
  status: string;
  replay: boolean;
  deepLinkPath: string;
  deepLinkUrl: string;
  summary: unknown;
  requirements: unknown;
};

export type PortalChunkedPushSuccess = PortalPushSuccess & {
  itemCount: number;
  chunkCount: number;
  chunks: Array<{
    index: number;
    itemCount: number;
    importId: string;
    replay: boolean;
    deepLinkPath: string;
    deepLinkUrl: string;
  }>;
};

export function chunkOsfPortalPushRows<T>(rows: T[], size = OSF_PORTAL_PUSH_CHUNK_SIZE): T[][] {
  const chunkSize = Number.isFinite(size) && size > 0 ? Math.floor(size) : OSF_PORTAL_PUSH_CHUNK_SIZE;
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += chunkSize) {
    out.push(rows.slice(i, i + chunkSize));
  }
  return out;
}

export class SupplierPortalPushError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = "SupplierPortalPushError";
    this.status = status;
    this.details = details;
  }
}

function portalConfig() {
  const baseUrl = (process.env.SUPPLIER_PORTAL_BASE_URL ?? "").trim().replace(/\/$/, "");
  const token = (process.env.SUPPLIER_PORTAL_INTEGRATION_TOKEN ?? "").trim();
  if (!baseUrl || !token) {
    throw new SupplierPortalPushError(
      "Supplier Portal integration is not configured (SUPPLIER_PORTAL_BASE_URL / SUPPLIER_PORTAL_INTEGRATION_TOKEN).",
      503,
    );
  }
  return { baseUrl, token };
}

/**
 * Build cosmo-osf-push.v1 payload from OSF supplier-orders draft rows.
 * TOTAL ORDER QTY is recomputed server-side; allocations become requestSuggestions.
 */
export async function buildOsfPortalPushPayload(args: {
  companyId: string;
  actorUserId: string;
  actorEmail?: string | null;
  rows: WorkingOrderRow[];
  brandFilterVendorId?: string | null;
  priorityFilter?: string | null;
  idempotencyKey?: string;
}) {
  const skus = [...new Set(args.rows.map((r) => r.sku.trim()).filter(Boolean))];
  if (skus.length === 0) {
    throw new SupplierPortalPushError("No SKUs to send.", 400);
  }

  const [snapshot, productRows, suppliers] = await Promise.all([
    computeSupplierOrderSnapshot(args.companyId, skus),
    prisma.productItem.findMany({
      where: {
        companyId: args.companyId,
        sku: { in: skus },
        status: { not: "archived" },
      },
      select: {
        id: true,
        sku: true,
        productTitle: true,
        barcode: true,
        imageUrl: true,
        shopifyProductId: true,
        shopifyVariantId: true,
        vendorId: true,
        erp1ProductPriority: true,
        erp2ProductPriority: true,
        vendor: { select: { id: true, name: true } },
      },
      orderBy: [{ sku: "asc" }, { updatedAt: "desc" }],
    }),
    prisma.supplier.findMany({
      where: { companyId: args.companyId },
      select: { id: true, code: true, name: true },
    }),
  ]);

  const productBySku = new Map<string, (typeof productRows)[number]>();
  for (const row of productRows) {
    if (!row.sku || productBySku.has(row.sku)) continue;
    productBySku.set(row.sku, row);
  }
  const supplierById = new Map(suppliers.map((s) => [s.id, s]));

  // Portal rejects duplicate SKU / lineKey (422). Keep one row per SKU.
  const uniqueRows: typeof args.rows = [];
  const seenSku = new Set<string>();
  for (const row of args.rows) {
    const sku = row.sku.trim();
    if (!sku || seenSku.has(sku)) continue;
    seenSku.add(sku);
    uniqueRows.push({ ...row, sku });
  }

  const missingBrand: string[] = [];
  const items = uniqueRows.map((row) => {
    const sku = row.sku.trim();
    const product = productBySku.get(sku);
    if (!product?.vendor?.id || !product.vendor.name) {
      missingBrand.push(sku);
    }
    const totalOrderQty = Math.trunc(Number(snapshot.totalOrderQty.get(sku) ?? 0));
    const coverage = snapshot.snapshots.get(sku);
    const barcode = product?.barcode?.trim();
    const description = (
      product?.productTitle?.trim() ||
      row.description?.trim() ||
      sku
    ).slice(0, 2000);
    const snapshotPayload =
      coverage &&
      (coverage.totalStock != null ||
        coverage.totalRop != null ||
        (coverage.columns?.length ?? 0) > 0)
        ? {
            ...(coverage.totalStock != null ? { totalStock: coverage.totalStock } : {}),
            ...(coverage.totalRop != null ? { totalRop: coverage.totalRop } : {}),
            ...(coverage.columns?.length
              ? {
                  columns: coverage.columns.filter(
                    (col) =>
                      col.columnKey?.trim() &&
                      col.erpInstanceId?.trim() &&
                      col.itemCode?.trim() &&
                      col.warehouses.some((w) => w?.trim()),
                  ),
                }
              : {}),
          }
        : undefined;
    return {
      lineKey: sku,
      sku,
      description,
      ...(barcode ? { barcode } : {}),
      brand: {
        cosmoVendorId: product?.vendor?.id ?? "unknown",
        name: product?.vendor?.name ?? "Unknown brand",
      },
      priorities: {
        erp1: product?.erp1ProductPriority ?? null,
        erp2: product?.erp2ProductPriority ?? null,
      },
      quantity: { totalOrderQty: Number.isFinite(totalOrderQty) ? Math.max(0, totalOrderQty) : 0 },
      ...(snapshotPayload && Object.keys(snapshotPayload).length > 0
        ? { snapshot: snapshotPayload }
        : {}),
      ...(product?.imageUrl?.trim()
        ? {
            imageUrl: product.imageUrl.trim().slice(0, 2000),
            // Portal ProductCatalogueMedia APPROVED CHECK needs these identities.
            cosmoProductItemId: product.id,
            ...(product.shopifyProductId?.trim()
              ? { shopifyProductId: product.shopifyProductId.trim().slice(0, 64) }
              : {}),
            ...(product.shopifyVariantId?.trim()
              ? { shopifyVariantId: product.shopifyVariantId.trim().slice(0, 64) }
              : {}),
          }
        : {}),
    };
  });

  if (missingBrand.length > 0) {
    throw new SupplierPortalPushError(
      `Cannot resolve Cosmo brand/vendor for SKU(s): ${missingBrand.slice(0, 10).join(", ")}`,
      400,
      { skus: missingBrand },
    );
  }

  const requestSuggestions: Array<{
    lineKey: string;
    cosmoSupplierId: string;
    cosmoSupplierCode?: string;
    cosmoSupplierName: string;
    suggestedRequestQty: number;
  }> = [];

  for (const row of uniqueRows) {
    const lineKey = row.sku.trim();
    for (const allocation of row.allocations) {
      if (!(allocation.qty > 0)) continue;
      const supplierId = allocation.supplierId?.trim();
      if (!supplierId) {
        throw new SupplierPortalPushError(
          `Allocation for ${lineKey} is missing Cosmo supplier id. Re-select the supplier.`,
          400,
        );
      }
      const supplier = supplierById.get(supplierId);
      requestSuggestions.push({
        lineKey,
        cosmoSupplierId: supplierId,
        ...(supplier?.code?.trim() ? { cosmoSupplierCode: supplier.code.trim() } : {}),
        cosmoSupplierName: (supplier?.name || allocation.supplierName || "Supplier").trim(),
        suggestedRequestQty: allocation.qty,
      });
    }
  }

  const idempotencyKey = args.idempotencyKey?.trim() || randomUUID();
  const brandFilter = args.brandFilterVendorId
    ? { cosmoVendorId: args.brandFilterVendorId }
    : undefined;
  const asOfDate =
    typeof snapshot.asOfDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(snapshot.asOfDate)
      ? snapshot.asOfDate
      : undefined;
  const actorEmail = args.actorEmail?.trim() || undefined;
  const priorityFilter = args.priorityFilter?.trim() || undefined;

  return {
    idempotencyKey,
    payload: {
      contractVersion: COSMO_OSF_CONTRACT_VERSION,
      idempotencyKey,
      source: {
        system: "cosmo-os" as const,
        cosmoCompanyId: args.companyId,
        sentAt: new Date().toISOString(),
        ...(asOfDate ? { asOfDate } : {}),
        osfVariant: "main" as const,
        actorUserId: args.actorUserId,
        ...(actorEmail ? { actorEmail } : {}),
      },
      selection: {
        mode: "SUPPLIER_ORDERS_SELECTION" as const,
        ...(brandFilter ? { brandFilter } : {}),
        ...(priorityFilter ? { priorityFilter } : {}),
      },
      items,
      ...(requestSuggestions.length > 0 ? { requestSuggestions } : {}),
    },
  };
}

type TransferActor = { companyId: string; actorUserId: string };
type PreparedPush = Awaited<ReturnType<typeof buildOsfPortalPushPayload>>;
const retryLifetimeMs = 24 * 60 * 60 * 1000;

function retryContext(config: ReturnType<typeof portalConfig>, actor: TransferActor) {
  return {
    key: createHmac("sha256", config.token).update("cosmo-osf-retry.v1").digest(),
    scope: Buffer.from(JSON.stringify([config.baseUrl, actor.companyId, actor.actorUserId])),
  };
}

export async function prepareOsfPortalPush(args: Omit<Parameters<typeof buildOsfPortalPushPayload>[0], "idempotencyKey">) {
  const { key, scope } = retryContext(portalConfig(), args);
  const built = await buildOsfPortalPushPayload(args);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(scope);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(built), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

function openPreparedPush(ticket: string, config: ReturnType<typeof portalConfig>, actor: TransferActor): PreparedPush {
  const { key, scope } = retryContext(config, actor);
  try {
    const bytes = Buffer.from(ticket, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12))
      .setAAD(scope).setAuthTag(bytes.subarray(12, 28));
    const plaintext = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
    const built = JSON.parse(plaintext.toString("utf8")) as PreparedPush;
    if (built.payload.contractVersion !== COSMO_OSF_CONTRACT_VERSION ||
        Date.now() - Date.parse(built.payload.source.sentAt) > retryLifetimeMs) {
      throw new Error("Expired or unsupported transfer");
    }
    return built;
  } catch {
    throw new SupplierPortalPushError(
      "This pending transfer cannot be retried. Check Supplier Portal imports before starting a new send.",
      409,
    );
  }
}

async function postOsfPayloadToPortal(
  built: PreparedPush,
  options?: { abortMs?: number },
): Promise<PortalPushSuccess> {
  const config = portalConfig();
  const { baseUrl, token } = config;
  const body = JSON.stringify(built.payload);
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "Idempotency-Key": built.idempotencyKey,
    "X-Contract-Version": COSMO_OSF_CONTRACT_VERSION,
  };
  // Chunked posts (~400 lines) finish well under this; leave headroom for Neon wake.
  const abortMs = options?.abortMs ?? 120_000;

  async function postOnce(): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), abortMs);
    try {
      return await fetch(`${baseUrl}/api/integrations/cosmo/v1/requirement-imports`, {
        method: "POST",
        headers,
        body,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  let response: Response;
  try {
    response = await postOnce();
  } catch (err) {
    const transient =
      err instanceof Error &&
      (err.name === "AbortError" ||
        /fetch failed|UND_ERR_SOCKET|other side closed|ECONNRESET|FUNCTION_PAYLOAD_TOO_LARGE/i.test(
          `${err.message} ${err.cause ?? ""}`,
        ));
    if (transient) {
      try {
        response = await postOnce();
      } catch (retryErr) {
        throw new SupplierPortalPushError(
          retryErr instanceof Error && retryErr.name === "AbortError"
            ? "Supplier Portal request timed out."
            : "Could not reach Supplier Portal (connection closed during transfer).",
          502,
        );
      }
    } else {
      throw new SupplierPortalPushError("Could not reach Supplier Portal.", 502);
    }
  }

  const json = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const nested =
      json?.error && typeof json.error === "object"
        ? (json.error as Record<string, unknown>)
        : null;
    const details = nested?.details ?? json?.details;
    const detailHint = Array.isArray(details)
      ? details
          .slice(0, 3)
          .map((row) => {
            if (!row || typeof row !== "object") return null;
            const issue = row as { path?: unknown; message?: unknown };
            const path = typeof issue.path === "string" ? issue.path : "";
            const msg = typeof issue.message === "string" ? issue.message : "";
            if (!path && !msg) return null;
            return path ? `${path}: ${msg}` : msg;
          })
          .filter(Boolean)
          .join("; ")
      : typeof details === "string"
        ? details
        : "";
    const message =
      (typeof nested?.message === "string" && nested.message) ||
      (typeof json?.error === "string" && json.error) ||
      (typeof json?.message === "string" && json.message) ||
      `Supplier Portal rejected the send (${response.status}).`;
    throw new SupplierPortalPushError(
      detailHint ? `${message} (${detailHint})` : message,
      response.status >= 400 && response.status < 600 ? response.status : 502,
      json,
    );
  }

  const importId = typeof json?.importId === "string" ? json.importId : "";
  const deepLinkPath =
    typeof json?.deepLinkPath === "string"
      ? json.deepLinkPath
      : "/staff/osf";
  if (!importId || !deepLinkPath) {
    throw new SupplierPortalPushError(
      "Supplier Portal returned an incomplete success response.",
      502,
      json,
    );
  }

  return {
    importId,
    status: typeof json?.status === "string" ? json.status : "UNKNOWN",
    replay: Boolean(json?.replay),
    deepLinkPath,
    deepLinkUrl: `${baseUrl}${deepLinkPath.startsWith("/") ? "" : "/"}${deepLinkPath}`,
    summary: json?.summary ?? null,
    requirements: json?.requirements ?? null,
  };
}

export async function pushPreparedOsfToSupplierPortal(
  ticket: string,
  actor: TransferActor,
): Promise<PortalPushSuccess> {
  const config = portalConfig();
  const built = openPreparedPush(ticket, config, actor);
  // Legacy single-ticket path may still carry a large prepared body.
  return postOsfPayloadToPortal(built, { abortMs: 240_000 });
}

/**
 * Push OSF rows to Portal in bounded chunks so the POST body stays under
 * Vercel's function request limit. Each chunk is its own idempotent import;
 * board upserts merge by SKU across chunks.
 */
export async function pushOsfRowsToSupplierPortalInChunks(
  args: Omit<Parameters<typeof buildOsfPortalPushPayload>[0], "idempotencyKey" | "rows"> & {
    rows: WorkingOrderRow[];
    chunkSize?: number;
  },
): Promise<PortalChunkedPushSuccess> {
  const { rows, chunkSize, ...shared } = args;
  if (rows.length === 0) {
    throw new SupplierPortalPushError("No SKUs to send.", 400);
  }

  const batches = chunkOsfPortalPushRows(rows, chunkSize ?? OSF_PORTAL_PUSH_CHUNK_SIZE);
  const chunks: PortalChunkedPushSuccess["chunks"] = [];
  let sentItems = 0;

  for (let index = 0; index < batches.length; index++) {
    const batch = batches[index]!;
    try {
      const built = await buildOsfPortalPushPayload({
        ...shared,
        rows: batch,
      });
      const result = await postOsfPayloadToPortal(built, { abortMs: 120_000 });
      chunks.push({
        index: index + 1,
        itemCount: batch.length,
        importId: result.importId,
        replay: result.replay,
        deepLinkPath: result.deepLinkPath,
        deepLinkUrl: result.deepLinkUrl,
      });
      sentItems += batch.length;
    } catch (err) {
      const reason =
        err instanceof SupplierPortalPushError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Supplier Portal transfer failed";
      throw new SupplierPortalPushError(
        sentItems > 0
          ? `Sent ${sentItems} of ${rows.length} lines (${chunks.length}/${batches.length} chunks), then failed on chunk ${index + 1}: ${reason}`
          : `Supplier Portal transfer failed on chunk ${index + 1} of ${batches.length}: ${reason}`,
        err instanceof SupplierPortalPushError ? err.status : 502,
        {
          itemCount: rows.length,
          sentItemCount: sentItems,
          chunkCount: batches.length,
          completedChunks: chunks,
          failedChunk: index + 1,
          cause: err instanceof SupplierPortalPushError ? err.details : undefined,
        },
      );
    }
  }

  const last = chunks[chunks.length - 1]!;
  return {
    importId: last.importId,
    status: chunks.every((c) => c.replay) ? "REPLAY" : "ACCEPTED",
    replay: chunks.every((c) => c.replay),
    deepLinkPath: last.deepLinkPath,
    deepLinkUrl: last.deepLinkUrl,
    summary: {
      itemCount: rows.length,
      chunkCount: batches.length,
      chunkSize: chunkSize ?? OSF_PORTAL_PUSH_CHUNK_SIZE,
    },
    requirements: null,
    itemCount: rows.length,
    chunkCount: batches.length,
    chunks,
  };
}
