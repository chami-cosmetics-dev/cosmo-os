import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  company: { findUnique: vi.fn() },
  emailTemplate: { findUnique: vi.fn() },
  citypakOverdueUpdate: { updateMany: vi.fn(), findMany: vi.fn() },
}));
const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/maileroo", () => ({ sendStockHealthSummaryEmail: send }));

import {
  buildDetailsTableHtml,
  buildFollowUpSections,
  sendPendingCitypakOverdueMails,
  type CitypakMailRow,
} from "./mail";

const row = (type: string, over: Partial<CitypakMailRow> = {}): CitypakMailRow => ({
  type,
  invoiceLabel: `INV-${type}`,
  waybillNo: "CP1",
  customerName: "Nimal",
  newPhone: null,
  newAddress: null,
  remarks: null,
  merchantEmail: "merchant@example.com",
  ...over,
});

describe("CityPak overdue mails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("splits deliver and return, drops empty sections, never names the merchant", () => {
    const both = buildFollowUpSections([row("delayed", { remarks: "internal note" }), row("refused")]);
    expect(JSON.stringify(both)).not.toContain("internal note");
    expect(both.deliverSectionHtml).toContain("INV-delayed");
    expect(both.deliverSectionHtml).not.toContain("INV-refused");
    expect(both.returnSectionHtml).toContain("INV-refused");
    expect(JSON.stringify(both)).not.toContain("merchant@example.com");
    expect(buildFollowUpSections([row("not_answering")]).returnSectionHtml).toBe("");
  });

  it("escapes typed values and marks unchanged fields", () => {
    const html = buildDetailsTableHtml([row("details_change", { newAddress: "<b>12</b> Main St" })]);
    expect(html).toContain("&lt;b&gt;12&lt;/b&gt; Main St");
    expect(html).toContain("No change");
  });

  it("sends nothing when nothing is pending", async () => {
    db.citypakOverdueUpdate.updateMany.mockResolvedValue({ count: 0 });
    await sendPendingCitypakOverdueMails("co1");
    expect(send).not.toHaveBeenCalled();
  });

  it("puts rows back to pending when the mail fails", async () => {
    db.citypakOverdueUpdate.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValue({ count: 0 });
    db.citypakOverdueUpdate.findMany.mockResolvedValue([row("delayed")]);
    send.mockResolvedValue({ success: false });
    const results = await sendPendingCitypakOverdueMails("co1");
    expect(results[0].status).toBe("failed");
    expect(db.citypakOverdueUpdate.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { sentAt: null } }),
    );
  });
});
