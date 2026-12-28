export function formatInputDate(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function addMonths(date: Date, months: number) {
  const next = new Date(date);
  next.setMonth(next.getMonth() + months, 1);
  return next;
}

export function formatBucketLabel(key: string, bucketMode: string) {
  if (bucketMode === "day") {
    const date = new Date(`${key}T00:00:00`);
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }
  const date = new Date(`${key}-01T00:00:00`);
  return date.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

export function getInclusiveDayCount(startDate: string, endDate: string) {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  return Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000) + 1);
}

export function buildChartBuckets(startDate: string, endDate: string) {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  const dayCount = getInclusiveDayCount(startDate, endDate);
  const bucketMode = dayCount <= 31 ? "day" : "month";
  const buckets = [];

  if (bucketMode === "day") {
    for (let cursor = start; cursor <= end; cursor = addDays(cursor, 1)) {
      const key = formatInputDate(cursor);
      buckets.push({ key, label: formatBucketLabel(key, bucketMode), value: 0 });
    }
  } else {
    for (
      let cursor = new Date(start.getFullYear(), start.getMonth(), 1);
      cursor <= end;
      cursor = addMonths(cursor, 1)
    ) {
      const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
      buckets.push({ key, label: formatBucketLabel(key, bucketMode), value: 0 });
    }
  }

  return { bucketMode, buckets };
}

