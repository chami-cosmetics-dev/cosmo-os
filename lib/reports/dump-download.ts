export const DUMP_TOTAL_HEADER = "X-Dump-Total";
export const DUMP_HAS_MORE_HEADER = "X-Dump-Has-More";
export const DUMP_NEXT_CURSOR_HEADER = "X-Dump-Next-Cursor";
export const DUMP_PAGE_CONTACTS_HEADER = "X-Dump-Page-Contacts";

export function dumpExposeHeaders(extra: string[] = []) {
  return [DUMP_TOTAL_HEADER, DUMP_HAS_MORE_HEADER, DUMP_NEXT_CURSOR_HEADER, DUMP_PAGE_CONTACTS_HEADER, ...extra]
    .filter((name, index, all) => all.indexOf(name) === index)
    .join(", ");
}

export function parseDumpFlagHeader(value: string | null) {
  return value === "1" || value?.toLowerCase() === "true";
}

export function parseDumpCountHeader(value: string | null) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

export function parseDumpTotalHeader(value: string | null) {
  const total = Number(value);
  return Number.isFinite(total) && total > 0 ? total : 0;
}

export function parseContentDispositionFilename(value: string | null) {
  if (!value) return null;
  const utf = /filename\*=UTF-8''([^;]+)/i.exec(value);
  if (utf?.[1]) {
    try {
      return decodeURIComponent(utf[1]);
    } catch {
      return utf[1];
    }
  }
  const quoted = /filename="([^"]+)"/i.exec(value);
  if (quoted?.[1]) return quoted[1];
  const plain = /filename=([^;]+)/i.exec(value);
  return plain?.[1]?.trim().replace(/^["']|["']$/g, "") ?? null;
}

export function createCsvRowCounter() {
  let inQuotes = false;
  let rows = 0;
  return {
    consume(text: string) {
      for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === '"') {
          inQuotes = !inQuotes;
        } else if (!inQuotes && ch === "\n") {
          rows += 1;
        }
      }
    },
    /** Newline-terminated records, including a header row when present. */
    records() {
      return rows;
    },
    dataRows() {
      return Math.max(0, rows - 1);
    },
  };
}

/** Data rows in one CSV page. Continuation pages omit the header. */
export function countCsvDataRows(text: string, hasHeader: boolean) {
  const counter = createCsvRowCounter();
  counter.consume(text);
  return hasHeader ? counter.dataRows() : counter.records();
}

export function dumpPageIncludesHeader(href: string) {
  const url = new URL(href, "https://dump.local");
  return url.searchParams.get("header") !== "0";
}

/** Next dump page. Keeps the original report query and drops the header row. */
export function nextDumpPageHref(href: string, cursor: string) {
  const url = new URL(href, "https://dump.local");
  url.searchParams.set("after", cursor);
  url.searchParams.set("header", "0");
  return `${url.pathname}${url.search}`;
}

export function dumpProgressPercent(dataRows: number, total: number) {
  if (total <= 0) return 0;
  return Math.min(99, Math.round((dataRows / total) * 100));
}

/** How many invoice-dump windows the browser fetches at once. */
export const DUMP_PAGE_CONCURRENCY = 3

export type DumpKey = { id: string; createdAt: string }
export type DumpKeyWindow = { newest: DumpKey; oldest: DumpKey }

/**
 * Live invoice and item dumps. Historical and saved dumps keep the sequential cursor.
 * Returns null when this href should stay on the one-page-at-a-time path.
 */
export function dumpInvoicePlanHref(href: string) {
  const url = new URL(href, "https://dump.local")
  if (!url.pathname.endsWith("/api/admin/reports/orders")) return null
  const report = url.searchParams.get("report") ?? "invoice"
  if ((report !== "invoice" && report !== "invoice-item") || url.searchParams.get("source") === "saved") return null
  if ((url.searchParams.get("range") ?? "last-90") === "historical-year") return null
  url.searchParams.set("plan", "cursors")
  url.searchParams.delete("after")
  url.searchParams.delete("header")
  url.searchParams.delete("finalize")
  url.searchParams.delete("newestId")
  url.searchParams.delete("newestAt")
  url.searchParams.delete("oldestId")
  url.searchParams.delete("oldestAt")
  return `${url.pathname}${url.search}`
}

/** Split a createdAt-desc id list into inclusive keyset windows of `pageSize`. */
export function dumpInvoiceKeyPages(rows: DumpKey[], pageSize: number) {
  if (pageSize < 1) return []
  const pages: DumpKeyWindow[] = []
  for (let i = 0; i < rows.length; i += pageSize) {
    const slice = rows.slice(i, i + pageSize)
    const newest = slice[0]
    const oldest = slice[slice.length - 1]
    if (!newest || !oldest) continue
    pages.push({
      newest: { id: newest.id, createdAt: newest.createdAt },
      oldest: { id: oldest.id, createdAt: oldest.createdAt },
    })
  }
  return pages
}

/** Desc: newer createdAt first, then higher id. Negative when `a` is newer than `b`. */
export function compareDumpKeys(a: DumpKey, b: DumpKey) {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1
  if (a.id === b.id) return 0
  return a.id < b.id ? 1 : -1
}

export function isInDumpKeyWindow(row: DumpKey, window: DumpKeyWindow) {
  return compareDumpKeys(row, window.newest) >= 0 && compareDumpKeys(row, window.oldest) <= 0
}

export function readDumpKeyWindow(params: URLSearchParams): { window: DumpKeyWindow | null } | { error: string } {
  const newestId = params.get("newestId")?.trim() ?? ""
  const oldestId = params.get("oldestId")?.trim() ?? ""
  const newestAt = params.get("newestAt")?.trim() ?? ""
  const oldestAt = params.get("oldestAt")?.trim() ?? ""
  if (!newestId && !oldestId && !newestAt && !oldestAt) return { window: null }
  if (!newestId || !oldestId || !newestAt || !oldestAt) {
    return { error: "Dump page window is incomplete." }
  }
  if (Number.isNaN(new Date(newestAt).getTime()) || Number.isNaN(new Date(oldestAt).getTime())) {
    return { error: "Dump page window dates are invalid." }
  }
  return {
    window: {
      newest: { id: newestId, createdAt: newestAt },
      oldest: { id: oldestId, createdAt: oldestAt },
    },
  }
}

/** Prisma filter matching `isInDumpKeyWindow`. Both ends inclusive. */
export function dumpKeyWindowFilter(window: DumpKeyWindow) {
  const newestAt = new Date(window.newest.createdAt)
  const oldestAt = new Date(window.oldest.createdAt)
  return {
    AND: [
      {
        OR: [
          { createdAt: { lt: newestAt } },
          { AND: [{ createdAt: newestAt }, { id: { lte: window.newest.id } }] },
        ],
      },
      {
        OR: [
          { createdAt: { gt: oldestAt } },
          { AND: [{ createdAt: oldestAt }, { id: { gte: window.oldest.id } }] },
        ],
      },
    ],
  }
}

export function dumpWindowPageHref(href: string, page: DumpKeyWindow, includeHeader: boolean) {
  const url = new URL(href, "https://dump.local")
  url.searchParams.delete("plan")
  url.searchParams.delete("after")
  url.searchParams.delete("finalize")
  url.searchParams.set("newestId", page.newest.id)
  url.searchParams.set("newestAt", page.newest.createdAt)
  url.searchParams.set("oldestId", page.oldest.id)
  url.searchParams.set("oldestAt", page.oldest.createdAt)
  url.searchParams.set("header", includeHeader ? "1" : "0")
  return `${url.pathname}${url.search}`
}

/** The saved copy of a report, or null when the live download should run instead. */
export async function fetchSavedDump(href: string) {
  try {
    const res = await fetch(href, { credentials: "same-origin" })
    return res.ok ? res : null
  } catch {
    return null
  }
}

export function dumpFinalizeHref(href: string) {
  const url = new URL(href, "https://dump.local")
  url.searchParams.set("finalize", "1")
  return `${url.pathname}${url.search}`
}

/** First year with live Cosmo orders: those pages are slow, so these years download month by month. */
const DUMP_MONTHLY_FROM_YEAR = 2026

/** A date range as request chains that can download side by side: one per year, or per month for live years. */
export function dumpYearRange(href: string, today = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)) {
  const url = new URL(href, "https://dump.local")
  if (url.searchParams.get("range") !== "custom") return null
  const from = url.searchParams.get("from") ?? ""
  const to = url.searchParams.get("to") ?? ""
  const first = Number(from.slice(0, 4))
  const last = Number(to.slice(0, 4))
  if (!(first > 0) || !(last >= first)) return null
  const parts: Array<[string, string]> = []
  for (let year = first; year <= last; year += 1) {
    if (year < DUMP_MONTHLY_FROM_YEAR) {
      parts.push([`${year}-01-01`, `${year}-12-31`])
      continue
    }
    for (let month = 1; month <= 12; month += 1) {
      const prefix = `${year}-${String(month).padStart(2, "0")}`
      // Months that have not started hold nothing.
      if (`${prefix}-01` > today) break
      parts.push([`${prefix}-01`, `${prefix}-${new Date(Date.UTC(year, month, 0)).getUTCDate()}`])
    }
  }
  const hrefs = parts
    .filter(([start, end]) => end >= from && start <= to)
    .map(([start, end], index) => {
      url.searchParams.set("from", start < from ? from : start)
      url.searchParams.set("to", end > to ? to : end)
      // Only the first chain writes the CSV header row.
      if (index > 0) url.searchParams.set("header", "0")
      return `${url.pathname}${url.search}`
    })
  if (hrefs.length < 2) return null
  const report = url.searchParams.get("report") === "invoice-item" ? "invoice-item" : "invoice"
  return { hrefs, fileName: `order-${report}-${from}-to-${to}.csv` }
}
