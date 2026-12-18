import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { prisma } from "@/lib/prisma";
import { getUserOutlets } from "@/lib/outlet-utils";
import { hasAnyPermission, requireAnyPermission, requirePermission } from "@/lib/rbac";
import { cuidSchema } from "@/lib/validation";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { canReadManagedStickerBatch, STICKER_BATCH_DISPATCH_SELECT, STICKER_BATCH_READ_PERMISSIONS, type StickerBatchDispatch } from "@/lib/sticker-batch-retention";

function isStickerBatchPrismaReady() {
  const client = prisma as unknown as Record<string, unknown>;
  return Boolean(client.stickerBatch && client.stickerBatchItem);
}

async function getCompanyId(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { companyId: true },
  });
  return user?.companyId ?? null;
}

const updateStickerBatchSchema = z
  .object({
    printCosmeticsLogo: z.boolean().optional(),
    printSignatureMark: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.printCosmeticsLogo !== undefined ||
      data.printSignatureMark !== undefined,
    { message: "At least one field is required" }
  );

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const vault = isVaultOsDeployment();
  const auth = await requireAnyPermission([...STICKER_BATCH_READ_PERMISSIONS, ...(!vault ? ["price_updates.read", "price_updates.manage", "price_updates.stores", "price_updates.complete"] : [])]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  if (!isStickerBatchPrismaReady()) {
    return NextResponse.json(
      { error: "Sticker Batch Prisma client is not ready." },
      { status: 503 }
    );
  }

  const companyId = await getCompanyId(auth.context!.user!.id);
  if (!companyId) {
    return NextResponse.json(
      { error: "No company associated with your account" },
      { status: 404 }
    );
  }

  const { id } = await params;
  const idParsed = cuidSchema.safeParse(id);
  if (!idParsed.success) {
    return NextResponse.json({ error: "Invalid sticker batch id" }, { status: 400 });
  }

  const batch = await (prisma as unknown as {
    stickerBatch: {
      findFirst: (args: {
        where: { id: string; companyId: string };
        select: {
          id: true;
          batchName: true;
          batchDate: true;
          remark: true;
          printCosmeticsLogo: true;
          printSignatureMark: true;
          priceUpdateDispatches?: typeof STICKER_BATCH_DISPATCH_SELECT;
          supplier: { select: { name: true; code: true } };
        };
      }) => Promise<{
        id: string;
        batchName: string;
        batchDate: Date;
        remark: string | null;
        printCosmeticsLogo: boolean;
        printSignatureMark: boolean;
        priceUpdateDispatches?: StickerBatchDispatch[];
        supplier: { name: string; code: string };
      } | null>;
    };
  }).stickerBatch.findFirst({
    where: { id, companyId },
    select: {
      id: true,
      batchName: true,
      batchDate: true,
      remark: true,
      printCosmeticsLogo: true,
      printSignatureMark: true,
      ...(!vault ? { priceUpdateDispatches: STICKER_BATCH_DISPATCH_SELECT } : {}),
      supplier: { select: { name: true, code: true } },
    },
  });

  if (!batch) {
    return NextResponse.json({ error: "Sticker batch not found" }, { status: 404 });
  }

  const priceUpdateManaged = !vault && (batch.priceUpdateDispatches?.length ?? 0) > 0;
  const canPrintManaged = !vault && hasAnyPermission(auth.context, ["price_updates.manage", "price_updates.stores"]);
  if (!hasAnyPermission(auth.context, STICKER_BATCH_READ_PERMISSIONS) && !priceUpdateManaged) {
    return NextResponse.json({ error: "Sticker batch not found" }, { status: 404 });
  }
  if (priceUpdateManaged && !canReadManagedStickerBatch(batch.priceUpdateDispatches ?? [], companyId)) {
    return NextResponse.json(
      { error: "This price-update batch is unavailable. Its request may be cancelled or superseded." },
      { status: 409 }
    );
  }
  if (priceUpdateManaged && !canPrintManaged) {
    const outlets = hasAnyPermission(auth.context, ["price_updates.complete"])
      ? await getUserOutlets(auth.context!.user!.id, companyId) : [];
    if (!canReadManagedStickerBatch(batch.priceUpdateDispatches ?? [], companyId, hasAnyPermission(auth.context, ["price_updates.read"]) ? undefined : outlets.map((outlet) => outlet.id))) {
      return NextResponse.json({ error: "Sticker batch not found" }, { status: 404 });
    }
    if (request.nextUrl.searchParams.get("forPrint") === "1") {
      return NextResponse.json({ error: "Only Stores can print price-update sticker batches" }, { status: 403 });
    }
  }
  if (priceUpdateManaged && request.nextUrl.searchParams.get("forPrint") === "1") {
    try {
      const { verifyPriceUpdateBatchForPrint } = await import("@/lib/price-updates/workflow");
      await verifyPriceUpdateBatchForPrint(companyId, batch.id);
    } catch {
      return NextResponse.json(
        { error: "This batch cannot be printed. The price-update request must be active and Purchasing must have verified all prices." },
        { status: 409 }
      );
    }
  }

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { name: true, address: true },
  });

  const items = await (prisma as unknown as {
    stickerBatchItem: {
      findMany: (args: {
        where: { stickerBatchId: string; companyId: string };
        orderBy: { createdAt: "asc" };
        select: {
          id: true;
          itemCode: true;
          itemName: true;
          unitPrice: true;
          quantity: true;
          manufactureDate: true;
          expireDate: true;
          companyLocation: {
            select: {
              id: true;
              locationReference: true;
              address: true;
              invoicePhone: true;
              name: true;
            };
          };
        };
      }) => Promise<Array<{
        id: string;
        itemCode: string;
        itemName: string;
        unitPrice: { toString(): string };
        quantity: number;
        manufactureDate: Date | null;
        expireDate: Date | null;
        companyLocation: {
          locationReference: string | null;
          id: string;
          address: string | null;
          invoicePhone: string | null;
          name: string;
        };
      }>>;
    };
  }).stickerBatchItem.findMany({
    where: { stickerBatchId: batch.id, companyId },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      itemCode: true,
      itemName: true,
      unitPrice: true,
      quantity: true,
      manufactureDate: true,
      expireDate: true,
      companyLocation: {
        select: {
          id: true,
          locationReference: true,
          address: true,
          invoicePhone: true,
          name: true,
        },
      },
    },
  });

  return NextResponse.json({
    id: batch.id,
    batchName: batch.batchName,
    batchDate: batch.batchDate,
    remark: batch.remark,
    printCosmeticsLogo: batch.printCosmeticsLogo,
    printSignatureMark: batch.printSignatureMark,
    priceUpdateManaged,
    priceUpdateCanPrint: priceUpdateManaged && canPrintManaged,
    supplierName: batch.supplier.name,
    supplierCode: batch.supplier.code,
    companyName: company?.name ?? "",
    companyAddress: company?.address ?? "",
    items: items.map((item) => ({
      id: item.id,
      itemCode: item.itemCode,
      itemName: item.itemName,
      unitPrice: item.unitPrice.toString(),
      quantity: item.quantity,
      manufactureDate: item.manufactureDate,
      expireDate: item.expireDate,
      locationId: item.companyLocation.id,
      locationReference: item.companyLocation.locationReference,
      locationName: item.companyLocation.name,
      locationAddress: item.companyLocation.address,
      locationPhone: item.companyLocation.invoicePhone,
    })),
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const vault = isVaultOsDeployment();
  const auth = await requirePermission("stickers.batch.manage");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  if (!isStickerBatchPrismaReady()) {
    return NextResponse.json(
      { error: "Sticker Batch Prisma client is not ready." },
      { status: 503 }
    );
  }

  const companyId = await getCompanyId(auth.context!.user!.id);
  if (!companyId) {
    return NextResponse.json(
      { error: "No company associated with your account" },
      { status: 404 }
    );
  }

  const { id } = await params;
  const idParsed = cuidSchema.safeParse(id);
  if (!idParsed.success) {
    return NextResponse.json({ error: "Invalid sticker batch id" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = updateStickerBatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const data: {
    printCosmeticsLogo?: boolean;
    printSignatureMark?: boolean;
  } = {};
  if (parsed.data.printCosmeticsLogo !== undefined) {
    data.printCosmeticsLogo = parsed.data.printCosmeticsLogo;
  }
  if (parsed.data.printSignatureMark !== undefined) {
    data.printSignatureMark = parsed.data.printSignatureMark;
  }

  try {
    const batches = (prisma as unknown as {
      stickerBatch: {
        updateMany: (args: {
          where: { id: string; companyId: string; priceUpdateDispatches?: { none: Record<string, never> } };
          data: {
            printCosmeticsLogo?: boolean;
            printSignatureMark?: boolean;
          };
        }) => Promise<{ count: number }>;
        findFirst: (args: {
          where: { id: string; companyId: string };
          select: { id: true; priceUpdateDispatches?: { select: { id: true } } };
        }) => Promise<{ id: string; priceUpdateDispatches?: Array<{ id: string }> } | null>;
      };
    }).stickerBatch;
    const batch = await batches.findFirst({
      where: { id, companyId },
      select: { id: true, ...(!vault ? { priceUpdateDispatches: { select: { id: true as const } } } : {}) },
    });
    if (!batch) {
      return NextResponse.json({ error: "Sticker batch not found" }, { status: 404 });
    }
    if ((batch.priceUpdateDispatches?.length ?? 0) > 0) {
      return NextResponse.json(
        { error: "Price-update sticker batches cannot be edited" },
        { status: 409 }
      );
    }
    const updated = await batches.updateMany({
      where: { id, companyId, ...(!vault ? { priceUpdateDispatches: { none: {} } } : {}) },
      data,
    });

    if (updated.count === 0) {
      return NextResponse.json({ error: "Sticker batch not found" }, { status: 404 });
    }

    return NextResponse.json({
      id,
      ...data,
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to update sticker batch" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Vault has no batch deletion endpoint and may not have price-update schema.
  if (isVaultOsDeployment()) return new NextResponse(null, { status: 405 });
  const auth = await requirePermission("stickers.batch.manage");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  if (!isStickerBatchPrismaReady()) {
    return NextResponse.json(
      { error: "Sticker Batch Prisma client is not ready." },
      { status: 503 }
    );
  }
  const companyId = await getCompanyId(auth.context!.user!.id);
  if (!companyId) {
    return NextResponse.json(
      { error: "No company associated with your account" },
      { status: 404 }
    );
  }
  const { id } = await params;
  if (!cuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid sticker batch id" }, { status: 400 });
  }
  const batch = await (prisma as unknown as {
    stickerBatch: {
      findFirst: (args: {
        where: { id: string; companyId: string };
        select: { priceUpdateDispatches: { select: { id: true } } };
      }) => Promise<{ priceUpdateDispatches: Array<{ id: string }> } | null>;
    };
  }).stickerBatch.findFirst({
    where: { id, companyId },
    select: { priceUpdateDispatches: { select: { id: true } } },
  });
  if (!batch) {
    return NextResponse.json({ error: "Sticker batch not found" }, { status: 404 });
  }
  if ((batch.priceUpdateDispatches?.length ?? 0) > 0) {
    return NextResponse.json(
      { error: "Price-update sticker batches cannot be deleted" },
      { status: 409 }
    );
  }
  // This route did not support deleting ordinary batches; keep that behavior.
  return new NextResponse(null, { status: 405 });
}
