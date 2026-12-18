import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { cuidSchema } from "@/lib/validation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/rbac";
import {
  isManufactureDateAllowed,
  MANUFACTURE_DATE_TOO_OLD_MESSAGE,
} from "@/lib/sticker-dates";

const dateStringSchema = z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/);

const saveItemsSchema = z.object({
  locationId: z.string().min(1).optional(),
  mode: z.enum(["single", "multiple"]).optional(),
  items: z
    .array(
      z.object({
        locationId: z.string().min(1).optional(),
        itemCode: z.string().trim().min(1).max(120),
        itemName: z.string().trim().min(1).max(500),
        unitPrice: z.string().trim().regex(/^\d+(\.\d{1,2})?$/),
        quantity: z.number().int().positive().max(100000),
        manufactureDate: z.union([dateStringSchema, z.literal(""), z.undefined()]).transform((v) => v || null),
        expireDate: z.union([dateStringSchema, z.literal(""), z.undefined()]).transform((v) => v || null),
      })
    )
    .min(1),
}).superRefine((data, ctx) => {
  const resolvedMode =
    data.mode ?? (data.locationId ? "single" : "multiple");
  if (resolvedMode === "single" && !data.locationId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["locationId"],
      message: "Location is required in single mode",
    });
  }
  if (resolvedMode === "multiple") {
    const missingLocationItemIndex = data.items.findIndex((item) => !item.locationId);
    if (missingLocationItemIndex >= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items", missingLocationItemIndex, "locationId"],
        message: "Location is required for each item in multiple mode",
      });
    }
  }
});

function parseDDMMYYYY(value: string): Date | null {
  const [dd, mm, yyyy] = value.split("/");
  const day = Number(dd);
  const month = Number(mm);
  const year = Number(yyyy);
  if (!Number.isInteger(day) || !Number.isInteger(month) || !Number.isInteger(year)) {
    return null;
  }
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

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

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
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

  const { id: batchId } = await context.params;
  if (!cuidSchema.safeParse(batchId).success) {
    return NextResponse.json({ error: "Invalid sticker batch id" }, { status: 400 });
  }
  const body = await request.json().catch(() => ({}));
  const parsed = saveItemsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const batch = await (prisma as unknown as {
    stickerBatch: {
      findFirst: (args: {
        where: { id: string; companyId: string };
        select: { id: true; priceUpdateDispatches?: { select: { id: true } } };
      }) => Promise<{ id: string; priceUpdateDispatches?: Array<{ id: string }> } | null>;
    };
  }).stickerBatch.findFirst({
    where: { id: batchId, companyId },
    select: { id: true, ...(!vault ? { priceUpdateDispatches: { select: { id: true as const } } } : {}) },
  });
  if (!batch) {
    return NextResponse.json({ error: "Sticker batch not found" }, { status: 404 });
  }

  if ((batch.priceUpdateDispatches?.length ?? 0) > 0) {
    return NextResponse.json({ error: "Price-update sticker batch items cannot be edited" }, { status: 409 });
  }

  const resolvedMode = parsed.data.mode ?? (parsed.data.locationId ? "single" : "multiple");
  const locationIds = Array.from(
    new Set(
      parsed.data.items
        .map((item) =>
          resolvedMode === "single"
            ? parsed.data.locationId!
            : item.locationId!
        )
        .filter(Boolean)
    )
  );
  const locationCount = await prisma.companyLocation.count({
    where: {
      companyId,
      id: { in: locationIds },
    },
  });
  if (locationCount !== locationIds.length) {
    return NextResponse.json({ error: "One or more locations are invalid" }, { status: 404 });
  }

  const items: Array<{
    locationId: string;
    itemCode: string;
    itemName: string;
    unitPrice: string;
    quantity: number;
    manufactureDate: Date | null;
    expireDate: Date | null;
  }> = [];

  for (const item of parsed.data.items) {
    const manufactureDate = item.manufactureDate ? parseDDMMYYYY(item.manufactureDate) : null;
    const expireDate = item.expireDate ? parseDDMMYYYY(item.expireDate) : null;
    if (item.manufactureDate && !manufactureDate) {
      return NextResponse.json(
        { error: "Invalid manufacture date in rows" },
        { status: 400 }
      );
    }
    if (item.manufactureDate && !isManufactureDateAllowed(item.manufactureDate)) {
      return NextResponse.json(
        { error: MANUFACTURE_DATE_TOO_OLD_MESSAGE },
        { status: 400 }
      );
    }
    if (item.expireDate && !expireDate) {
      return NextResponse.json(
        { error: "Invalid expire date in rows" },
        { status: 400 }
      );
    }
    if (manufactureDate && expireDate && expireDate < manufactureDate) {
      return NextResponse.json(
        { error: "Expire date must be after manufacture date" },
        { status: 400 }
      );
    }
    items.push({
      locationId: resolvedMode === "single" ? parsed.data.locationId! : item.locationId!,
      itemCode: item.itemCode,
      itemName: item.itemName,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      manufactureDate,
      expireDate,
    });
  }

  await prisma.$transaction(async (tx) => {
    await (tx as unknown as {
      stickerBatchItem: {
        deleteMany: (args: {
          where: { companyId: string; stickerBatchId: string };
        }) => Promise<{ count: number }>;
      };
    }).stickerBatchItem.deleteMany({
      where: {
        companyId,
        stickerBatchId: batchId,
      },
    });

    await (tx as unknown as {
      stickerBatchItem: {
        createMany: (args: {
          data: Array<{
            companyId: string;
            stickerBatchId: string;
        companyLocationId: string;
        itemCode: string;
        itemName: string;
            unitPrice: string;
            quantity: number;
            manufactureDate: Date | null;
            expireDate: Date | null;
          }>;
        }) => Promise<{ count: number }>;
      };
    }).stickerBatchItem.createMany({
      data: items.map((item) => ({
        companyId,
        stickerBatchId: batchId,
        companyLocationId: item.locationId,
        itemCode: item.itemCode,
        itemName: item.itemName,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
        manufactureDate: item.manufactureDate,
        expireDate: item.expireDate,
      })),
    });
  });

  return NextResponse.json({ ok: true, count: items.length });
}
