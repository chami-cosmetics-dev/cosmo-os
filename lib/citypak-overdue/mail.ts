import { CITYPAK_OVERDUE_UPDATE_TYPES, type CitypakOverdueUpdateType } from "@/lib/citypak-overdue/actions";
import {
  CITYPAK_DETAILS_CHANGE_MAIL_TEMPLATE,
  CITYPAK_FOLLOW_UP_MAIL_TEMPLATE,
} from "@/lib/citypak-overdue/mail-templates";
import {
  escapeEmailHtml,
  parseEmailAddressList,
  renderEmailTemplatePlaceholders,
} from "@/lib/email-templates/render";
import { sendStockHealthSummaryEmail } from "@/lib/maileroo";
import { prisma } from "@/lib/prisma";

export type CitypakMailRow = {
  type: string;
  invoiceLabel: string;
  waybillNo: string;
  customerName: string | null;
  newPhone: string | null;
  newAddress: string | null;
  remarks: string | null;
  merchantEmail: string | null;
};

const CELL = "padding:8px;border:1px solid #ddd;text-align:left;vertical-align:top;";

function table(headers: string[], rows: string[][]) {
  const head = headers.map((h) => `<th style="${CELL}background:#f9f9f9;">${h}</th>`).join("");
  const body = rows
    .map((row) => `<tr>${row.map((v) => `<td style="${CELL}">${escapeEmailHtml(v)}</td>`).join("")}</tr>`)
    .join("");
  return `<table style="border-collapse:collapse;width:100%;margin:12px 0;"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function updateType(row: CitypakMailRow) {
  return CITYPAK_OVERDUE_UPDATE_TYPES[row.type as CitypakOverdueUpdateType];
}

function followUpSection(intro: string, rows: CitypakMailRow[]) {
  if (rows.length === 0) return "";
  return `<p>${intro}</p>${table(
    ["Order No", "Waybill No", "CityPak Action"],
    rows.map((row) => [row.invoiceLabel, row.waybillNo, updateType(row).action]),
  )}`;
}

/** Merchant names never go into the CityPak mail. */
export function buildFollowUpSections(rows: CitypakMailRow[]) {
  return {
    deliverSectionHtml: followUpSection(
      "Please find below the packages that remain undelivered after 5 days. We have contacted the customers. We kindly request you to deliver these packages immediately and update us with the delivery status, or the reason if delivery is not possible.",
      rows.filter((row) => row.type !== "refused"),
    ),
    returnSectionHtml: followUpSection(
      "Please find below the packages that the customers no longer wish to receive. We kindly request you to cancel the delivery and return these packages to our Stores Department at the earliest. Please confirm the return handover schedule and share the return waybill details.",
      rows.filter((row) => row.type === "refused"),
    ),
  };
}

export function buildDetailsTableHtml(rows: CitypakMailRow[]) {
  return table(
    ["Waybill No", "Invoice No", "Customer Name", "New Contact No", "New Delivery Address", "Merchant Remarks"],
    rows.map((row) => [
      row.waybillNo,
      row.invoiceLabel,
      row.customerName ?? "",
      row.newPhone ?? "No change",
      row.newAddress ?? "No change",
      row.remarks ?? "",
    ]),
  );
}

/** Sends the company's pending updates. A mail with nothing pending is not sent. */
export async function sendPendingCitypakOverdueMails(companyId: string, now: Date = new Date()) {
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
  const reportDate = now.toLocaleDateString("en-CA", { timeZone: "Asia/Colombo" });
  const results: Array<{ key: string; status: "sent" | "failed" | "empty"; count: number }> = [];

  for (const builtin of [CITYPAK_FOLLOW_UP_MAIL_TEMPLATE, CITYPAK_DETAILS_CHANGE_MAIL_TEMPLATE]) {
    const isDetails = builtin === CITYPAK_DETAILS_CHANGE_MAIL_TEMPLATE;
    const where = { companyId, type: isDetails ? "details_change" : { not: "details_change" } };
    // Claim first, so a repeated cron call cannot mail the same rows twice.
    const claim = new Date();
    const { count } = await prisma.citypakOverdueUpdate.updateMany({
      where: { ...where, sentAt: null },
      data: { sentAt: claim },
    });
    if (count === 0) {
      results.push({ key: builtin.key, status: "empty", count });
      continue;
    }
    const claimed = { ...where, sentAt: claim };

    let sent: { success: boolean; message?: string };
    try {
      const rows = (
        await prisma.citypakOverdueUpdate.findMany({
          where: claimed,
          orderBy: { createdAt: "asc" },
          include: { merchant: { select: { email: true } } },
        })
      ).map((row) => ({ ...row, merchantEmail: row.merchant?.email ?? null }));
      const template =
        (await prisma.emailTemplate.findUnique({
          where: { companyId_key: { companyId, key: builtin.key } },
        })) ?? builtin;
      const vars = {
        companyName: company?.name ?? "",
        reportDate,
        ...(isDetails ? { detailsTableHtml: buildDetailsTableHtml(rows) } : buildFollowUpSections(rows)),
      };
      const html = renderEmailTemplatePlaceholders(template.bodyHtml, vars);
      const merchantEmails = isDetails ? rows.flatMap((row) => row.merchantEmail ?? []) : [];
      sent = await sendStockHealthSummaryEmail({
        toEmails: parseEmailAddressList(template.recipients),
        ccEmails: [...parseEmailAddressList(template.ccRecipients), ...merchantEmails],
        subject: renderEmailTemplatePlaceholders(template.subject, vars),
        html,
        plain: html.replace(/<\/(p|tr)>/g, "\n").replace(/<\/t[dh]>/g, " | ").replace(/<[^>]+>/g, ""),
      });
    } catch (error) {
      sent = { success: false, message: error instanceof Error ? error.message : String(error) };
    }

    if (!sent.success) {
      console.error(`CityPak overdue mail ${builtin.key} failed for ${companyId}: ${sent.message}`);
      // Back to pending: goes out with the next run.
      await prisma.citypakOverdueUpdate.updateMany({ where: claimed, data: { sentAt: null } });
    }
    results.push({ key: builtin.key, status: sent.success ? "sent" : "failed", count });
  }
  return results;
}
