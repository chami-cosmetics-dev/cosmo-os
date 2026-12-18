import { NextResponse } from "next/server";

import {
  loadCallConversion,
  CALL_CONVERSION_NOT_ALLOCATED_KEY,
  CALL_CONVERSION_NOT_ALLOCATED_LABEL,
  parseCallConversionRange,
  resolveAllCallsRange,
} from "@/lib/customer-insight/call-conversion";
import {
  buildFirstPurchaseTable,
  buildRepeatOrdersTable,
} from "@/lib/customer-insight/call-conversion-calc";
import {
  buildChannelChart,
  buildPurchaseChannelTable,
} from "@/lib/customer-insight/call-conversion-channel";
import { requireCallConversionAccess } from "@/lib/customer-insight/call-conversion-access";

export const dynamic = "force-dynamic";

const NOT_ALLOCATED = {
  key: CALL_CONVERSION_NOT_ALLOCATED_KEY,
  label: CALL_CONVERSION_NOT_ALLOCATED_LABEL,
};

export async function GET(request: Request) {
  const access = await requireCallConversionAccess();
  if (!access.ok) return access.response;

  const searchParams = new URL(request.url).searchParams;
  // all=1 (Channel Chart "Up to now"): every call from the first one up to today.
  const range =
    searchParams.get("all") === "1"
      ? await resolveAllCallsRange(access.companyId)
      : parseCallConversionRange(searchParams);
  if ("error" in range) {
    return NextResponse.json({ error: range.error }, { status: 400 });
  }

  const { calls, unanswered } = await loadCallConversion(access.companyId, range);
  const purchaseChannel = buildPurchaseChannelTable(calls, unanswered);
  return NextResponse.json({
    range,
    firstPurchase: buildFirstPurchaseTable(calls, unanswered),
    purchaseChannel,
    repeatOrders: buildRepeatOrdersTable(calls, NOT_ALLOCATED, unanswered),
    // Channel Chart: Table 2's first orders per calling merchant, in 3 groups.
    channelChart: buildChannelChart(purchaseChannel),
  });
}
