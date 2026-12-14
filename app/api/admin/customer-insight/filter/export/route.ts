import { NextRequest, NextResponse } from "next/server";

import { loadAssignedMerchantAliasMap } from "@/lib/customer-insight/allocation-summary";
import { filterAllocatedContacts } from "@/lib/customer-insight/filters";
import { latestCallUpdateRemark } from "@/lib/customer-insight/call-update-remark";
import { readInsightFilterList } from "@/lib/customer-insight/filter-query-params";
import {
  canFilterAllInsightContacts,
  hasInsightAdminView,
} from "@/lib/customer-insight/ownership";
import { prisma } from "@/lib/prisma";
import { logReportDownload } from "@/lib/report-download-log";
import { requirePermission } from "@/lib/rbac";
import { formatStoredAllocatedMerchant } from "@/lib/reports/allocated-merchant-format";
import { buildCsv, formatCsvDataLine, formatCsvHeaderLine, formatIsoDate, type CsvPrimitive } from "@/lib/reports/csv";
import { customerInsightFilterExportQuerySchema } from "@/lib/validation/customer-insight";
import { timedReport } from "@/lib/reports/time-report";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

function queryParam(value: string | null): string | undefined {
  const trimmed = (value ?? "").trim();
  return trimmed || undefined;
}

async function handleGet(request: NextRequest) {
  const auth = await requirePermission("contacts.insight.read");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const companyId = auth.context!.user?.companyId ?? null;
  const user = auth.context!.user;
  if (!companyId || !user) {
    return NextResponse.json(
      { error: "No company associated with your account" },
      { status: 404 }
    );
  }

  const roleNames = (auth.context!.roleNames as string[]) ?? [];
  const permissionKeys = (auth.context!.permissionKeys as string[]) ?? [];
  if (!hasInsightAdminView({ roleNames, permissionKeys })) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const sp = request.nextUrl.searchParams;
  const parsed = customerInsightFilterExportQuerySchema.safeParse({
    brand: readInsightFilterList(sp, "brand"),
    item: readInsightFilterList(sp, "item"),
    itemStatusCategory: readInsightFilterList(sp, "itemStatusCategory"),
    city: queryParam(sp.get("city")),
    assignedMerchant: queryParam(sp.get("assignedMerchant")),
    purchaseLocationId: queryParam(sp.get("purchaseLocationId")),
    osRegLocation: queryParam(sp.get("osRegLocation")),
    osRegCreated: queryParam(sp.get("osRegCreated")),
    osRegAlready: queryParam(sp.get("osRegAlready")),
    minTotal: queryParam(sp.get("minTotal")),
    maxTotal: queryParam(sp.get("maxTotal")),
    birthdayFrom: queryParam(sp.get("birthdayFrom")),
    birthdayTo: queryParam(sp.get("birthdayTo")),
    lastContactedFrom: queryParam(sp.get("lastContactedFrom")),
    lastContactedTo: queryParam(sp.get("lastContactedTo")),
    allocatedFrom: queryParam(sp.get("allocatedFrom")),
    allocatedTo: queryParam(sp.get("allocatedTo")),
    loyaltyRegisteredFrom: queryParam(sp.get("loyaltyRegisteredFrom")),
    loyaltyRegisteredTo: queryParam(sp.get("loyaltyRegisteredTo")),
    notInterestedInLoyalty: queryParam(sp.get("notInterestedInLoyalty")),
    noPurchaseFrom: queryParam(sp.get("noPurchaseFrom")),
    noPurchaseTo: queryParam(sp.get("noPurchaseTo")),
    purchasedFrom: queryParam(sp.get("purchasedFrom")),
    purchasedTo: queryParam(sp.get("purchasedTo")),
    callUpdateStatus: queryParam(sp.get("callUpdateStatus")),
    noPurchaseMonths: queryParam(sp.get("noPurchaseMonths")),
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: { couponCodes: true },
  });
  const viewer = {
    knownName: user.knownName ?? null,
    name: user.name ?? null,
    email: user.email ?? null,
    roleNames,
    couponCodes: dbUser?.couponCodes ?? null,
  };

  const scopeAllContacts = canFilterAllInsightContacts({
    roleNames,
    permissionKeys,
  });

  const filterInput = {
    companyId,
    viewer,
    isAdmin: true,
    scopeAllContacts,
    brands: parsed.data.brand,
    items: parsed.data.item,
    itemStatusCategories: parsed.data.itemStatusCategory,
    city: parsed.data.city,
    assignedMerchant: parsed.data.assignedMerchant,
    purchaseLocationId: parsed.data.purchaseLocationId,
    osRegLocation: parsed.data.osRegLocation,
    osRegCreated:
      parsed.data.osRegLocation ||
      parsed.data.osRegCreated ||
      parsed.data.osRegAlready
        ? true
        : undefined,
    osRegAlready: undefined,
    minTotal: parsed.data.minTotal,
    maxTotal: parsed.data.maxTotal,
    birthdayFrom: parsed.data.birthdayFrom,
    birthdayTo: parsed.data.birthdayTo,
    lastContactedFrom: parsed.data.lastContactedFrom,
    lastContactedTo: parsed.data.lastContactedTo,
    allocatedFrom: parsed.data.allocatedFrom,
    allocatedTo: parsed.data.allocatedTo,
    loyaltyRegisteredFrom: parsed.data.loyaltyRegisteredFrom,
    loyaltyRegisteredTo: parsed.data.loyaltyRegisteredTo,
    notInterestedInLoyalty: parsed.data.notInterestedInLoyalty,
    noPurchaseFrom: parsed.data.noPurchaseFrom,
    noPurchaseTo: parsed.data.noPurchaseTo,
    purchasedFrom: parsed.data.purchasedFrom,
    purchasedTo: parsed.data.purchasedTo,
    callUpdateStatus: parsed.data.callUpdateStatus,
    noPurchaseMonths: parsed.data.noPurchaseMonths,
    page: 1,
    pageSize: 25,
    forExport: true,
  } as const;

  const includeBrand = Boolean(parsed.data.brand?.length);
  const includeItem = Boolean(
    parsed.data.item?.length || parsed.data.itemStatusCategory?.length
  );
  const headers = [
    "contact_id",
    "name",
    "phone_number",
    "email",
    "remarks",
    "assigned_merchant",
    "lifetime_total",
    "loyalty_tier",
    "loyalty_code",
    "loyalty_eligible",
    "loyalty_stage",
    "last_purchased_date",
    "first_purchased_date",
    "last_contacted_date",
    "call_update_status",
    ...(includeBrand ? (["brand_spend"] as const) : []),
    ...(includeItem ? (["item_spend"] as const) : []),
  ] as const;

  type FilterResult = Awaited<ReturnType<typeof filterAllocatedContacts>>;
  type AliasMap = Awaited<ReturnType<typeof loadAssignedMerchantAliasMap>>;
  const contactDetails = async (items: FilterResult["items"]) => {
    const ids = items.map((row) => row.contactId);
    if (!ids.length) return new Map<string, { email: string; remark: string }>();
    const [contacts, updates] = await Promise.all([
      prisma.contactMaster.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, email: true } }),
      prisma.contactAllocationUpdate.findMany({ where: { companyId, contactId: { in: ids }, NOT: { category: "allocation" } }, select: { contactId: true, createdAt: true, remark: true, outcome: true }, orderBy: { createdAt: "asc" } }),
    ]);
    const details = new Map(contacts.map((contact) => [contact.id, { email: contact.email ?? "", remark: "" }]));
    const byContact = new Map<string, typeof updates>();
    for (const update of updates) { const rows = byContact.get(update.contactId) ?? []; rows.push(update); byContact.set(update.contactId, rows); }
    for (const [id, rows] of byContact) { const detail = details.get(id); if (detail) detail.remark = latestCallUpdateRemark(rows) ?? ""; }
    return details;
  };
  const csvRow = (row: FilterResult["items"][number], aliasToRoster: AliasMap, details: Map<string, { email: string; remark: string }>): Record<string, CsvPrimitive> => ({
    contact_id: row.contactId,
    name: row.name,
    phone_number: row.phoneNumber ?? "",
    email: details.get(row.contactId)?.email ?? "",
    remarks: details.get(row.contactId)?.remark ?? "",
    assigned_merchant: formatStoredAllocatedMerchant(
      row.assignedMerchant,
      aliasToRoster
    ),
    lifetime_total: row.lifetimeTotal.toFixed(2),
    loyalty_tier: row.loyalty.label,
    loyalty_code: row.loyalty.code ?? "",
    loyalty_eligible: row.loyaltyEligibility
      ? `${row.loyaltyEligibility.suggestedTier}${
          row.loyaltyEligibility.kind === "upgrade" ? "_upgrade" : ""
        }`
      : "",
    loyalty_stage: row.loyaltyStage ?? "",
    last_purchased_date: row.lastPurchaseAt
      ? formatIsoDate(new Date(row.lastPurchaseAt))
      : "",
    first_purchased_date: row.firstPurchaseAt
      ? formatIsoDate(new Date(row.firstPurchaseAt))
      : "",
    last_contacted_date: row.lastContactedAt
      ? formatIsoDate(new Date(row.lastContactedAt))
      : "",
    call_update_status: row.callUpdateStatus,
    ...(includeBrand
      ? { brand_spend: (row.brandSpend ?? 0).toFixed(2) }
      : {}),
    ...(includeItem ? { item_spend: (row.itemSpend ?? 0).toFixed(2) } : {}),
  });

  const fileName = "customer-insight-filter-export.csv";
  await logReportDownload({
    companyId,
    userId: user.id,
    reportKey: "customer_insight:filter_export",
    reportLabel: "Customer Insight Filter Export",
    filters: sp.toString(),
    fileName,
  });

  // The unfiltered export can include the entire company. Keep each database
  // load and CSV chunk bounded, and send headers before processing all pages.
  if (!sp.toString()) {
    const pageSize = 1_000;
    const encoder = new TextEncoder();
    let page = 1;
    let totalPages: number | null = null;
    let aliasToRoster: AliasMap | null = null;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(formatCsvHeaderLine(headers)));
      },
      async pull(controller) {
        try {
          if (totalPages !== null && page > totalPages) return controller.close();
          aliasToRoster ??= await loadAssignedMerchantAliasMap(companyId);
          const result = await filterAllocatedContacts({ ...filterInput, page, pageSize, forExport: false, skipTotalCount: page > 1 });
          const details = await contactDetails(result.items);
          if (page === 1) totalPages = Math.ceil(result.pagination.total / pageSize);
          const chunk = result.items.map((row) => formatCsvDataLine(headers, csvRow(row, aliasToRoster!, details))).join("");
          if (chunk) controller.enqueue(encoder.encode(chunk));
          page++;
          if (page > totalPages!) controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
    });
    return new NextResponse(stream, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const [result, aliasToRoster] = await Promise.all([
    filterAllocatedContacts(filterInput),
    loadAssignedMerchantAliasMap(companyId),
  ]);
  const details = await contactDetails(result.items);
  const csv = buildCsv(headers, result.items.map((row) => csvRow(row, aliasToRoster, details)));

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}

export const GET = timedReport("insight-filter", handleGet);
