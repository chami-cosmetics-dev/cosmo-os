import type {
  CallFollowUpCountRow,
  CallFollowUpOverview,
  CallFollowUpOverviewRow,
  CallFollowUpSummary,
} from "@/lib/call-follow-up-mail/calc";
import { CALL_FOLLOW_UP_STATUS_ORDER } from "@/lib/call-follow-up-mail/constants";
import { escapeEmailHtml } from "@/lib/email-templates/render";

const CELL = "padding:6px 12px;border:1px solid #ddd;";
const HEAD = `${CELL}background:#17365d;color:#fff;text-align:left;`;

/**
 * Summary table, then Grand Total. Merchant mail: Call Status | Count (fixed order).
 * Fixed-email mail: Category | Count (ERROR NUMBER, Not Allocated, unlisted merchants).
 */
export function buildCallFollowUpSummaryTableHtml(summary: CallFollowUpSummary): string {
  const body = summary.counts
    .map(
      (row) => `
    <tr>
      <td style="${CELL}">${escapeEmailHtml(row.status)}</td>
      <td style="${CELL}text-align:right;">${row.count}</td>
    </tr>`
    )
    .join("");
  return `<table style="border-collapse:collapse;margin:16px 0;font-family:system-ui,sans-serif;font-size:14px;">
  <thead>
    <tr>
      <th style="${HEAD}">${summary.kind === "category" ? "Category" : "Call Status"}</th>
      <th style="${HEAD}text-align:right;">Count</th>
    </tr>
  </thead>
  <tbody>${body}
    <tr>
      <td style="${CELL}font-weight:bold;background:#f3f4f6;">Grand Total</td>
      <td style="${CELL}text-align:right;font-weight:bold;background:#f3f4f6;">${summary.grandTotal}</td>
    </tr>
  </tbody>
</table>`;
}

export function htmlToPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<\/(p|tr|h\d)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, "\t")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const OVERVIEW_CELL = "padding:4px 8px;border:1px solid #ddd;";
const OVERVIEW_HEAD = `${OVERVIEW_CELL}background:#17365d;color:#fff;text-align:center;`;

/** Summary mail table: Merchant | 9 statuses | Grand Total. No totals row. */
export function buildCallFollowUpOverviewTableHtml(
  rows: CallFollowUpOverviewRow[],
  firstColumn = "Merchant"
): string {
  const statuses = CALL_FOLLOW_UP_STATUS_ORDER;
  const head = [firstColumn, ...statuses, "Grand Total"]
    .map((label, i) => `<th style="${OVERVIEW_HEAD}${i === 0 ? "text-align:left;" : ""}">${escapeEmailHtml(label)}</th>`)
    .join("");
  const body = rows.length
    ? rows
        .map((row) => {
          const cells = statuses
            .map((status) => {
              const count = row.counts.find((c) => c.status === status)?.count ?? 0;
              return `<td style="${OVERVIEW_CELL}text-align:right;">${count}</td>`;
            })
            .join("");
          return `
    <tr>
      <td style="${OVERVIEW_CELL}">${escapeEmailHtml(row.name)}</td>${cells}
      <td style="${OVERVIEW_CELL}text-align:right;font-weight:bold;">${row.grandTotal}</td>
    </tr>`;
        })
        .join("")
    : `
    <tr><td style="${OVERVIEW_CELL}color:#666;" colspan="${statuses.length + 2}">No merchants</td></tr>`;
  return `<table style="border-collapse:collapse;margin:8px 0 20px;font-family:system-ui,sans-serif;font-size:13px;">
  <thead><tr>${head}</tr></thead>
  <tbody>${body}
  </tbody>
</table>`;
}

function sectionHtml(title: string, tableHtml: string): string {
  return `<h3 style="font-family:system-ui,sans-serif;margin:16px 0 4px;">${title}</h3>${tableHtml}`;
}

/**
 * Summary mail sections (heading + table). ONLINE / SHOP: merchants with a zero Grand Total are left
 * out, and the whole section (heading too) when none remain. NOT ALLOCATED: always both rows.
 */
export function buildCallFollowUpOverviewSections(overview: CallFollowUpOverview): {
  online: string;
  shop: string;
  notAllocated: string;
} {
  const merchantSection = (title: string, rows: CallFollowUpOverviewRow[]) => {
    const withCustomers = rows.filter((row) => row.grandTotal > 0);
    return withCustomers.length ? sectionHtml(title, buildCallFollowUpOverviewTableHtml(withCustomers)) : "";
  };
  return {
    online: merchantSection("ONLINE", overview.online),
    shop: merchantSection("SHOP", overview.shop),
    notAllocated: sectionHtml("NOT ALLOCATED", buildCallFollowUpOverviewTableHtml(overview.notAllocated)),
  };
}

/** All three sections (for {{summaryTablesHtml}}). */
export function buildCallFollowUpOverviewHtml(overview: CallFollowUpOverview): string {
  const sections = buildCallFollowUpOverviewSections(overview);
  return [sections.online, sections.shop, sections.notAllocated].filter(Boolean).join("\n");
}

// ---------------------------------------------------------------------------
// Follow-up mails: first-mail counts vs follow-up counts
// ---------------------------------------------------------------------------

function countOf(row: CallFollowUpCountRow | undefined, status: string): number {
  return row?.counts.find((c) => c.status === status)?.count ?? 0;
}

/** "2026-12-01" → "1 Dec" (summary sub-column headings, kept short so the wide table fits). */
export function shortDateLabel(ymd: string): string {
  const [, m, d] = ymd.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d} ${months[m - 1] ?? ""}`.trim();
}

/**
 * Merchant / fixed follow-up: one "Count" table. Rows = Call Status (fixed order) + Grand Total;
 * columns = the first mail's date and the follow-up date.
 */
export function buildCallFollowUpComparisonTableHtml(input: {
  first: CallFollowUpCountRow;
  now: CallFollowUpCountRow;
  firstDate: string;
  followUpDate: string;
}): string {
  const body = CALL_FOLLOW_UP_STATUS_ORDER.map(
    (status) => `
    <tr>
      <td style="${CELL}">${escapeEmailHtml(status)}</td>
      <td style="${CELL}text-align:right;">${countOf(input.first, status)}</td>
      <td style="${CELL}text-align:right;">${countOf(input.now, status)}</td>
    </tr>`
  ).join("");
  return `<table style="border-collapse:collapse;margin:16px 0;font-family:system-ui,sans-serif;font-size:14px;">
  <thead>
    <tr>
      <th style="${HEAD}" rowspan="2">Call Status</th>
      <th style="${HEAD}text-align:center;" colspan="2">Count</th>
    </tr>
    <tr>
      <th style="${HEAD}text-align:right;">${escapeEmailHtml(input.firstDate)}</th>
      <th style="${HEAD}text-align:right;">${escapeEmailHtml(input.followUpDate)}</th>
    </tr>
  </thead>
  <tbody>${body}
    <tr>
      <td style="${CELL}font-weight:bold;background:#f3f4f6;">Grand Total</td>
      <td style="${CELL}text-align:right;font-weight:bold;background:#f3f4f6;">${input.first.grandTotal}</td>
      <td style="${CELL}text-align:right;font-weight:bold;background:#f3f4f6;">${input.now.grandTotal}</td>
    </tr>
  </tbody>
</table>`;
}

export type CallFollowUpComparisonRow = {
  name: string;
  first: CallFollowUpCountRow | undefined;
  now: CallFollowUpCountRow | undefined;
};

/**
 * Summary follow-up table: Merchant | each status and Grand Total split into
 * [first-mail date | follow-up date]. One row per merchant, no totals row.
 */
export function buildCallFollowUpComparisonOverviewTableHtml(
  rows: CallFollowUpComparisonRow[],
  firstDate: string,
  followUpDate: string
): string {
  const statuses = [...CALL_FOLLOW_UP_STATUS_ORDER, "Grand Total"];
  const firstLabel = escapeEmailHtml(shortDateLabel(firstDate));
  const nowLabel = escapeEmailHtml(shortDateLabel(followUpDate));
  const head1 = `<th style="${OVERVIEW_HEAD}text-align:left;" rowspan="2">Merchant</th>${statuses
    .map((s) => `<th style="${OVERVIEW_HEAD}" colspan="2">${escapeEmailHtml(s)}</th>`)
    .join("")}`;
  const head2 = statuses
    .map(
      () =>
        `<th style="${OVERVIEW_HEAD}font-weight:normal;">${firstLabel}</th><th style="${OVERVIEW_HEAD}font-weight:normal;">${nowLabel}</th>`
    )
    .join("");
  const value = (row: CallFollowUpCountRow | undefined, status: string) =>
    status === "Grand Total" ? (row?.grandTotal ?? 0) : countOf(row, status);
  const body = rows.length
    ? rows
        .map((row) => {
          const cells = statuses
            .map((status) => {
              const bold = status === "Grand Total" ? "font-weight:bold;" : "";
              return `<td style="${OVERVIEW_CELL}text-align:right;${bold}">${value(row.first, status)}</td><td style="${OVERVIEW_CELL}text-align:right;background:#f8fafc;${bold}">${value(row.now, status)}</td>`;
            })
            .join("");
          return `
    <tr>
      <td style="${OVERVIEW_CELL}">${escapeEmailHtml(row.name)}</td>${cells}
    </tr>`;
        })
        .join("")
    : `
    <tr><td style="${OVERVIEW_CELL}color:#666;" colspan="${statuses.length * 2 + 1}">No merchants</td></tr>`;
  return `<table style="border-collapse:collapse;margin:8px 0 20px;font-family:system-ui,sans-serif;font-size:12px;">
  <thead><tr>${head1}</tr><tr>${head2}</tr></thead>
  <tbody>${body}
  </tbody>
</table>`;
}

type ComparisonTables = {
  online: CallFollowUpComparisonRow[];
  shop: CallFollowUpComparisonRow[];
  notAllocated: CallFollowUpComparisonRow[];
};

/**
 * Follow-up summary sections. ONLINE / SHOP: a merchant is shown when either date has customers
 * (a drop to 0 still shows the difference); the section is left out when none remain.
 * NOT ALLOCATED: always both rows.
 */
export function buildCallFollowUpComparisonOverviewSections(
  tables: ComparisonTables,
  firstDate: string,
  followUpDate: string
): { online: string; shop: string; notAllocated: string } {
  const table = (rows: CallFollowUpComparisonRow[]) =>
    buildCallFollowUpComparisonOverviewTableHtml(rows, firstDate, followUpDate);
  const merchantSection = (title: string, rows: CallFollowUpComparisonRow[]) => {
    const shown = rows.filter((row) => (row.first?.grandTotal ?? 0) > 0 || (row.now?.grandTotal ?? 0) > 0);
    return shown.length ? sectionHtml(title, table(shown)) : "";
  };
  return {
    online: merchantSection("ONLINE", tables.online),
    shop: merchantSection("SHOP", tables.shop),
    notAllocated: sectionHtml("NOT ALLOCATED", table(tables.notAllocated)),
  };
}

export function buildCallFollowUpComparisonOverviewHtml(
  tables: ComparisonTables,
  firstDate: string,
  followUpDate: string
): string {
  const sections = buildCallFollowUpComparisonOverviewSections(tables, firstDate, followUpDate);
  return [sections.online, sections.shop, sections.notAllocated].filter(Boolean).join("\n");
}
