"use client";

import { useState } from "react";

import { Donut, type Segment } from "@/components/organisms/stock-health-dashboard";
import { formatNumber } from "@/components/organisms/sales-budget-table-ui";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ItemDraftingDashboardData } from "@/lib/discontinued-items/dashboard";
import type {
  ItemDraftingSummary,
  LostSearchTraffic,
  ShopifyDraftGroup,
} from "@/lib/discontinued-items/dashboard-summary";
import { formatAppIsoDate } from "@/lib/format-datetime";
import { cn } from "@/lib/utils";

/** Where a click goes: Purchasing Approval (status filter) or Shopify Draft (Draft column filter). */
export type DashboardTarget =
  | { tab: "purchasing_approval"; filter: "waiting" | "pending" }
  | { tab: "shopify_draft"; group: ShopifyDraftGroup };

const COLORS = {
  yellow: "#f6d98b",
  // Two yellows in the Shopify Draft doughnut, told apart: deeper (Awaiting Draft) and paler (Awaiting Check).
  yellowDeep: "#e9b949",
  yellowPale: "#fbecb8",
  orange: "#f8b47a",
  // Active Again: ERP — a stronger orange, told apart from Active Again: Shopify (red).
  orangeDeep: "#f59e42",
  green: "#9fdcbf",
  grey: "#cbd5e1",
  red: "#f4a3b1",
  violet: "#c4b5fd",
};

type LegendSegment = Segment & { explanation: string; target?: DashboardTarget };

const CARD_CLASS =
  "gap-0 overflow-visible py-0 rounded-2xl border border-border/70 bg-card shadow-xs";
const CARD_HEAD_CLASS =
  "space-y-1 border-b border-border/50 bg-[linear-gradient(180deg,color-mix(in_srgb,var(--background)_90%,white),color-mix(in_srgb,var(--secondary)_10%,transparent))] pt-3 pb-3 text-center [.border-b]:pb-3";
const CARD_BODY_CLASS =
  "bg-[linear-gradient(180deg,transparent,color-mix(in_srgb,var(--secondary)_6%,transparent))] pt-3 pb-3";

/**
 * "Lost Search Traffic": the Google Search Console numbers the still-drafted items had, as four
 * headline tiles and one meter (clicks out of impressions = CTR). Text stays in text inks.
 */
function LostTrafficCard({ lost }: { lost: LostSearchTraffic }) {
  const tiles = [
    { label: "Impressions", value: formatNumber(lost.impressions), hint: "Times shown in Google search" },
    { label: "Clicks", value: formatNumber(lost.clicks), hint: "Visits from Google search" },
    {
      label: "CTR",
      value: lost.ctr != null ? `${(lost.ctr * 100).toFixed(2)}%` : "-",
      hint: "Clicks ÷ impressions",
    },
    {
      label: "Avg position",
      value: lost.avgPosition != null ? lost.avgPosition.toFixed(1) : "-",
      hint: "Weighted by impressions (lower is better)",
    },
  ];
  // The meter: a hairline-thin share is still visible (min 2px) when CTR is tiny but not zero.
  const ctrPct = lost.ctr != null ? Math.min(100, lost.ctr * 100) : 0;
  return (
    <Card className={CARD_CLASS} aria-labelledby="item-drafting-lost-traffic-title">
      <CardHeader className={CARD_HEAD_CLASS}>
        <h3 id="item-drafting-lost-traffic-title" className="text-base font-semibold">
          Lost Search Traffic 😵😵
        </h3>
        <p className="text-xs text-muted-foreground">
          Google Search Console totals of the {formatNumber(lost.items)} items drafted in Shopify by the
          team (Draft button), as saved at the Draft click. Items drafted by the system are left out.
        </p>
      </CardHeader>
      <CardContent className={cn(CARD_BODY_CLASS, "space-y-4")}>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {tiles.map((tile) => (
            <div key={tile.label} className="rounded-xl border border-border/60 bg-background/60 px-4 py-3">
              <dt className="text-xs font-medium text-muted-foreground">{tile.label}</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums">{tile.value}</dd>
              <dd className="mt-0.5 text-[11px] text-muted-foreground">{tile.hint}</dd>
            </div>
          ))}
        </dl>
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="text-muted-foreground">Clicks out of impressions</span>
            <span className="tabular-nums">
              {formatNumber(lost.clicks)} of {formatNumber(lost.impressions)}
            </span>
          </div>
          <div
            className="h-2 overflow-hidden rounded-full bg-muted"
            role="meter"
            aria-label="Click-through rate"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Number(ctrPct.toFixed(2))}
            title={lost.ctr != null ? `CTR ${(lost.ctr * 100).toFixed(2)}%` : "No impressions"}
          >
            <div
              className="h-full rounded-full"
              style={{ width: ctrPct > 0 ? `max(2px, ${ctrPct}%)` : 0, backgroundColor: COLORS.red }}
            />
          </div>
          <p className="text-[11px] text-muted-foreground">
            {lost.items === 0
              ? "No items drafted with the Draft button yet."
              : lost.withData === lost.items
              ? "Every drafted item has Search Console data."
              : `${formatNumber(lost.withData)} of ${formatNumber(lost.items)} items have Search Console data; the rest were not in the report.`}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function DoughnutCard({
  id,
  title,
  subtitle,
  centreLabel,
  centreValue,
  footnote,
  segments,
  onOpen,
}: {
  id: string;
  title: string;
  subtitle: string;
  centreLabel: string;
  /** Centre number when segments overlap (default: their sum). */
  centreValue?: number;
  footnote?: string;
  segments: LegendSegment[];
  onOpen: (target: DashboardTarget) => void;
}) {
  const byKey = new Map(segments.map((s) => [s.key, s]));
  return (
    <Card className={CARD_CLASS}>
      <CardHeader className={CARD_HEAD_CLASS}>
        <p className="text-base leading-6 font-semibold tracking-tight">{title}</p>
        <p className="text-[11px] text-muted-foreground">{subtitle}</p>
      </CardHeader>
      <CardContent className={CARD_BODY_CLASS}>
        <Donut
          id={id}
          segments={segments}
          centreLabel={centreLabel}
          centreValue={centreValue}
          onSegmentClick={(key) => {
            const target = byKey.get(key)?.target;
            if (target) onOpen(target);
          }}
        />
        <ul className="mt-2 space-y-1">
          {segments.map((s) => {
            const body = (
              <>
                <span className="mt-1 size-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.fill }} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium">{s.label}</span>
                    <span className="text-sm font-semibold tabular-nums" title={s.hint}>
                      {formatNumber(s.value)}
                    </span>
                  </span>
                  <span className="block text-[11px] leading-snug text-muted-foreground">
                    {s.explanation}
                    {s.hint ? ` · ${s.hint}` : ""}
                  </span>
                </span>
              </>
            );
            return (
              <li key={s.key}>
                {s.target ? (
                  <button
                    type="button"
                    onClick={() => onOpen(s.target!)}
                    title={`Open ${s.target.tab === "purchasing_approval" ? "Purchasing Approval" : "Shopify Draft"}: ${s.label}`}
                    className="flex w-full items-start gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-muted"
                  >
                    {body}
                  </button>
                ) : (
                  <div className="flex items-start gap-2 px-2 py-1" title="History only">
                    {body}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {footnote && <p className="mt-2 px-2 text-[11px] italic leading-snug text-muted-foreground">{footnote}</p>}
      </CardContent>
    </Card>
  );
}

/**
 * Item Drafting → Dashboard: count cards + three doughnuts (Purchasing → Shopify Draft → After
 * Drafting/Disabling); see dashboard-summary. Held items are only on the "On hold" card. Read-only.
 */
export function ItemDraftingDashboardCharts({
  summary,
  held = [],
  onOpen,
}: {
  summary: ItemDraftingSummary;
  held?: ItemDraftingDashboardData["held"];
  onOpen: (target: DashboardTarget) => void;
}) {
  const [heldOpen, setHeldOpen] = useState(false);
  if (summary.total === 0 && summary.onHold === 0) {
    return (
      <Card className={CARD_CLASS}>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          No discontinued items yet. Items appear here once a variant SKU has Product Priority
          “Discontinue” and 0 stock.
        </CardContent>
      </Card>
    );
  }

  const pendingSplit = `ERP 1 left: ${formatNumber(summary.pendingErp1Left)}, ERP 2 left: ${formatNumber(summary.pendingErp2Left)}`;
  const purchasing: LegendSegment[] = [
    {
      key: "waiting",
      label: "Waiting",
      value: summary.purchasing.waiting,
      fill: COLORS.yellow,
      explanation: "Not disabled in any ERP yet",
      target: { tab: "purchasing_approval", filter: "waiting" },
    },
    {
      key: "pending",
      label: "Pending",
      value: summary.purchasing.pending,
      fill: COLORS.orange,
      explanation: "In both ERPs and only one is done",
      hint: summary.purchasing.pending > 0 ? pendingSplit : undefined,
      target: { tab: "purchasing_approval", filter: "pending" },
    },
    {
      key: "approved",
      label: "Approved",
      value: summary.purchasing.approved,
      fill: COLORS.green,
      explanation: "All ERPs done, item goes to SEO",
    },
    {
      key: "notOnWebsite",
      label: "Not on Website",
      value: summary.purchasing.notOnWebsite,
      fill: COLORS.grey,
      explanation: "Only in ERP 2 and disabled, nothing for SEO to do",
    },
  ];
  const shopify: LegendSegment[] = [
    {
      key: "awaitingDraft",
      label: "Awaiting Draft",
      value: summary.shopify.awaitingDraft,
      fill: COLORS.yellowDeep,
      explanation: "Approved, Draft button not clicked yet",
      target: { tab: "shopify_draft", group: "awaitingDraft" },
    },
    {
      key: "awaitingCheck",
      label: "Awaiting Check",
      value: summary.shopify.awaitingCheck,
      fill: COLORS.yellowPale,
      explanation: "Draft clicked, the 5:30 PM check is not done yet",
      hint: summary.checkFailed > 0 ? `${formatNumber(summary.checkFailed)} check failed, retrying` : undefined,
      target: { tab: "shopify_draft", group: "awaitingCheck" },
    },
    {
      key: "mismatch",
      label: "Mismatch",
      value: summary.shopify.mismatch,
      fill: COLORS.red,
      explanation: "Marked Drafted but still active in Shopify",
      target: { tab: "shopify_draft", group: "mismatch" },
    },
    {
      key: "completed",
      label: "Completed",
      value: summary.shopify.completed,
      fill: COLORS.green,
      explanation: "Verified as drafted",
    },
    {
      key: "alreadyDraft",
      label: "Already drafted in Shopify",
      value: summary.shopify.alreadyDraft,
      fill: COLORS.violet,
      explanation: "Already Draft in Shopify when approved, completed by the system",
    },
    {
      key: "excluded",
      label: "Excluded SKU",
      value: summary.shopify.excluded,
      fill: COLORS.grey,
      explanation: "On the Excluded SKUs list, closed by the system without drafting",
    },
  ];
  const after: LegendSegment[] = [
    {
      key: "stillDrafted",
      label: "Still Drafted",
      value: summary.after.stillDrafted,
      fill: COLORS.green,
      explanation: "Drafted items in neither Active Again segment",
    },
    {
      key: "activeAgainShopify",
      label: "Active Again: Shopify",
      value: summary.after.activeAgainShopify,
      fill: COLORS.red,
      explanation: "Drafted items that became active again in Shopify",
    },
    {
      key: "activeAgainErp",
      label: "Active Again: ERP",
      value: summary.after.activeAgainErp,
      fill: COLORS.orangeDeep,
      explanation: "Disabled items that were enabled again in an ERP",
    },
  ];

  const countCards: Array<{ label: string; value: number; fill: string; target?: DashboardTarget; hint?: string }> = [
    { label: "Waiting", value: summary.purchasing.waiting, fill: COLORS.yellow, target: purchasing[0].target },
    { label: "Pending", value: summary.purchasing.pending, fill: COLORS.orange, target: purchasing[1].target, hint: purchasing[1].hint },
    { label: "Awaiting Draft", value: summary.shopify.awaitingDraft, fill: COLORS.yellowDeep, target: shopify[0].target },
    { label: "Mismatch", value: summary.shopify.mismatch, fill: COLORS.red, target: shopify[2].target },
    { label: "Completed", value: summary.shopify.completed, fill: COLORS.green },
    { label: "Already drafted in Shopify", value: summary.shopify.alreadyDraft, fill: COLORS.violet },
    { label: "Active Again: Shopify", value: summary.after.activeAgainShopify, fill: COLORS.red },
    { label: "Active Again: ERP", value: summary.after.activeAgainErp, fill: COLORS.orangeDeep },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9">
        {countCards.map((c) => {
          const inner = (
            <>
              <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <span className="size-2.5 rounded-full" style={{ backgroundColor: c.fill }} aria-hidden />
                {c.label}
              </span>
              <span className="mt-1 block text-2xl font-semibold tabular-nums">{formatNumber(c.value)}</span>
            </>
          );
          const base = "rounded-2xl border border-border/70 bg-card px-4 py-3 text-left shadow-xs";
          return c.target ? (
            <button
              key={c.label}
              type="button"
              onClick={() => onOpen(c.target!)}
              title={c.hint ? `${c.label}: ${c.value} (${c.hint})` : `Open ${c.label}`}
              className={cn(base, "transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md")}
            >
              {inner}
            </button>
          ) : (
            <div key={c.label} className={base} title="History only">
              {inner}
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => setHeldOpen(true)}
          title="Items waiting out their one month before Purchasing Approval"
          className="rounded-2xl border border-dashed border-border bg-card px-4 py-3 text-left shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
        >
          <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <span className="size-2.5 rounded-full" style={{ backgroundColor: COLORS.grey }} aria-hidden />
            On hold
          </span>
          <span className="mt-1 block text-2xl font-semibold tabular-nums">{formatNumber(summary.onHold)}</span>
        </button>
      </div>
      <Dialog open={heldOpen} onOpenChange={setHeldOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>On hold ({formatNumber(held.length)})</DialogTitle>
            <DialogDescription>
              Out of stock less than a month ago: each item appears in Purchasing Approval as Waiting on its hold-until
              date if its stock is still 0 (checked every night). Read only.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted text-xs">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">SKU</th>
                  <th className="px-3 py-2 text-left font-semibold">Item name</th>
                  <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Stock-out date</th>
                  <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Hold until</th>
                </tr>
              </thead>
              <tbody>
                {held.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">
                      No items on hold.
                    </td>
                  </tr>
                ) : (
                  held.map((h) => (
                    <tr key={h.sku} className="border-t">
                      <td className="px-3 py-1.5 font-mono text-xs">{h.sku}</td>
                      <td className="px-3 py-1.5">{h.productTitle ?? "-"}</td>
                      <td className="px-3 py-1.5 tabular-nums whitespace-nowrap">{formatAppIsoDate(h.stockoutDate, "-")}</td>
                      <td className="px-3 py-1.5 tabular-nums whitespace-nowrap">{formatAppIsoDate(h.holdUntil, "-")}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </DialogContent>
      </Dialog>
      <LostTrafficCard lost={summary.lostTraffic} />
      <div className="grid gap-4 md:grid-cols-3">
        <DoughnutCard
          id="item-drafting-donut-purchasing"
          title="Purchasing"
          subtitle="Every discontinued item, by ERP disabling."
          centreLabel="Items"
          segments={purchasing}
          onOpen={onOpen}
        />
        <DoughnutCard
          id="item-drafting-donut-shopify"
          title="Shopify Draft"
          subtitle="Approved items on the website."
          centreLabel="Approved"
          segments={shopify}
          onOpen={onOpen}
        />
        <DoughnutCard
          id="item-drafting-donut-after"
          title="After Drafting/Disabling"
          subtitle="Drafted items (checked weekly in Shopify) and disabled items enabled again in an ERP."
          centreLabel="Items"
          centreValue={summary.afterItems}
          footnote="An item active in both Shopify and ERP is counted in both."
          segments={after}
          onOpen={onOpen}
        />
      </div>
    </div>
  );
}
