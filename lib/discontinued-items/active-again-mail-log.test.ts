import { beforeEach, describe, expect, it, vi } from "vitest";

/** Drafted items active again mail: logged per batch on Email Logs → Stock Mails. */

const { db, sendStockHealthSummaryEmail, template } = vi.hoisted(() => ({
  sendStockHealthSummaryEmail: vi.fn(async () => ({ success: true }) as { success: boolean; message?: string }),
  template: { value: { name: "Drafted items that became active again", subject: "S", bodyHtml: "<p>x</p>", recipients: "a@x.lk", ccRecipients: "" } },
  db: {
    rows: [] as Array<{ id: string; companyId: string; part: string; mailDate: string; status: string; recipients: string; error: string | null; createdAt: Date; updatedAt: Date }>,
    attempts: [] as Array<{ mailId: string; status: string; source: string; error: string | null; createdAt: Date }>,
    pending: [
      { id: "i1", madeActiveAgain: true, activeAgainNotifiedAt: null },
      { id: "i2", madeActiveAgain: true, activeAgainNotifiedAt: null },
    ],
  },
}));

vi.mock("@/lib/maileroo", () => ({ sendStockHealthSummaryEmail }));
vi.mock("@/lib/discontinued-items/notifications", () => ({
  notifyActiveAgainMailFailed: vi.fn(async () => {}),
  clearActiveAgainMailFailed: vi.fn(async () => {}),
}));
vi.mock("@/lib/discontinued-items/purchasing-approval.server", () => ({ clearTestDataIfLive: vi.fn(async () => {}) }));
vi.mock("@/lib/discontinued-items/verification.server", () => ({
  shopifyStoreHandle: vi.fn(async () => "store"),
  syncedProductsBySku: vi.fn(async () => new Map()),
}));
vi.mock("@/lib/stock-health/weekly-summary", () => ({
  getLiveStockHealthData: vi.fn(async () => ({ items: [] })),
}));
vi.mock("@/lib/prisma", () => {
  let seq = 0;
  const match = (row: (typeof db.rows)[number], where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === "OR") return (v as Array<Record<string, unknown>>).some((w) => match(row, w));
      if (k === "updatedAt") return row.updatedAt < (v as { lt: Date }).lt;
      return (row as Record<string, unknown>)[k] === v;
    });
  return {
    prisma: {
      company: {
        findFirst: vi.fn(async () => ({ id: "co1" })),
        findMany: vi.fn(async () => [{ id: "co1" }]),
        findUnique: vi.fn(async () => ({ name: "Test Co" })),
      },
      companyLocation: { findFirst: vi.fn(async () => null) },
      emailTemplate: { findUnique: vi.fn(async () => template.value) },
      discontinuedItemSetting: { findUnique: vi.fn(async () => null), upsert: vi.fn(async () => ({})) },
      $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
      discontinuedItem: {
        findMany: vi.fn(async ({ where }: { where?: { id?: unknown } } = {}) => (where?.id ? [] : db.pending)),
        updateMany: vi.fn(async () => {
          db.pending = [];
          return { count: 2 };
        }),
      },
      stockHealthSummaryMail: {
        findFirst: vi.fn(async ({ where }) =>
          [...db.rows].reverse().find((r) => match(r, where)) ?? null,
        ),
        create: vi.fn(async ({ data }) => {
          const row = { id: `m${++seq}`, error: null, createdAt: new Date(), updatedAt: new Date(), ...data };
          db.rows.push(row);
          return { id: row.id };
        }),
        updateMany: vi.fn(async ({ where, data }) => {
          const rows = db.rows.filter((r) => match(r, where));
          rows.forEach((r) => Object.assign(r, data, { updatedAt: new Date() }));
          return { count: rows.length };
        }),
        update: vi.fn(async ({ where, data }) => {
          const row = db.rows.find((r) => r.id === where.id)!;
          Object.assign(row, data, { updatedAt: new Date() });
          return row;
        }),
      },
      stockHealthSummaryMailAttempt: {
        create: vi.fn(async ({ data }) => {
          db.attempts.push({ ...data, createdAt: new Date(Date.now() + db.attempts.length) });
          return {};
        }),
        findFirst: vi.fn(async ({ where }) => db.attempts.filter((a) => a.mailId === where.mailId).at(-1) ?? null),
      },
    },
  };
});

beforeEach(() => {
  db.rows = [];
  db.attempts = [];
  db.pending = [
    { id: "i1", madeActiveAgain: true, activeAgainNotifiedAt: null },
    { id: "i2", madeActiveAgain: true, activeAgainNotifiedAt: null },
  ];
  sendStockHealthSummaryEmail.mockClear();
  template.value = { ...template.value, recipients: "a@x.lk" };
});

describe("Drafted items active again mail log", () => {
  it("no To: one failed row; the 30-minute retries do not repeat the same failure", async () => {
    template.value = { ...template.value, recipients: "" };
    const { sendPendingActiveAgainMail } = await import("@/lib/discontinued-items/active-again.server");
    const first = await sendPendingActiveAgainMail();
    expect(first).toMatchObject({ status: "no_recipients" });
    await sendPendingActiveAgainMail();
    await sendPendingActiveAgainMail();
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]).toMatchObject({ part: "active_again", status: "failed" });
    expect(db.rows[0].error).toMatch(/^No recipients/);
    expect(db.attempts.map((a) => a.status)).toEqual(["failed"]);
    expect(sendStockHealthSummaryEmail).not.toHaveBeenCalled();
  });

  it("the batch that failed is marked sent on the same row once a later run succeeds", async () => {
    sendStockHealthSummaryEmail.mockResolvedValueOnce({ success: false, message: "down" });
    const { sendPendingActiveAgainMail } = await import("@/lib/discontinued-items/active-again.server");
    expect((await sendPendingActiveAgainMail()).status).toBe("failed");
    expect((await sendPendingActiveAgainMail()).status).toBe("sent");
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0].status).toBe("sent");
    expect(db.attempts.map((a) => [a.status, a.source])).toEqual([
      ["failed", "cron"],
      ["sent", "cron"],
    ]);
    expect(db.attempts[1].error).toBe("2 items mailed.");
  });

  it("Resend sends the failed batch on its row", async () => {
    sendStockHealthSummaryEmail.mockResolvedValueOnce({ success: false, message: "down" });
    const { sendPendingActiveAgainMail, resendActiveAgainMail } = await import("@/lib/discontinued-items/active-again.server");
    await sendPendingActiveAgainMail();
    const result = await resendActiveAgainMail({ companyId: "co1", mailId: db.rows[0].id, triggeredBy: "Tester" });
    expect(result).toEqual({ ok: true });
    expect(db.rows[0].status).toBe("sent");
    expect(db.attempts.at(-1)).toMatchObject({ status: "sent", source: "resend" });
  });
});
