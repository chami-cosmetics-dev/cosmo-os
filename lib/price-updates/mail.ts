import "server-only";
import { priceUpdateId } from "./identifier";

import { PRICE_UPDATE_ANNOUNCEMENT_KEY, PRICE_UPDATE_ANNOUNCEMENT_TEMPLATE } from "@/lib/email-templates/catalog";
import { invalidEmailEntries, recipientProblem, recipientsText } from "@/lib/email-logs/mail-log-store";
import { escapeEmailHtml, parseEmailAddressList, renderEmailTemplatePlaceholders } from "@/lib/email-templates/render";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { sendErpSyncFailureAlertEmail } from "@/lib/maileroo";
import { prisma } from "@/lib/prisma";
import type { PriceUpdateAccess } from "./access";

type Amount = number | string | { toString(): string };
export type PriceUpdateMailData = {
  id: string;
  requestNumber: number;
  title: string;
  reason: string;
  createdByName: string;
  submittedAt: Date | null;
  companyName: string;
  items: Array<{
    sku: string;
    itemName: string;
    prices: Array<{ slot: string; priceList: string; oldRate: Amount | null; rate: Amount }>;
    tasks: Array<{ outletId: string; outletName: string; priceList: string; stockAtSubmission: Amount; requiredQuantity: number }>;
  }>;
};

const escaped = (value: unknown) => escapeEmailHtml(String(value ?? "")).replace(/'/g, "&#39;");
const rateText = (value: Amount | null) => value === null ? "Not set" : String(value);

/** Shared by submitted requests and the settings test-send sample. All request text is escaped. */
export function renderPriceUpdateEmail(
  template: { subject: string; bodyHtml: string },
  request: PriceUpdateMailData,
) {
  const priceRows = request.items.flatMap((item) => item.prices.map((price) => [
    item.sku, item.itemName, price.slot.toUpperCase(), price.priceList,
    rateText(price.oldRate), rateText(price.rate),
    [...new Set(item.tasks.filter((task) => task.priceList === price.priceList).map((task) => task.outletName))].join(", ") || "None",
  ]));
  const outletRows = request.items.flatMap((item) => item.tasks.map((task) => [
    task.outletName, item.sku, task.priceList, String(task.stockAtSubmission), String(task.requiredQuantity),
  ]));
  const table = (headers: string[], rows: string[][]) =>
    `<table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse"><thead><tr>${headers.map((h) => `<th>${escaped(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${escaped(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const priceHeaders = ["SKU", "Item", "ERP", "Price list", "Old price", "New price", "Outlets"];
  const outletHeaders = ["Outlet", "SKU", "Price list", "Stock at submission", "Stickers required"];
  const values = {
    companyName: request.companyName,
    requestTitle: request.title,
    requestId: priceUpdateId(request.requestNumber),
    submittedBy: request.createdByName,
    submittedAt: request.submittedAt?.toLocaleString("en-LK", { timeZone: "Asia/Colombo" }) ?? "Not submitted",
    reason: request.reason,
    itemCount: request.items.length,
    outletCount: new Set(request.items.flatMap((item) => item.tasks.map((task) => task.outletId))).size,
  };
  const textValues = {
    ...values,
    summaryTableHtml: [priceHeaders, ...priceRows].map((row) => row.join(" | ")).join("\n"),
    outletsTableHtml: [outletHeaders, ...outletRows].map((row) => row.join(" | ")).join("\n"),
  };
  const html = renderEmailTemplatePlaceholders(template.bodyHtml, {
    ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, escaped(value)])),
    summaryTableHtml: table(priceHeaders, priceRows),
    outletsTableHtml: table(outletHeaders, outletRows),
  });
  const subject = renderEmailTemplatePlaceholders(template.subject, textValues).replace(/[\r\n]+/g, " ");
  const plain = renderEmailTemplatePlaceholders(
    template.bodyHtml.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]*>/g, " "),
    textValues,
  ).trim() || subject;
  return { subject, html, plain };
}

/** Synthetic only: no request lookup, ERP calls, or workflow state changes. */
export function priceUpdateEmailSample(companyName: string): PriceUpdateMailData {
  return {
    id: "SAMPLE-PRICE-UPDATE", requestNumber: 1, title: "Sample selling price update", reason: "Supplier price revision",
    createdByName: "Sample Purchasing User", submittedAt: new Date(), companyName,
    items: [{
      sku: "SAMPLE-SKU", itemName: "Sample product",
      prices: [{ slot: "erp1", priceList: "Standard Selling", oldRate: "1500.00", rate: "1650.00" }],
      tasks: [{ outletId: "sample-outlet", outletName: "Sample Outlet", priceList: "Standard Selling", stockAtSubmission: 8, requiredQuantity: 8 }],
    }],
  };
}

/** Called while workflow holds busyAt. Mail failures must not roll back or fail submission. */
export async function sendPriceUpdateEmail(access: PriceUpdateAccess, id: string): Promise<void> {
  if (isVaultOsDeployment() || !access.permissions.manage) return;
  let ownedRequest = false;
  let sent = false;
  let failure: string | null = null;
  let recipients = "";
  try {
    const request = await prisma.priceUpdateRequest.findFirst({
      where: { id, companyId: access.companyId },
      include: { items: { include: { prices: true, tasks: true } } },
    });
    if (!request || request.status !== "ACTIVE" || request.emailStatus === "SENT") return;
    ownedRequest = true;
    const [stored, company] = await Promise.all([
      prisma.emailTemplate.findUnique({ where: { companyId_key: { companyId: access.companyId, key: PRICE_UPDATE_ANNOUNCEMENT_KEY } } }),
      prisma.company.findUnique({ where: { id: access.companyId }, select: { name: true } }),
    ]);
    const template = stored ?? PRICE_UPDATE_ANNOUNCEMENT_TEMPLATE;
    const to = parseEmailAddressList(template.recipients);
    const cc = parseEmailAddressList(template.ccRecipients).filter((email) => !to.includes(email));
    recipients = recipientsText({ to, cc });
    const problem = recipientProblem({ templateName: template.name, to, invalid: invalidEmailEntries(template.recipients, template.ccRecipients) });
    if (problem) throw new Error(problem);
    const rendered = renderPriceUpdateEmail(template, { ...request, companyName: company?.name ?? "" });
    const result = await sendErpSyncFailureAlertEmail({ toEmails: to, ccEmails: cc, ...rendered });
    sent = result.success;
    if (!sent) failure = result.message || "Price update announcement could not be sent";
  } catch (error) {
    failure = error instanceof Error ? error.message : "Price update announcement could not be sent";
  }
  if (!ownedRequest) {
    // No verified tenant request means no state or audit write is safe.
    if (failure) console.error("[price-updates] Could not load request for announcement");
    return;
  }
  try {
    // One atomic write keeps the saved state and its audit entry together.
    await prisma.priceUpdateRequest.update({
      where: { id, companyId: access.companyId },
      data: {
        emailStatus: sent ? "SENT" : "FAILED",
        emailError: sent ? null : (failure || "Price update announcement could not be sent").slice(0, 1000),
        activities: { create: {
          actorId: access.userId, actorName: access.actorName,
          action: sent ? "EMAIL_SENT" : "EMAIL_FAILED",
          detail: [recipients, failure].filter(Boolean).join(". ").slice(0, 2000),
        } },
      },
    });
  } catch {
    // In particular, never relabel an accepted send FAILED if audit persistence fails.
    console.error("[price-updates] Could not persist announcement delivery state");
  }
}
