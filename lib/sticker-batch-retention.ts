export const STICKER_BATCH_RETENTION_DAYS = 3;

const DAY_IN_MS = 24 * 60 * 60 * 1000;

export function getStickerBatchRetentionCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - STICKER_BATCH_RETENTION_DAYS * DAY_IN_MS);
}

export const STICKER_BATCH_READ_PERMISSIONS = [
  "stickers.batch.manage",
  "stickers.batch.read",
  "stickers.print.read",
  "stickers.print.print",
];

export const STICKER_BATCH_DISPATCH_SELECT = {
  select: { task: { select: { outletId: true, item: { select: { request: {
    select: { companyId: true, status: true },
  } } } } } },
} as const;

export type StickerBatchDispatch = {
  task: { outletId: string; item: { request: { companyId: string; status: string } } };
};

export function canReadManagedStickerBatch(
  dispatches: StickerBatchDispatch[],
  companyId: string,
  assignedOutletIds?: string[],
): boolean {
  return dispatches.length > 0 && dispatches.every(({ task }) =>
    (assignedOutletIds === undefined || assignedOutletIds.includes(task.outletId)) &&
    task.item.request.companyId === companyId &&
    ["ACTIVE", "COMPLETED"].includes(task.item.request.status)
  );
}

function activeDispatch(companyId?: string) {
  return { task: { item: { request: { ...(companyId ? { companyId } : {}), status: "ACTIVE" } } } };
}

export function getStickerBatchListWhere(
  companyId: string,
  cutoff: Date,
  { vault = false, managedOnly = false, managedOutletIds }: { vault?: boolean; managedOnly?: boolean; managedOutletIds?: string[] } = {},
) {
  if (vault) return { companyId, createdAt: { gte: cutoff } };
  const managed = {
    priceUpdateDispatches: {
      some: {},
      every: { task: { ...(managedOutletIds === undefined ? {} : { outletId: { in: managedOutletIds } }), item: { request: { companyId, status: { in: ["ACTIVE", "COMPLETED"] } } } } },
    },
  };
  return {
    companyId,
    AND: [
      managedOnly ? managed : { OR: [{ priceUpdateDispatches: { none: {} } }, managed] },
      { OR: [
        { createdAt: { gte: cutoff } },
        { priceUpdateDispatches: { some: activeDispatch(companyId) } },
      ] },
    ],
  };
}

export function getStickerBatchCleanupWhere(cutoff: Date, vault = false) {
  return {
    createdAt: { lt: cutoff },
    // Keep linked batches until the request leaves ACTIVE, regardless of their age.
    ...(!vault ? { priceUpdateDispatches: { none: activeDispatch() } } : {}),
  };
}
