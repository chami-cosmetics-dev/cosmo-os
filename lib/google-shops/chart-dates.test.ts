import { afterEach, expect, it, vi } from "vitest";
import { buildChartBuckets, formatInputDate } from "./chart-dates";

afterEach(() => vi.unstubAllEnvs());

it("keeps Colombo daily keys aligned with GBP dates, including month rollover", () => {
  vi.stubEnv("TZ", "Asia/Colombo");
  expect(new Date(2026, 0, 31).toISOString().slice(0, 10)).toBe("2026-01-30");
  expect(formatInputDate(new Date(2026, 0, 31))).toBe("2026-01-31");
  expect(buildChartBuckets("2026-01-31", "2026-02-02").buckets.map((b) => b.key)).toEqual([
    "2026-01-31", "2026-02-01", "2026-02-02",
  ]);
});

it("keeps inclusive daily buckets through DST and monthly buckets through year rollover", () => {
  vi.stubEnv("TZ", "America/New_York");
  expect(buildChartBuckets("2026-03-07", "2026-03-09").buckets.map((b) => b.key)).toEqual([
    "2026-03-07", "2026-03-08", "2026-03-09",
  ]);
  expect(buildChartBuckets("2025-12-20", "2026-02-03").buckets.map((b) => b.key)).toEqual([
    "2025-12", "2026-01", "2026-02",
  ]);
});
