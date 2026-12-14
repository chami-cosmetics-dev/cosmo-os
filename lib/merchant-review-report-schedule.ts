import { formatAppIsoDate } from "@/lib/format-datetime";

export function merchantReviewReportSchedule(now: Date) {
  const today = formatAppIsoDate(now);
  const day = new Date(`${today}T00:00:00Z`);
  const monthly = day.getUTCDate() === 1;
  if (!monthly && day.getUTCDay() !== 2) return null;
  const to = new Date(day.getTime() - 86400000).toISOString().slice(0, 10);
  return {
    kind: monthly ? "monthly" : "weekly",
    scheduledDate: today,
    // Midnight is the cutoff. Monthly runs include the entire month that just closed.
    range: { from: `${to.slice(0, 7)}-01`, to },
    sendAt: new Date(`${today}T09:00:00+05:30`),
  };
}
