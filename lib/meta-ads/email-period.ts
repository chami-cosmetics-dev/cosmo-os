/** Calendar dates in Sri Lanka, independent of the server's time zone. */
export function metaAdsEmailPeriod(now: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const part = (name: string) => parts.find(p => p.type === name)!.value;
  const sendDate = `${part("year")}-${part("month")}-${part("day")}`;
  const cutoff = new Date(`${sendDate}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - 3);
  const to = cutoff.toISOString().slice(0, 10);
  const from = `${to.slice(0, 7)}-01`;
  const summary = new Date(`${from}T00:00:00Z`);
  summary.setUTCMonth(summary.getUTCMonth() - 5);
  return { sendDate, from, to, summaryFrom: summary.toISOString().slice(0, 7) };
}

export function isMetaAdsEmailDue(now: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Colombo", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const part = (name: string) => parts.find(p => p.type === name)!.value;
  return part("weekday") === "Tue" && Number(part("hour")) * 60 + Number(part("minute")) >= 630;
}
