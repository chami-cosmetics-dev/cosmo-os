import { redirect } from "next/navigation";

import { PermissionDeniedCard } from "@/components/molecules/permission-denied-card";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { prisma } from "@/lib/prisma";
import { getUserOutlets } from "@/lib/outlet-utils";
import { cuidSchema } from "@/lib/validation";
import type { PriceUpdateBatchDraft } from "@/lib/price-updates/types";
import { hasAnyPermission, requireAnyPermission } from "@/lib/rbac";
import {
  loadGccStickerPricesBySku,
  loadLwkStickerPricesBySku,
  loadStandardSellingPricesBySku,
  syncStandardSellingToProductItems,
} from "@/lib/sticker-lwk-erp-price";
import {
  canReadManagedStickerBatch,
  getStickerBatchListWhere,
  getStickerBatchRetentionCutoff,
  STICKER_BATCH_DISPATCH_SELECT,
  STICKER_BATCH_READ_PERMISSIONS,
  type StickerBatchDispatch,
} from "@/lib/sticker-batch-retention";
import { syncGccPricesFromErp } from "@/lib/osf/sync-gcc-prices-from-erp";
import { syncOgfPricesFromErp } from "@/lib/osf/sync-ogf-prices-from-erp";
import { StickerBatchClient } from "./sticker-batch-client";

function getTodayDate() {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Asia/Colombo",
  }).format(new Date());
}

export default async function StickerBatchPage({
  searchParams,
}: {
  searchParams?: Promise<{ batchId?: string; tab?: string; forPrint?: string; priceUpdateRequestId?: string; priceUpdateTaskId?: string }>;
}) {
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const hasPriceUpdateDraft = resolvedSearchParams?.priceUpdateRequestId !== undefined ||
    resolvedSearchParams?.priceUpdateTaskId !== undefined;
  const initialSelectedBatchId = hasPriceUpdateDraft ? "" : resolvedSearchParams?.batchId?.trim() ?? "";
  const initialTab = !hasPriceUpdateDraft && resolvedSearchParams?.tab === "history" ? "history" : "batch";
  const vault = isVaultOsDeployment();
  const auth = await requireAnyPermission([
    ...STICKER_BATCH_READ_PERMISSIONS,
    ...(!vault ? ["price_updates.read", "price_updates.manage", "price_updates.stores"] : []),
    ...(!vault && (hasPriceUpdateDraft || initialSelectedBatchId) ? ["price_updates.complete"] : []),
  ]);
  if (!auth.ok) {
    if (auth.status === 401) redirect("/login");
    return <PermissionDeniedCard />;
  }
  const companyId = auth.context!.user!.companyId;
  if (!companyId) return <PermissionDeniedCard />;
  const canPrintManaged = !vault && hasAnyPermission(auth.context, ["price_updates.manage", "price_updates.stores"]);
  const managedOutletIds = vault || canPrintManaged || hasAnyPermission(auth.context, ["price_updates.read"]) ? undefined
    : hasAnyPermission(auth.context, ["price_updates.complete"])
      ? (await getUserOutlets(auth.context!.user!.id, companyId)).map((outlet) => outlet.id) : [];
  let initialPriceUpdateDraft: PriceUpdateBatchDraft | undefined;
  if (hasPriceUpdateDraft) {
    if (vault) return <PermissionDeniedCard />;
    const requestId = cuidSchema.safeParse(resolvedSearchParams?.priceUpdateRequestId);
    const taskId = cuidSchema.safeParse(resolvedSearchParams?.priceUpdateTaskId);
    if (!requestId.success || !taskId.success) return <PermissionDeniedCard />;
    try {
      const [{ priceUpdateAccess }, { getPriceUpdateBatchDraft }] = await Promise.all([
        import("@/lib/price-updates/access"),
        import("@/lib/price-updates/workflow"),
      ]);
      const access = await priceUpdateAccess();
      if (access.companyId !== companyId) return <PermissionDeniedCard />;
      initialPriceUpdateDraft = await getPriceUpdateBatchDraft(access, requestId.data, taskId.data);
    } catch (error) {
      const draftMessages = [
        "This price update is no longer active",
        "This outlet task is unavailable or already complete",
        "Purchasing must verify all prices before preparing stickers",
        "No additional stickers required",
        "The outlet price is unavailable",
        "The supplier or outlet location is no longer available",
      ];
      const message = error instanceof Error && draftMessages.includes(error.message)
        ? error.message
        : error instanceof Error && error.message === "FORBIDDEN"
          ? "You do not have permission to prepare price-update stickers."
          : "This price-update batch is not available. Return to Price Updates and refresh the task.";
      return (
        <div className="space-y-3">
          <p role="alert">{message}</p>
          <a className="text-primary underline" href="/dashboard/purchasing/price-updates">Back to Price Updates</a>
        </div>
      );
    }
  }
  const retentionCutoff = getStickerBatchRetentionCutoff();

  const managedOnly = !hasAnyPermission(auth.context, STICKER_BATCH_READ_PERMISSIONS);
  let managedWorkspace = managedOnly || Boolean(initialPriceUpdateDraft);
  if (!vault && initialSelectedBatchId) {
    const selectedBatch = await (prisma as unknown as {
      stickerBatch: { findFirst: (args: {
        where: { id: string; companyId: string };
        select: { priceUpdateDispatches: typeof STICKER_BATCH_DISPATCH_SELECT };
      }) => Promise<{ priceUpdateDispatches: StickerBatchDispatch[] } | null> };
    }).stickerBatch.findFirst({
      where: { id: initialSelectedBatchId, companyId },
      select: { priceUpdateDispatches: STICKER_BATCH_DISPATCH_SELECT },
    });
    if (!selectedBatch || (managedOnly && selectedBatch.priceUpdateDispatches.length === 0)) return <PermissionDeniedCard />;
    if (selectedBatch.priceUpdateDispatches.length > 0) {
      if (!canReadManagedStickerBatch(selectedBatch.priceUpdateDispatches, companyId, managedOutletIds)) return <PermissionDeniedCard />;
      if (resolvedSearchParams?.forPrint === "1" && !canPrintManaged) return <PermissionDeniedCard />;
      managedWorkspace = true;
    }
  }

  const [
    suppliers,
    locations,
    rawItemCatalog,
    lwkPriceBySku,
    standardSellingBySku,
    gccPriceBySku,
    ,
    ,
    ,
    company,
    nmrApprovedItems,
  ] = await Promise.all([
      managedOnly && !initialPriceUpdateDraft ? Promise.resolve([]) : prisma.supplier.findMany({
        where: { companyId },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          code: true,
        },
      }),
      prisma.companyLocation.findMany({
        where: {
          companyId,
          ...(initialPriceUpdateDraft ? { id: initialPriceUpdateDraft.companyLocationId } : {
            AND: [
              { locationReference: { not: null } },
              { locationReference: { not: "" } },
            ],
          }),
        },
        orderBy: { locationReference: "asc" },
        select: {
          id: true,
          name: true,
          locationReference: true,
          invoicePhone: true,
        },
      }),
      managedWorkspace && !initialPriceUpdateDraft ? Promise.resolve([]) : prisma.productItem.findMany({
        where: { companyId, ...(initialPriceUpdateDraft ? { companyLocationId: initialPriceUpdateDraft.companyLocationId } : {}) },
        select: {
          id: true,
          companyLocationId: true,
          sku: true,
          barcode: true,
          productTitle: true,
          variantTitle: true,
          price: true,
          compareAtPrice: true,
        },
      }),
      managedWorkspace ? Promise.resolve({} as Record<string, string>) : loadLwkStickerPricesBySku(companyId),
      managedWorkspace ? Promise.resolve({} as Record<string, string>) : loadStandardSellingPricesBySku(companyId),
      managedWorkspace ? Promise.resolve({} as Record<string, string>) : loadGccStickerPricesBySku(companyId),
      managedWorkspace ? Promise.resolve() : syncOgfPricesFromErp(companyId),
      managedWorkspace ? Promise.resolve() : syncGccPricesFromErp(companyId),
      managedWorkspace ? Promise.resolve() : syncStandardSellingToProductItems(companyId),
      prisma.company.findUnique({
        where: { id: companyId },
        select: { name: true, address: true },
      }),
      vault
        ? Promise.resolve([] as Array<{ itemCode: string }>)
        : prisma.nmrApprovedItemCode.findMany({
            where: { companyId },
            orderBy: { itemCode: "asc" },
            select: { itemCode: true },
          }),
    ]);

  // Stickers use live ERP maps; sync helpers write OS ProductItem / OSF ogfPrice / gccPrice.

  let initialBatches: Array<{
    id: string;
    batchName: string;
    mode: "single" | "multiple" | "unassigned";
  }> = [];
  let initialHistoryRows: Array<{
    id: string;
    batchName: string;
    remark: string | null;
    createdAt: string;
    supplierName: string;
    itemCount: number;
  }> = [];
  try {
    const batches = await (
      prisma as unknown as {
        stickerBatch: {
          findMany: (args: {
            where: ReturnType<typeof getStickerBatchListWhere>;
            orderBy: { createdAt: "desc" };
            select: {
              id: true;
              batchName: true;
              remark: true;
              createdAt: true;
              supplier: { select: { name: true } };
              items: { select: { companyLocationId: true } };
            };
          }) => Promise<
            Array<{
              id: string;
              batchName: string;
              remark: string | null;
              createdAt: Date;
              supplier: { name: string };
              items: Array<{ companyLocationId: string }>;
            }>
          >;
        };
      }
    ).stickerBatch.findMany({
      where: getStickerBatchListWhere(companyId, retentionCutoff, { vault, managedOnly, managedOutletIds }),
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        batchName: true,
        remark: true,
        createdAt: true,
        supplier: { select: { name: true } },
        items: { select: { companyLocationId: true } },
      },
    });
    initialBatches = batches.map((batch) => {
      const uniqueLocationCount = new Set(
        batch.items.map((item) => item.companyLocationId)
      ).size;
      const mode =
        uniqueLocationCount === 0
          ? "unassigned"
          : uniqueLocationCount > 1
            ? "multiple"
            : "single";
      return { id: batch.id, batchName: batch.batchName, mode };
    });
    initialHistoryRows = batches.map((batch) => ({
      id: batch.id,
      batchName: batch.batchName,
      remark: batch.remark,
      createdAt: batch.createdAt.toISOString(),
      supplierName: batch.supplier.name,
      itemCount: batch.items.length,
    }));
  } catch {
    initialBatches = [];
    initialHistoryRows = [];
  }

  const itemCatalog = rawItemCatalog.map((item) => {
    const sku = item.sku?.trim() ?? "";
    const erpStandard =
      (sku && standardSellingBySku[sku]) ||
      (sku &&
        Object.entries(standardSellingBySku).find(
          ([k]) => k.toUpperCase() === sku.toUpperCase()
        )?.[1]) ||
      null;
    return {
      ...item,
      price: erpStandard ?? item.price.toString(),
      compareAtPrice: item.compareAtPrice?.toString() ?? null,
    };
  });

  return (
    <StickerBatchClient
      key={initialPriceUpdateDraft ? `${initialPriceUpdateDraft.requestId}:${initialPriceUpdateDraft.taskId}` : initialSelectedBatchId || "workspace"}
      initialPriceUpdateDraft={initialPriceUpdateDraft}
      managedOnly={managedOnly}
      canPrintManaged={canPrintManaged}
      reloadWorkspaceOnChange={managedWorkspace && !managedOnly}
      suppliers={suppliers}
      locations={locations}
      itemCatalog={itemCatalog}
      lwkPriceBySku={lwkPriceBySku}
      standardSellingBySku={standardSellingBySku}
      gccPriceBySku={gccPriceBySku}
      companyName={company?.name ?? ""}
      companyAddress={company?.address ?? ""}
      initialBatches={initialBatches}
      today={getTodayDate()}
      initialSelectedBatchId={initialSelectedBatchId}
      initialTab={initialTab}
      initialHistoryRows={initialHistoryRows}
      nmrApprovedItemCodes={nmrApprovedItems.map((item) => item.itemCode)}
    />
  );
}
