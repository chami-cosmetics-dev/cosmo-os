import { NextResponse } from "next/server";

import {
  loadCallConversionCallDetails,
  loadCallConversion,
  CALL_CONVERSION_NOT_ALLOCATED_KEY,
  CALL_CONVERSION_NOT_ALLOCATED_LABEL,
  parseCallConversionRange,
} from "@/lib/customer-insight/call-conversion";
import {
  buildFirstPurchaseTable,
  buildRepeatOrdersTable,
} from "@/lib/customer-insight/call-conversion-calc";
import { buildPurchaseChannelTable } from "@/lib/customer-insight/call-conversion-channel";
import { requireCallConversionAccess } from "@/lib/customer-insight/call-conversion-access";
import { loadRepeatOrderDetails } from "@/lib/customer-insight/call-conversion-repeat-details";
import {
  buildCallConversionWorkbook,
  buildCallDetailsWorkbook,
  buildRepeatOrderDetailsWorkbook,
} from "@/lib/customer-insight/call-conversion-workbook";
import { timedReport } from "@/lib/reports/time-report";

export const dynamic = "force-dynamic";

const NOT_ALLOCATED = {
  key: CALL_CONVERSION_NOT_ALLOCATED_KEY,
  label: CALL_CONVERSION_NOT_ALLOCATED_LABEL,
};

/**
 * ?report=details → contact history (one row per call);
 * ?report=repeat-details → Table 3 breakdown (one row per recurring order);
 * otherwise the tables workbook.
 */
async function handleGet(request: Request) {
  const access = await requireCallConversionAccess();
  if (!access.ok) return access.response;

  const searchParams = new URL(request.url).searchParams;
  const range = parseCallConversionRange(searchParams);
  if ("error" in range) {
    return NextResponse.json({ error: range.error }, { status: 400 });
  }

  const report = searchParams.get("report");
  const details = report === "details";
  const repeatDetails = report === "repeat-details";
  const buffer = details
    ? await buildCallDetailsWorkbook({
        ...range,
        rows: await loadCallConversionCallDetails(access.companyId, range),
      })
    : repeatDetails
      ? await buildRepeatOrderDetailsWorkbook({
          ...range,
          rows: await loadRepeatOrderDetails(access.companyId, range),
        })
      : await (async () => {
          const { calls, unanswered } = await loadCallConversion(
            access.companyId,
            range,
          );
          return buildCallConversionWorkbook({
            ...range,
            firstPurchase: buildFirstPurchaseTable(calls, unanswered),
            purchaseChannel: buildPurchaseChannelTable(calls, unanswered),
            repeatOrders: buildRepeatOrdersTable(calls, NOT_ALLOCATED, unanswered),
          });
        })();

  const suffix = details
    ? "-call-details"
    : repeatDetails
      ? "-repeat-order-details"
      : "";
  const fileName = `call-conversion${suffix}-${range.fromYmd}-to-${range.toYmd}.xlsx`;
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}

export const GET = timedReport("insight-call-conversion", handleGet);
