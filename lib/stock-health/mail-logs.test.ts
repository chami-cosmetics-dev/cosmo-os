import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/maileroo", () => ({ sendStockHealthSummaryEmail: vi.fn() }));

import { toStockHealthMailLogDto } from "@/lib/stock-health/mail-logs";

type Row = Parameters<typeof toStockHealthMailLogDto>[0];

const now = new Date("2026-11-17T06:00:00Z");
const row = (over: Partial<Row> = {}): Row => ({
  id: "m1",
  part: "rop",
  mailDate: "2026-11-16",
  status: "sent",
  recipients: "To: a@example.com",
  error: null,
  createdAt: new Date("2026-11-16T03:30:00Z"),
  updatedAt: new Date("2026-11-16T03:31:00Z"),
  attempts: [],
  ...over,
});

describe("toStockHealthMailLogDto", () => {
  it("a sent mail is read-only", () => {
    const dto = toStockHealthMailLogDto(row(), now);
    expect(dto).toMatchObject({ status: "sent", canResend: false, error: null });
    // Logged before attempts existed: one attempt built from the row.
    expect(dto.attempts).toHaveLength(1);
  });

  it("a failed mail shows its reason and offers Resend", () => {
    const dto = toStockHealthMailLogDto(row({ status: "failed", error: "No recipients" }), now);
    expect(dto).toMatchObject({ status: "failed", canResend: true, error: "No recipients" });
  });

  it("a send in progress offers no Resend; one stuck for over 30 minutes does", () => {
    const fresh = toStockHealthMailLogDto(row({ status: "sending", updatedAt: new Date(now.getTime() - 60_000) }), now);
    expect(fresh).toMatchObject({ status: "sending", canResend: false });
    const stuck = toStockHealthMailLogDto(
      row({ status: "sending", updatedAt: new Date(now.getTime() - 31 * 60_000) }),
      now,
    );
    expect(stuck).toMatchObject({ status: "failed", canResend: true });
    expect(stuck.error).toMatch(/did not finish/);
  });

  it("counts resends; a later successful resend makes the row sent (read-only)", () => {
    const attempt = (id: string, status: string, source: string, minute: number) => ({
      id,
      status,
      source,
      recipients: "",
      error: status === "failed" ? "boom" : null,
      triggeredBy: null,
      createdAt: new Date(Date.UTC(2026, 10, 16, 4, minute)),
    });
    const dto = toStockHealthMailLogDto(
      row({
        attempts: [
          attempt("a1", "failed", "cron", 0),
          attempt("a2", "failed", "resend", 5),
          attempt("a3", "sent", "resend", 9),
        ],
      }),
      now,
    );
    expect(dto).toMatchObject({ status: "sent", canResend: false, resendCount: 2 });
    expect(dto.attempts.map((a) => a.status)).toEqual(["failed", "failed", "sent"]);
  });
});
