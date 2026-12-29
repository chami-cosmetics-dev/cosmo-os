import { NextRequest, NextResponse } from "next/server";

import { filterAllocatedContacts } from "@/lib/customer-insight/filters";
import { readInsightFilterList } from "@/lib/customer-insight/filter-query-params";
import {
  canFilterAllInsightContacts,
  hasInsightAdminView,
} from "@/lib/customer-insight/ownership";
import { requirePermission } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { customerInsightFilterQuerySchema } from "@/lib/validation/customer-insight";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function queryParam(value: string | null): string | undefined {
  const trimmed = (value ?? "").trim();
  return trimmed || undefined;
}

export async function GET(request: NextRequest) {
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

  const sp = request.nextUrl.searchParams;
  const parsed = customerInsightFilterQuerySchema.safeParse({
    brand: readInsightFilterList(sp, "brand"),
    item: readInsightFilterList(sp, "item"),
    itemStatusCategory: readInsightFilterList(sp, "itemStatusCategory"),
    city: queryParam(sp.get("city")),
    assignedMerchant: queryParam(sp.get("assignedMerchant")),
    purchaseLocationId: queryParam(sp.get("purchaseLocationId")),
    osRegLocation: queryParam(sp.get("osRegLocation")),
    osRegCreated: queryParam(sp.get("osRegCreated")),
    osRegAlready: queryParam(sp.get("osRegAlready")),
    customerType: queryParam(sp.get("customerType")),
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
    page: queryParam(sp.get("page")),
    pageSize: queryParam(sp.get("pageSize")),
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const roleNames = (auth.context!.roleNames as string[]) ?? [];
  const permissionKeys = (auth.context!.permissionKeys as string[]) ?? [];
  const isAdminView = hasInsightAdminView({ roleNames, permissionKeys });
  if (
    (parsed.data.assignedMerchant ||
      parsed.data.purchaseLocationId ||
      parsed.data.osRegLocation ||
      parsed.data.osRegCreated ||
      parsed.data.osRegAlready) &&
    !isAdminView
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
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

  const result = await filterAllocatedContacts({
    companyId,
    viewer,
    isAdmin: isAdminView,
    scopeAllContacts,
    brands: parsed.data.brand,
    items: parsed.data.item,
    itemStatusCategories: parsed.data.itemStatusCategory,
    city: parsed.data.city,
    assignedMerchant: parsed.data.assignedMerchant,
    purchaseLocationId: parsed.data.purchaseLocationId,
    osRegLocation: parsed.data.osRegLocation,
    osRegCreated: parsed.data.osRegCreated,
    osRegAlready: parsed.data.osRegAlready,
    customerType: parsed.data.customerType,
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
    page: parsed.data.page,
    pageSize: parsed.data.pageSize,
  });

  return NextResponse.json(result);
}
