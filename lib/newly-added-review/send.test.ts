import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Builds a real Excel file; can pass 5s when the whole suite runs in parallel.
vi.setConfig({ testTimeout: 30_000 });

/** Send paths without ERP or Maileroo: once per month, empty recipients, test link never logged. */

const { sendStockHealthSummaryEmail, sendErpSyncFailureAlertEmail, log, saved, erp, snapshots } = vi.hoisted(() => ({
  /** Live ERP priorities by SKU. */
  erp: { priorities: new Map<string, string | null>() },
  snapshots: [] as Array<{ companyId: string; snapshotDate: string; commonSku: string; status: string; itemName: string | null }>,
  sendStockHealthSummaryEmail: vi.fn(async () => ({ success: true }) as { success: boolean; message?: string }),
  sendErpSyncFailureAlertEmail: vi.fn(async () => ({ success: true })),
  log: new Map<string, { id: string; status: string; error?: string | null; updatedAt?: Date }>(),
  /** The saved Email Template (Settings → Email Templates); null = never saved. */
  saved: {
    followUp: null as null | { name: string; subject: string; bodyHtml: string; recipients: string; ccRecipients: string },
    template: null as null | { name: string; subject: string; bodyHtml: string; recipients: string; ccRecipients: string },
  },
}));

const key = (w: { companyId_mailDate_part: { companyId: string; mailDate: string; part: string } }) =>
  `${w.companyId_mailDate_part.companyId}|${w.companyId_mailDate_part.mailDate}|${w.companyId_mailDate_part.part}`;

vi.mock("@/lib/maileroo", () => ({ sendStockHealthSummaryEmail, sendErpSyncFailureAlertEmail }));
vi.mock("@/lib/rbac", () => ({
  requirePermission: vi.fn(async () => ({ ok: true, context: { user: { id: "u1" } } })),
}));
vi.mock("@/lib/prisma", async () => {
  const { Prisma } = await import("@prisma/client");
  return {
    prisma: {
      company: {
        findMany: vi.fn(async () => [{ id: "co1" }]),
        findUnique: vi.fn(async () => ({ name: "Test Co" })),
      },
      user: { findUnique: vi.fn(async () => ({ companyId: "co1" })) },
      emailTemplate: {
        findUnique: vi.fn(async ({ where }: { where: { companyId_key: { key: string } } }) =>
          where.companyId_key.key === "newly_added_priority_review"
            ? saved.template
            : where.companyId_key.key === "newly_added_priority_follow_up"
              ? saved.followUp
              : null,
        ),
      },
      stockHealthSummaryMail: {
        findUnique: vi.fn(async ({ where }) => log.get(key(where)) ?? null),
        create: vi.fn(async ({ data }) => {
          const k = `${data.companyId}|${data.mailDate}|${data.part}`;
          if (log.has(k)) throw new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "x" });
          log.set(k, { id: k, status: data.status, updatedAt: new Date("2026-12-01T03:30:00Z") });
          return { id: k };
        }),
        upsert: vi.fn(async ({ where, create, update }) => {
          const k = key(where);
          const row = log.get(k);
          if (row) Object.assign(row, update);
          else log.set(k, { id: k, status: create.status, error: create.error });
          return { id: k };
        }),
        updateMany: vi.fn(async ({ where, data }) => {
          const k = `${where.companyId}|${where.mailDate}|${where.part}`;
          const row = log.get(k);
          if (row && row.status === where.status) {
            row.status = data.status;
            return { count: 1 };
          }
          return { count: 0 };
        }),
        update: vi.fn(async ({ where, data }) => {
          const row = where.id ? log.get(where.id) : log.get(key(where));
          row!.status = data.status;
          row!.error = data.error;
          return {};
        }),
      },
      stockHealthSkuSnapshot: {
        findMany: vi.fn(async ({ where }) =>
          snapshots.filter((s) => s.snapshotDate === where.snapshotDate && s.status === where.status),
        ),
        deleteMany: vi.fn(async () => ({ count: 0 })),
        createMany: vi.fn(async ({ data }) => {
          snapshots.push(...data);
          return { count: data.length };
        }),
      },
      $transaction: vi.fn(async (writes: Promise<unknown>[]) => Promise.all(writes)),
      stockHealthSummaryMailAttempt: { create: vi.fn(async () => ({})) },
    },
  };
});
vi.mock("@/lib/item-trends/catalog", () => ({
  loadSkuCatalog: vi.fn(async () =>
    new Map([
      ["OLD_1", { sku: "OLD_1", title: "Old item", erp1ProductPriority: "Newly Added", erp2ProductPriority: null }],
      ["NEW_1", { sku: "NEW_1", title: "New item", erp1ProductPriority: null, erp2ProductPriority: "Newly Added" }],
      ["TOP_1", { sku: "TOP_1", title: "Top item", erp1ProductPriority: "Top", erp2ProductPriority: null }],
    ]),
  ),
}));
vi.mock("@/lib/product-items/erp-priority-sync", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/product-items/erp-priority-sync")>()),
  fetchErpProductPriorities: vi.fn(async () => ({ bySku: erp.priorities, fieldName: "custom_product_priority" })),
}));
// Stock Health's own live items (the December comparison).
vi.mock("@/lib/stock-health/weekly-summary", () => ({
  getLiveStockHealthData: vi.fn(async () => ({
    items: [...erp.priorities].map(([sku, priority]) => ({ sku, priority, brand: null, siteStatus: null, itemName: null })),
    stockBySku: new Map(),
  })),
  readExcludedSkus: vi.fn(async () => ({ exact: new Set(), prefixes: [], countAnyway: new Set() })),
}));
vi.mock("@/lib/sales-budget/sales-data", () => ({
  getSalesBudgetSalesData: vi.fn(async () => ({
    bySku: new Map([
      [
        "OLD_1",
        [
          // Same month across channels is summed: 5 + 4 = 9.
          { month: "2026-06", pos: true, warehouse: "OGF Shop Warehouse - Cosmo", merchantId: null, qty: 5 },
          { month: "2026-06", pos: false, warehouse: null, merchantId: "m1", qty: 4 },
          { month: "2026-08", pos: false, warehouse: null, merchantId: "m2", qty: 7 },
          { month: "2026-04", pos: true, warehouse: "x", merchantId: null, qty: 50 }, // before created
        ],
      ],
    ]),
  })),
}));
vi.mock("@/lib/osf/erp-stock", () => ({ getAllOsfErpInstances: vi.fn(async () => [{ cfg: {} }]) }));
vi.mock("@/lib/item-trends/stock-balance-report", () => ({
  getLiveStockBalances: vi.fn(async () => [
    { sku: "OLD_1", warehouse: "Main Warehouse - Cosmo", qty: 4 },
    { sku: "OLD_1", warehouse: "Shop Warehouse - LWK", qty: 3 },
  ]),
}));
vi.mock("@/lib/item-trends/stock-trends", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/item-trends/stock-trends")>()),
  fetchStockLedgerEntries: vi.fn(async () => [
    { itemCode: "OLD_1", postingDate: "2026-05-10", postingAt: new Date("2026-05-10T10:00:00Z"), creationAt: new Date("2026-05-10T10:00:00Z"), voucherNo: "PR-1", warehouse: "Main Warehouse - Cosmo", inQty: 10, outQty: 0, balanceQty: 10, voucherType: "Purchase Receipt" },
    { itemCode: "NEW_1", postingDate: "2026-10-02", postingAt: new Date("2026-10-02T10:00:00Z"), creationAt: new Date("2026-10-02T10:00:00Z"), voucherNo: "PR-2", warehouse: "Main Warehouse - Cosmo", inQty: 6, outQty: 0, balanceQty: 6, voucherType: "Purchase Receipt" },
  ]),
}));

beforeEach(() => {
  log.clear();
  snapshots.length = 0;
  erp.priorities = new Map([["OLD_1", "Newly Added"], ["NEW_1", "Newly Added"], ["TOP_1", "Top"]]);
  sendStockHealthSummaryEmail.mockClear();
  sendErpSyncFailureAlertEmail.mockClear();
  // Saved with To + CC, Subject / Body left as the defaults (blank).
  saved.template = { name: "Newly Added Priority Review", subject: "", bodyHtml: "", recipients: "a@x.lk, b@x.lk", ccRecipients: "c@x.lk" };
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("scheduled send", () => {
  it("sends once with the Excel, then never again that month", async () => {
    const { sendScheduledNewlyAddedReviewMail } = await import("@/lib/newly-added-review/send");
    const first = await sendScheduledNewlyAddedReviewMail("co1", "2026-11");
    expect(first).toMatchObject({ status: "sent", needsCheck: 1, allNewlyAdded: 2, recipientCount: 3 });
    const [input] = sendStockHealthSummaryEmail.mock.calls[0] as unknown as [
      { toEmails: string[]; ccEmails: string[]; subject: string; html: string; attachments: Array<{ fileName: string }> },
    ];
    // To / CC from the Email Template.
    expect(input.toEmails).toEqual(["a@x.lk", "b@x.lk"]);
    expect(input.ccEmails).toEqual(["c@x.lk"]);
    expect(input.subject).toBe("Newly Added Priority Review - November 2026");
    expect(input.html).not.toContain("TEST MAIL");
    expect(input.attachments.map((a) => a.fileName)).toEqual(["newly-added-priority-review-2026-11.xlsx"]);
    expect(log.get("co1|2026-11|newly_added_review")).toMatchObject({ status: "sent" });

    expect((await sendScheduledNewlyAddedReviewMail("co1", "2026-11")).status).toBe("skipped_already_sent");
    expect(sendStockHealthSummaryEmail).toHaveBeenCalledTimes(1);
    // A new month sends again.
    expect((await sendScheduledNewlyAddedReviewMail("co1", "2026-12")).status).toBe("sent");
  });

  it("no To in the Email Template (or never saved): not sent, logged clearly", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sendScheduledNewlyAddedReviewMail } = await import("@/lib/newly-added-review/send");
    saved.template = { ...saved.template!, recipients: " " };
    const first = await sendScheduledNewlyAddedReviewMail("co1", "2026-11");
    expect(first.status).toBe("failed");
    expect(first.error).toMatch(/^No recipients/);
    saved.template = null;
    expect((await sendScheduledNewlyAddedReviewMail("co1", "2026-11")).status).toBe("failed");
    expect(sendStockHealthSummaryEmail).not.toHaveBeenCalled();
    expect(warn.mock.calls[0][0]).toContain("has no To");
    expect(warn.mock.calls[0][0]).toContain("Settings → Email Templates");
    // Logged as failed (with the reason), so Email Logs offers Resend.
    expect(log.get("co1|2026-11|newly_added_review")).toMatchObject({ status: "failed" });
  });

  it("uses the Subject / Body edited in Email Templates", async () => {
    saved.template = {
      ...saved.template!,
      subject: "Review for {{reportMonth}} ({{needsCheckCount}} items)",
      bodyHtml: "<p>Hello team,</p>{{openingHtml}}{{decisionTableHtml}}",
    };
    const { sendScheduledNewlyAddedReviewMail } = await import("@/lib/newly-added-review/send");
    await sendScheduledNewlyAddedReviewMail("co1", "2026-11");
    const [input] = sendStockHealthSummaryEmail.mock.calls[0] as unknown as [{ subject: string; html: string }];
    expect(input.subject).toBe("Review for November 2026 (1 items)");
    expect(input.html).toContain("<p>Hello team,</p>");
    expect(input.html).toContain("Items needing a decision");
    expect(input.html).not.toContain("Sheet 1");
  });

  it("a failed send can be retried the same month", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    sendStockHealthSummaryEmail.mockResolvedValueOnce({ success: false, message: "down" });
    const { sendScheduledNewlyAddedReviewMail } = await import("@/lib/newly-added-review/send");
    expect((await sendScheduledNewlyAddedReviewMail("co1", "2026-11")).status).toBe("failed");
    expect((await sendScheduledNewlyAddedReviewMail("co1", "2026-11")).status).toBe("sent");
  });
});

describe("test link", () => {
  it("sends [TEST] with the Excel and does not mark the month as sent", async () => {
    const { sendTestNewlyAddedReviewMail, sendScheduledNewlyAddedReviewMail } = await import("@/lib/newly-added-review/send");
    const result = await sendTestNewlyAddedReviewMail("co1", ["me@x.lk"], { mailMonth: "2026-11" });
    expect(result.status).toBe("sent");
    const [input] = sendStockHealthSummaryEmail.mock.calls[0] as unknown as [{ subject: string; attachments: unknown[] }];
    expect(input.subject).toBe("[TEST] Newly Added Priority Review - November 2026");
    expect(input.attachments).toHaveLength(1);
    expect(log.size).toBe(0);
    expect((await sendScheduledNewlyAddedReviewMail("co1", "2026-11")).status).toBe("sent");
  });

  it("preview returns the HTML and sends nothing", async () => {
    const { sendTestNewlyAddedReviewMail } = await import("@/lib/newly-added-review/send");
    const result = await sendTestNewlyAddedReviewMail("co1", [], { preview: true, mailMonth: "2026-11" });
    expect(result.status).toBe("preview");
    expect(result.html).toContain("<strong>1</strong> item has been Newly Added for 3 months or more");
    expect(result.html).toMatch(/May 2026<\/td><td[^>]*>1<\/td>/);
    expect(sendStockHealthSummaryEmail).not.toHaveBeenCalled();
    expect(log.size).toBe(0);
  });

  it("uses Item Trends' created date and live stock across all warehouses", async () => {
    const { loadNewlyAddedReview } = await import("@/lib/newly-added-review/send");
    const review = await loadNewlyAddedReview("co1", "2026-11");
    expect(review.all.map((r) => [r.sku, r.createdDate, r.durationMonths, r.currentStock])).toEqual([
      ["OLD_1", "2026-05-10", 6, 7],
      ["NEW_1", "2026-10-02", 1, 0],
    ]);
    // Sheet 1: best month May–October, all channels summed.
    expect(review.needsCheck.map((r) => [r.sku, r.maxSaleQty])).toEqual([["OLD_1", 9]]);
  });
});

describe("test link ?excel=1", () => {
  it("returns the same Excel as the mail, sends nothing, logs nothing", async () => {
    const ExcelJS = (await import("exceljs")).default;
    const { buildNewlyAddedReviewExcel } = await import("@/lib/newly-added-review/send");
    const { fileName, buffer } = await buildNewlyAddedReviewExcel("co1", "2026-11");
    expect(fileName).toBe("newly-added-priority-review-2026-11.xlsx");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(wb.worksheets.map((ws) => ws.name)).toEqual(["Needs Priority Check", "All Newly Added"]);
    expect(sendStockHealthSummaryEmail).not.toHaveBeenCalled();
    expect(log.size).toBe(0);
  });
});

describe("cron (every Tuesday): sends only on the month's send day", () => {
  it("other Tuesdays send nothing; the send day sends once", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { sendScheduledNewlyAddedReviewMailForAllCompanies } = await import("@/lib/newly-added-review/send");
    for (const day of ["2026-11-03", "2026-11-10", "2026-11-17"]) {
      const [r] = await sendScheduledNewlyAddedReviewMailForAllCompanies(day);
      expect(r.status, day).toBe("skipped_wrong_day");
    }
    expect(sendStockHealthSummaryEmail).not.toHaveBeenCalled();

    const [sent] = await sendScheduledNewlyAddedReviewMailForAllCompanies("2026-11-24");
    expect(sent).toMatchObject({ status: "sent", mailMonth: "2026-11" });

    // December: the first Tuesday (1st) sends; the 8th does not.
    expect((await sendScheduledNewlyAddedReviewMailForAllCompanies("2026-12-08"))[0].status).toBe("skipped_wrong_day");
    expect((await sendScheduledNewlyAddedReviewMailForAllCompanies("2026-12-01"))[0].status).toBe("sent");
    expect(sendStockHealthSummaryEmail).toHaveBeenCalledTimes(2);
  });
});

describe("mid-month follow-up", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    saved.followUp = { name: "Follow-up", subject: "", bodyHtml: "", recipients: "only-tests@x.lk", ccRecipients: "" };
  });

  it("sends on its own day, to the first mail's recipients, once — besides the month's review", async () => {
    const { sendScheduledNewlyAddedReviewMailForAllCompanies: run } = await import("@/lib/newly-added-review/send");
    expect((await run("2026-12-01"))[0].status).toBe("sent");
    expect((await run("2026-12-15"))[0].status).toBe("skipped_wrong_day"); // the review's cron: untouched
    expect((await run("2026-12-15", "follow_up"))[0]).toMatchObject({ status: "sent", kind: "follow_up" });
    expect((await run("2026-12-15", "follow_up"))[0].status).toBe("skipped_already_sent");
    expect((await run("2026-12-16", "follow_up"))[0].status).toBe("skipped_wrong_day");
    expect(sendStockHealthSummaryEmail).toHaveBeenCalledTimes(2);

    const [input] = sendStockHealthSummaryEmail.mock.calls[1] as unknown as [
      { toEmails: string[]; ccEmails: string[]; subject: string; html: string; plain: string; attachments: Array<{ fileName: string }> },
    ];
    // The review template's To / CC, not the follow-up template's own.
    expect(input.toEmails).toEqual(["a@x.lk", "b@x.lk"]);
    expect(input.ccEmails).toEqual(["c@x.lk"]);
    expect(input.subject).toBe("Re: Newly Added Priority Review - December 2026");
    expect(input.html).toContain("<strong>1</strong> item is still Newly Added after 3 months or more");
    expect(input.plain).toContain("has no priority decision yet");
    expect(input.attachments.map((a) => a.fileName)).toEqual(["newly-added-priority-review-2026-12-follow-up.xlsx"]);
    expect([...log.keys()]).toEqual(["co1|2026-12|newly_added_review", "co1|2026-12|newly_added_follow_up"]);
  });

  it("no To on the review template: logged as failed, pointing to that template", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    saved.template = { ...saved.template!, recipients: "" };
    const { sendScheduledNewlyAddedReviewMail } = await import("@/lib/newly-added-review/send");
    const r = await sendScheduledNewlyAddedReviewMail("co1", "2026-12", "follow_up");
    expect(r.error).toMatch(/^No recipients.*→ Newly Added Priority Review\.$/);
    expect(log.get("co1|2026-12|newly_added_follow_up")).toMatchObject({ status: "failed" });
  });

  it("says so when nothing is waiting for a decision", async () => {
    const { buildNewlyAddedReviewMail } = await import("@/lib/newly-added-review/mail-html");
    const mail = buildNewlyAddedReviewMail(
      { mailMonth: "2026-12", needsCheck: [], all: [], byCreatedMonth: [] },
      { kind: "follow_up" },
    );
    expect(mail.plain).toContain("no items are waiting for a priority decision");
  });

  type Sent = { html: string; plain: string; attachments: Array<{ fileName: string; contentBase64: string }> };
  const lastMail = () => (sendStockHealthSummaryEmail.mock.calls.at(-1) as unknown as [Sent])[0];
  async function sheetsOf(mail: Sent) {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(mail.attachments[0].contentBase64, "base64") as unknown as ArrayBuffer);
    return wb;
  }

  it("lists what changed since the first mail, from the live ERP priorities", async () => {
    const { sendScheduledNewlyAddedReviewMailForAllCompanies: run } = await import("@/lib/newly-added-review/send");
    await run("2026-12-01");
    const first = lastMail();
    expect(first.html + first.plain).not.toMatch(/changed|No changes/);
    expect((await sheetsOf(first)).worksheets).toHaveLength(2);

    // Cosmo's saved copy still says Newly Added.
    erp.priorities.set("OLD_1", "Top");
    erp.priorities.set("NEW_1", null);
    expect((await run("2026-12-15", "follow_up"))[0].status).toBe("sent");
    const mail = lastMail();
    // NEW_1 was created in October: the December mail only listed it for information (Sheet 2),
    // so its change is not follow-up material. OLD_1 (May) was in the decision list.
    expect(mail.html).toContain("<strong>1 item has changed</strong> since the first mail (1 December 2026):");
    expect(mail.plain).toContain("- OLD_1 Old item: Top");
    expect(mail.plain).not.toContain("NEW_1");
    expect(mail.plain).not.toContain("No changes were made");
    const ws = (await sheetsOf(mail)).getWorksheet("Changes Since First Mail")!;
    const rows = ws.getSheetValues().filter(Array.isArray).map((r) => (r as unknown[]).slice(1));
    expect(rows).toContainEqual(["OLD_1", "Old item", "Newly Added", "Top"]);
    expect(rows.some((r) => r[0] === "NEW_1")).toBe(false);
  });

  it("says no changes were made when nothing moved", async () => {
    const { sendScheduledNewlyAddedReviewMailForAllCompanies: run } = await import("@/lib/newly-added-review/send");
    await run("2026-12-01");
    await run("2026-12-15", "follow_up");
    expect(lastMail().html).toContain("<strong>No changes were made</strong> since the first mail (1 December 2026).");
    expect(lastMail().plain).toContain("No changes were made since the first mail (1 December 2026).");
  });

  it("first mail sent before its items were saved: compares with that day's Stock Health snapshot", async () => {
    const { sendScheduledNewlyAddedReviewMailForAllCompanies: run } = await import("@/lib/newly-added-review/send");
    await run("2026-12-01");
    snapshots.length = 0;
    for (const commonSku of ["OLD", "NEW", "SHOPONLY"]) {
      snapshots.push({ companyId: "co1", snapshotDate: "2026-12-01", commonSku, status: "Newly Added", itemName: commonSku });
    }
    erp.priorities.set("OLD_1", "Discontinue");
    erp.priorities.set("SHOPONLY_1", "Top"); // not on the website: never in this mail
    await run("2026-12-15", "follow_up");
    expect(lastMail().plain).toContain("1 item has changed since the first mail (1 December 2026):\nDiscontinue | 1\n- OLD OLD: Discontinue");
  });

  it("never claims no changes when there is nothing to compare with", async () => {
    const { sendScheduledNewlyAddedReviewMailForAllCompanies: run } = await import("@/lib/newly-added-review/send");
    await run("2026-12-15", "follow_up"); // no first mail this month
    expect(lastMail().plain).toContain("Changes since the first mail are not available");
    expect(lastMail().plain).not.toContain("No changes were made");
  });

  it("the first mail still counts as sent when saving its items fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { prisma } = await import("@/lib/prisma");
    vi.mocked(prisma.$transaction).mockRejectedValueOnce(new Error("db down"));
    const { sendScheduledNewlyAddedReviewMailForAllCompanies: run } = await import("@/lib/newly-added-review/send");
    expect((await run("2026-12-01"))[0].status).toBe("sent");
    expect(log.get("co1|2026-12|newly_added_review")).toMatchObject({ status: "sent" });
  });

  it("is a built-in template, and Send test mail fills it with the follow-up", async () => {
    const { builtinTemplateByKey } = await import("@/lib/email-templates/catalog");
    expect(builtinTemplateByKey("newly_added_priority_follow_up")).toMatchObject({ recipients: "", builtin: true, automated: true });
    const { loadNewlyAddedReviewTestPlaceholders } = await import("@/lib/newly-added-review/send");
    const test = await loadNewlyAddedReviewTestPlaceholders("co1", "newly_added_priority_follow_up");
    expect(test!.placeholders.openingHtml).toContain("Follow-up to this month");
    expect(test!.placeholders.changesHtml).toContain("not available");
    expect(test!.attachments[0].fileName).toMatch(/-follow-up\.xlsx$/);
  });
});

describe("Settings → Email Templates → Send test mail", () => {
  it("sends this month's real review with the Excel attached", async () => {
    const { POST } = await import("@/app/api/admin/company/email-templates/test-send/route");
    const { NEWLY_ADDED_PRIORITY_REVIEW_TEMPLATE } = await import("@/lib/newly-added-review/mail-templates");
    const res = await POST(
      new Request("http://localhost/api/admin/company/email-templates/test-send", {
        method: "POST",
        body: JSON.stringify({
          key: NEWLY_ADDED_PRIORITY_REVIEW_TEMPLATE.key,
          name: NEWLY_ADDED_PRIORITY_REVIEW_TEMPLATE.name,
          subject: NEWLY_ADDED_PRIORITY_REVIEW_TEMPLATE.subject,
          bodyHtml: NEWLY_ADDED_PRIORITY_REVIEW_TEMPLATE.bodyHtml,
          recipients: "me@x.lk",
        }),
      }) as never,
    );
    expect(res.status).toBe(200);
    expect(sendErpSyncFailureAlertEmail).toHaveBeenCalledTimes(1);
    const [input] = sendErpSyncFailureAlertEmail.mock.calls[0] as unknown as [
      { subject: string; html: string; attachments?: Array<{ fileName: string; contentBase64: string }> },
    ];
    expect(input.subject).toMatch(/^\[TEST\] Newly Added Priority Review - /);
    expect(input.html).toContain("Sheet 1");
    expect(input.html).not.toContain("{{");
    expect(input.attachments?.map((a) => a.fileName)).toEqual([
      expect.stringMatching(/^newly-added-priority-review-\d{4}-\d{2}\.xlsx$/),
    ]);
    expect(input.attachments![0].contentBase64.length).toBeGreaterThan(0);
    expect(log.size).toBe(0);
  });

  it("the template is listed as a built-in (no recipients by default)", async () => {
    const { builtinTemplateByKey } = await import("@/lib/email-templates/catalog");
    expect(builtinTemplateByKey("newly_added_priority_review")).toMatchObject({
      name: "Newly Added Priority Review",
      recipients: "",
      ccRecipients: "",
      builtin: true,
      automated: true,
    });
  });
});
