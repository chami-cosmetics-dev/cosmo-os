"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronsUpDown,
  Circle,
  Eye,
  ExternalLink,
  FileDown,
  Link2,
  Loader2,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { notify } from "@/lib/notify";
import { GrnInvoiceRemark } from "@/components/organisms/grn-invoice-remark";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { getCosmoGrnReviewStatus, isGrnReadyForDownstream, isGrnReadyForReceipt } from "@/lib/grn-stage-readiness";

type UserRef = {
  id: string;
  name: string | null;
  email: string | null;
};

type PurchaseInvoiceRef = {
  name: string;
  supplier: string;
  supplierName: string | null;
  purchaseReceiptName: string | null;
  supplierStockReturnName: string | null;
  billNo: string | null;
  erpUrl: string | null;
  postingDate: string | null;
  docstatus: number | null;
  status: string | null;
  items: {
    name: string;
    itemCode: string;
    itemName: string | null;
    qty: number;
    rate: number;
    amount: number;
    purchaseReceipt: string | null;
    purchaseReceiptItem: string | null;
    supplierStockReturn: string | null;
    supplierStockReturnItem: string | null;
    stockUom: string | null;
  }[];
};

function PiDetails({ invoice, folderId, canEdit }: { invoice: PurchaseInvoiceRef | null; folderId: string; canEdit: boolean }) {
  if (!invoice) return <p className="text-sm text-muted-foreground">Purchase invoice details are unavailable.</p>;
  return <div className="space-y-4 text-sm">
    <div><p className="text-xs text-muted-foreground">Purchase invoice</p><p className="font-semibold">{invoice.name}</p></div>
    <div><p className="text-xs text-muted-foreground">Supplier</p><p className="font-medium">{invoice.supplierName || invoice.supplier}</p></div>
    <div><p className="text-xs text-muted-foreground">Posting date</p><p>{invoice.postingDate ? new Date(invoice.postingDate).toLocaleDateString() : "—"}</p></div>
    <div className="overflow-auto rounded-md border"><table className="w-full text-xs"><thead className="bg-muted/60 text-left"><tr><th className="p-2">Item</th><th className="p-2 text-right">Qty</th><th className="p-2 text-right">Rate</th><th className="p-2 text-right">Total</th></tr></thead><tbody>{invoice.items.map((item) => <tr key={item.name} className="border-t"><td className="p-2"><div className="font-medium">{item.itemCode}</div>{item.itemName && <div className="text-muted-foreground">{item.itemName}</div>}</td><td className="p-2 text-right">{item.qty}</td><td className="p-2 text-right">{item.rate.toFixed(2)}</td><td className="p-2 text-right">{(item.qty * item.rate).toFixed(2)}</td></tr>)}{invoice.items.length === 0 && <tr><td colSpan={4} className="p-3 text-center text-muted-foreground">No items available.</td></tr>}</tbody><tfoot><tr className="border-t font-semibold"><td colSpan={3} className="p-2">Total</td><td className="p-2 text-right">{invoice.items.reduce((sum, item) => sum + item.qty * item.rate, 0).toFixed(2)}</td></tr></tfoot></table></div><GrnInvoiceRemark key={folderId} folderId={folderId} canEdit={canEdit} />
  </div>;
}

type MaterialIssueRef = {
  name: string;
  stockReturnName: string;
  erpUrl: string | null;
  docstatus: number | null;
  items: {
    name: string;
    itemCode: string;
    itemName: string | null;
    qty: number;
    stockUom: string | null;
    effectiveRate: number | null;
  }[];
};

type PurchaseReceiptRow = {
  companyId: string;
  companyLocationId: string | null;
  companyName: string;
  name: string;
  erpUrl: string | null;
  adjustmentNo: string | null;
  adjustmentNos: string[];
  specialLinkReasons: { stockReturnName: string; reason: string }[];
  adjustmentDocstatus: number | null;
  grnDate: string | null;
  grnBy: string | null;
  supplier: string;
  supplierName: string | null;
  docstatus: number | null;
  isCancelled: boolean;
  isBackfill: boolean;
  amendedFrom: string | null;
  handoverAt: string | null;
  handoverBy: UserRef | null;
  handoverRevertedAt: string | null;
  handoverRevertedBy: UserRef | null;
  handoverReceivedAt: string | null;
  handoverReceivedBy: UserRef | null;
  notReceivedAt: string | null;
  notReceivedBy: UserRef | null;
  valuedAt: string | null;
  valuedBy: UserRef | null;
  valuedRevertedAt: string | null;
  valuedRevertedBy: UserRef | null;
  valuationRejectedAt: string | null;
  valuationConfirmedAt: string | null;
  valuationConfirmedBy: UserRef | null;
  piSubmitError: string | null;
  piSubmitErrorAt: string | null;
  valuationConfirmRevertedAt: string | null;
  valuationConfirmRevertedBy: UserRef | null;
  requiresValuationConfirmation: boolean;
  hasLinkedPurchaseInvoice?: boolean;
  receivedAt: string | null;
  receivedBy: UserRef | null;
  receivedRevertedAt: string | null;
  receivedRevertedBy: UserRef | null;
  marginApprovedAt: string | null;
  paymentApprovedAt: string | null;
  paymentPaidAt: string | null;
  paymentEntryName: string | null;
  paymentEntryUrl: string | null;
  isIntercompanySupplier: boolean;
  canMarkReceived: boolean;
  itemCount: number;
  items: {
    name: string;
    itemCode: string;
    itemName: string | null;
    qty: number;
    stockQty: number | null;
    warehouse: string | null;
    stockUom: string | null;
  }[];
  tallyStatus: "not_linked" | "matched" | "issue";
  tallyPercentage: number | null;
  tallyIssueItems: string[];
  tallyIssues: {
    itemCode: string;
    itemName: string | null;
    prQty: number;
    ssrQty: number;
  }[];
  purchaseInvoice: PurchaseInvoiceRef | null;
  purchaseInvoices: PurchaseInvoiceRef[];
  supplierStockReturnPurchaseInvoice: PurchaseInvoiceRef | null;
  supplierStockReturnPurchaseInvoices: PurchaseInvoiceRef[];
  supplierStockReturnMaterialIssues: MaterialIssueRef[];
};

type SupplierStockReturnRow = {
  companyId: string;
  companyName: string;
  erpCompany: string | null;
  name: string;
  erpUrl: string | null;
  supplier: string;
  supplierName: string | null;
  returnDate: string | null;
  owner: string | null;
  creation: string | null;
  purchaseReceiptName: string | null;
  purchaseReceiptNames: string[];
  specialLinkReasons: { purchaseReceiptName: string; reason: string }[];
  docstatus: number | null;
  isCancelled: boolean;
  isBackfill: boolean;
  amendedFrom: string | null;
  canTally: boolean;
  itemCount: number;
  matchRecommendation: {
    companyId: string;
    name: string;
    percentage: number;
  } | null;
  conflictMatches: {
    companyId: string;
    name: string;
    percentage: number;
  }[];
  matchReviewStatus: "matched" | "review" | "conflict" | "waiting" | null;
  materialIssue: MaterialIssueRef | null;
  items: {
    name: string;
    itemCode: string;
    itemName: string | null;
    qty: number;
    stockUom: string | null;
  }[];
};

function SsrDetails({ stockReturn }: { stockReturn: SupplierStockReturnRow }) {
  return <div className="space-y-4 text-sm">
    <div><p className="text-xs text-muted-foreground">Supplier stock return</p><p className="font-semibold">{stockReturn.name}</p></div>
    <div><p className="text-xs text-muted-foreground">Supplier</p><p>{stockReturn.supplierName || stockReturn.supplier}</p></div>
    <div><p className="text-xs text-muted-foreground">Return date</p><p>{stockReturn.returnDate ? new Date(stockReturn.returnDate).toLocaleDateString() : "—"}</p></div>
    <div className="overflow-auto rounded-md border"><table className="w-full text-xs"><thead className="bg-muted/60 text-left"><tr>
      <th className="p-2">Item</th><th className="p-2 text-right">Qty</th>
    </tr></thead><tbody>{stockReturn.items.map((item) => <tr key={item.name} className="border-t">
      <td className="p-2"><div className="font-medium">{item.itemCode}</div>{item.itemName && <div className="text-muted-foreground">{item.itemName}</div>}</td>
      <td className="p-2 text-right">{item.qty}</td>
    </tr>)}</tbody></table></div>
  </div>;
}

type DeletedGrnRecord = {
  documentType: "PR" | "SSR" | "PI";
  name: string;
  amendedTo: string | null;
  companyName: string;
  supplier: string;
  supplierName: string | null;
  documentDate: string | null;
  deletedAt: string | null;
  isBackfill: boolean;
  erpUrl: string | null;
};

type MarginApprovalRow = {
  companyId: string;
  purchaseReceiptName: string;
  purchaseReceiptIsBackfill: boolean;
  supplier: string;
  company: string;
  itemCode: string;
  itemName: string | null;
  mrp: number | null;
  cost: number | null;
  approvedAt: string | null;
};

type PageData = {
  purchaseReceipts: PurchaseReceiptRow[];
  supplierStockReturns: SupplierStockReturnRow[];
  intercompanySuppliers: IntercompanySupplierRow[];
  deletedRecords: DeletedGrnRecord[];
  cancelledRecords: Omit<DeletedGrnRecord, "deletedAt">[];
};

type IntercompanySupplierRow = {
  id: string;
  supplier: string;
  supplierName: string | null;
};

type GrnPanelPermissions = {
  canViewStorage: boolean;
  canManageStorage: boolean;
  canMatchSsr: boolean;
  canViewHandover: boolean;
  canMarkHandover: boolean;
  canViewValued: boolean;
  canMarkValued: boolean;
  canViewReceived: boolean;
  canMarkReceived: boolean;
  canViewMarginApproval: boolean;
  canMarkMarginApproval: boolean;
  canViewPaymentApproval: boolean;
  canMarkPaymentApproval: boolean;
  canMarkPaid: boolean;
};

const usesVaultValuationFlow = isVaultOsDeployment();
const valuationComplete = (row: PurchaseReceiptRow) => isGrnReadyForReceipt(row, row.isIntercompanySupplier);
const grnReady = (row: PurchaseReceiptRow) => isGrnReadyForDownstream(row, row.isIntercompanySupplier);

type GrnActionStage = "handover" | "valued" | "received";
type GrnStageStatusFilter = "all" | "pending" | "completed" | "mismatch" | "issues" | "verify" | "not_received" | "payment_pending" | "paid" | "payment_approved" | "value" | "pricing_review";
type SsrStatusFilter = "all" | "waiting" | "partial" | "conflict";
type GrnStageFilter = {
  stage: GrnActionStage;
  status: GrnStageStatusFilter;
};
type PrDialogFocus = "item-mismatch" | "price-mismatch" | "missing-ssr" | null;

const PAGE_SIZE_OPTIONS = [20, 50, 100] as const;
type PageSize = (typeof PAGE_SIZE_OPTIONS)[number];
const DEFAULT_PAGE_SIZE: PageSize = 20;
const SSR_STATUS_FILTERS: { key: SsrStatusFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "waiting", label: "Waiting" },
  { key: "partial", label: "Partial match" },
  { key: "conflict", label: "Conflict" },
];

function firstAllowedStage(permissions: GrnPanelPermissions): GrnActionStage {
  if (usesVaultValuationFlow && permissions.canViewHandover) return "handover";
  if (permissions.canViewValued) return "valued";
  if (permissions.canViewReceived || permissions.canViewPaymentApproval) return "received";
  return usesVaultValuationFlow ? "handover" : "valued";
}

function formatDate(value: string | null) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("en-LK", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
}

function formatAmount(value: number | null) {
  return value == null
    ? "-"
    : value.toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatMarginPercent(sellingPrice: number | null, cost: number | null) {
  if (sellingPrice == null || cost == null || sellingPrice <= 0) return "-";
  return `${(((sellingPrice - cost) / sellingPrice) * 100).toLocaleString("en-LK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}%`;
}

function dateInputValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getCurrentMonthRange() {
  const now = new Date();
  return {
    from: dateInputValue(new Date(now.getFullYear(), now.getMonth(), 1)),
    to: dateInputValue(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
  };
}

function userLabel(user: UserRef | null) {
  return user?.name?.trim() || user?.email?.trim() || null;
}

function ssrStatusForFilter(row: SupplierStockReturnRow): Exclude<SsrStatusFilter, "all"> {
  if (row.matchReviewStatus === "conflict") return "conflict";
  const percentage = row.matchRecommendation?.percentage ?? 0;
  if (percentage <= 0) return "waiting";
  return "partial";
}

function CancelledBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-destructive/10 px-2 py-1 text-xs font-medium text-destructive">
      Cancelled
    </span>
  );
}

function buildPriceTallyRows(
  ssr: SupplierStockReturnRow | SupplierStockReturnRow[] | null,
  pr: PurchaseReceiptRow | PurchaseReceiptRow[] | null,
) {
  const epsilon = 0.000001;
  const purchaseReceipts = pr ? (Array.isArray(pr) ? pr : [pr]) : [];
  const stockReturns = ssr ? (Array.isArray(ssr) ? ssr : [ssr]) : [];
  type PriceEntry = {
    sourceName: string;
    itemCode: string;
    itemName: string | null;
    qty: number;
    amount: number;
    stockUom: string | null;
    rateOverride?: number | null;
  };
  const purchaseInvoiceItems = purchaseReceipts.flatMap((receipt) => {
    const invoices = receipt.purchaseInvoices.length > 0
      ? receipt.purchaseInvoices
      : receipt.purchaseInvoice
        ? [receipt.purchaseInvoice]
        : [];
    return invoices.flatMap((invoice) =>
      invoice.items
        .filter(
          (item) =>
            item.purchaseReceipt === receipt.name ||
            (!item.purchaseReceipt && invoice.purchaseReceiptName === receipt.name && !item.supplierStockReturn),
        )
        .map((item): PriceEntry => ({
          sourceName: invoice.name,
          itemCode: item.itemCode,
          itemName: item.itemName,
          qty: item.qty,
          amount: item.amount,
          stockUom: item.stockUom,
        })),
    );
  });
  const supplierStockReturnPurchaseInvoices = purchaseReceipts
    .flatMap((receipt) =>
      receipt.supplierStockReturnPurchaseInvoices.length > 0
        ? receipt.supplierStockReturnPurchaseInvoices
        : receipt.supplierStockReturnPurchaseInvoice
          ? [receipt.supplierStockReturnPurchaseInvoice]
          : [],
    )
    .filter((invoice, index, invoices) => invoices.findIndex((candidate) => candidate.name === invoice.name) === index);
  const supplierStockReturnNames = new Set(
    (stockReturns.length > 0
      ? stockReturns.map((stockReturn) => stockReturn.name)
      : purchaseReceipts.flatMap((receipt) => receipt.adjustmentNos)
    ).filter(Boolean),
  );
  const stockReturnNamesForInvoice = (invoice: PurchaseInvoiceRef) => {
    const names = new Set(
      invoice.items
        .map((item) => item.supplierStockReturn)
        .filter((name): name is string => Boolean(name && supplierStockReturnNames.has(name))),
    );
    if (invoice.supplierStockReturnName && supplierStockReturnNames.has(invoice.supplierStockReturnName)) {
      names.add(invoice.supplierStockReturnName);
    }
    if (invoice.billNo?.startsWith("SSR-")) {
      const name = invoice.billNo.slice(4).trim();
      if (supplierStockReturnNames.has(name)) names.add(name);
    }
    if (names.size === 0 && stockReturns.length === 1) names.add(stockReturns[0].name);
    return names;
  };
  const stockReturnsWithPiReturn = new Set<string>();
  const ssrInvoiceItems = supplierStockReturnPurchaseInvoices.flatMap((invoice) => {
    const invoiceStockReturnNames = stockReturnNamesForInvoice(invoice);
    for (const name of invoiceStockReturnNames) stockReturnsWithPiReturn.add(name);
    const hasTaggedItems = invoice.items.some(
      (item) => item.supplierStockReturn != null && supplierStockReturnNames.has(item.supplierStockReturn),
    );
    return invoice.items
      .filter((item) =>
        hasTaggedItems
          ? item.supplierStockReturn != null && invoiceStockReturnNames.has(item.supplierStockReturn)
          : invoiceStockReturnNames.size === 1,
      )
      .map((item): PriceEntry => ({
        sourceName: invoice.name,
        itemCode: item.itemCode,
        itemName: item.itemName,
        qty: item.qty,
        amount: item.amount,
        stockUom: item.stockUom,
      }));
  });

  const materialIssueRemainingQty = new Map<string, number>();
  const legacyMaterialIssueItems: PriceEntry[] = [];
  for (const stockReturn of stockReturns) {
    const materialIssue = stockReturn.materialIssue;
    if (!materialIssue || stockReturnsWithPiReturn.has(stockReturn.name)) continue;
    const stockReturnItemsByCode = new Map<string, number>();
    for (const item of stockReturn.items) {
      stockReturnItemsByCode.set(item.itemCode, (stockReturnItemsByCode.get(item.itemCode) ?? 0) + Math.abs(item.qty));
    }
    for (const [itemCode, requiredQty] of stockReturnItemsByCode) {
      let remainingQty = requiredQty;
      for (const materialIssueItem of materialIssue.items) {
        if (remainingQty <= epsilon || materialIssueItem.itemCode !== itemCode) continue;
        const sourceKey = `${stockReturn.companyId}:${materialIssue.name}:${materialIssueItem.name}`;
        const availableQty = materialIssueRemainingQty.get(sourceKey) ?? Math.abs(materialIssueItem.qty);
        const allocatedQty = Math.min(remainingQty, availableQty);
        if (allocatedQty <= epsilon) continue;
        const rate = materialIssueItem.effectiveRate;
        legacyMaterialIssueItems.push({
          sourceName: `Material Issue ${materialIssue.name}`,
          itemCode,
          itemName: materialIssueItem.itemName,
          qty: allocatedQty,
          amount: rate == null ? 0 : rate * allocatedQty,
          stockUom: materialIssueItem.stockUom,
          rateOverride: rate,
        });
        materialIssueRemainingQty.set(sourceKey, availableQty - allocatedQty);
        remainingQty -= allocatedQty;
      }
    }
  }

  const supplierSideItems = [...ssrInvoiceItems, ...legacyMaterialIssueItems];
  if (!purchaseInvoiceItems.length && !supplierSideItems.length) return [];

  const groupItems = (entries: PriceEntry[]) => {
    const grouped = new Map<
      string,
      {
        itemName: string | null;
        qty: number;
        amount: number;
        uom: string | null;
        prices: Map<string, { qty: number; amount: number; rateOverride?: number | null }>;
      }
    >();
    for (const entry of entries) {
      const current = grouped.get(entry.itemCode);
      const prices = current?.prices ?? new Map<string, { qty: number; amount: number; rateOverride?: number | null }>();
      const sourcePrice = prices.get(entry.sourceName);
      prices.set(entry.sourceName, {
        qty: (sourcePrice?.qty ?? 0) + entry.qty,
        amount: (sourcePrice?.amount ?? 0) + entry.amount,
        ...(entry.rateOverride !== undefined ? { rateOverride: entry.rateOverride } : {}),
      });
      grouped.set(entry.itemCode, {
        itemName: current?.itemName ?? entry.itemName,
        qty: (current?.qty ?? 0) + entry.qty,
        amount: (current?.amount ?? 0) + entry.amount,
        uom: current?.uom ?? entry.stockUom,
        prices,
      });
    }
    return grouped;
  };

  const prByItem = groupItems(purchaseInvoiceItems);
  const ssrByItem = groupItems(supplierSideItems);

  return Array.from(new Set([...prByItem.keys(), ...ssrByItem.keys()]))
    .map((itemCode) => {
      const prItem = prByItem.get(itemCode);
      const ssrItem = ssrByItem.get(itemCode);
      const prPrices = [...(prItem?.prices ?? new Map())].map(([invoiceName, price]) => ({
        invoiceName,
        qty: Math.abs(price.qty),
        rate: price.rateOverride !== undefined
          ? price.rateOverride
          : price.qty ? Math.abs(price.amount / price.qty) : null,
      }));
      const ssrPrices = [...(ssrItem?.prices ?? new Map())].map(([invoiceName, price]) => ({
        invoiceName,
        qty: Math.abs(price.qty),
        rate: price.rateOverride !== undefined
          ? price.rateOverride
          : price.qty ? Math.abs(price.amount / price.qty) : null,
      }));
      const prRate = prPrices.length === 1 ? prPrices[0].rate : prItem?.qty ? prItem.amount / prItem.qty : null;
      const ssrRate = ssrPrices.length === 1 ? ssrPrices[0].rate : ssrItem?.qty ? Math.abs(ssrItem.amount / ssrItem.qty) : null;
      let prIndex = 0;
      let ssrIndex = 0;
      let prRemaining = prPrices[0]?.qty ?? 0;
      let ssrRemaining = ssrPrices[0]?.qty ?? 0;
      let priceMismatch = false;
      while (prIndex < prPrices.length && ssrIndex < ssrPrices.length) {
        const prPrice = prPrices[prIndex];
        const ssrPrice = ssrPrices[ssrIndex];
        if (!prPrice || !ssrPrice) break;
        const prPriceRate = prPrice.rate;
        const ssrPriceRate = ssrPrice.rate;
        const allocatedQty = Math.min(prRemaining, ssrRemaining);
        if (
          allocatedQty > epsilon &&
          (prPriceRate == null ||
            ssrPriceRate == null ||
            Math.abs(prPriceRate - ssrPriceRate) > epsilon)
        ) {
          priceMismatch = true;
        }
        prRemaining -= allocatedQty;
        ssrRemaining -= allocatedQty;
        if (prRemaining <= epsilon) {
          prIndex += 1;
          prRemaining = prPrices[prIndex]?.qty ?? 0;
        }
        if (ssrRemaining <= epsilon) {
          ssrIndex += 1;
          ssrRemaining = ssrPrices[ssrIndex]?.qty ?? 0;
        }
      }
      return {
        itemCode,
        itemName: prItem?.itemName ?? ssrItem?.itemName ?? null,
        prQty: prItem?.qty ?? 0,
        ssrQty: ssrItem?.qty ?? 0,
        prRate,
        ssrRate,
        prAmount: prItem?.amount ?? 0,
        ssrAmount: ssrItem?.amount ?? 0,
        prPrices,
        ssrPrices,
        uom: prItem?.uom ?? ssrItem?.uom ?? null,
        issue: priceMismatch,
      };
    })
    .sort((a, b) => Number(a.issue) - Number(b.issue) || a.itemCode.localeCompare(b.itemCode));
}

function purchaseInvoiceTotal(row: PurchaseReceiptRow) {
  return row.purchaseInvoice?.items
    .filter((item) => item.purchaseReceipt === row.name)
    .reduce((total, item) => total + item.amount, 0) ?? 0;
}

function itemIssueCount(row: PurchaseReceiptRow) {
  return row.tallyIssues.length || row.tallyIssueItems.length;
}

function linkModeLabel(ssr: SupplierStockReturnRow | null, pr: PurchaseReceiptRow | null) {
  if (!ssr || !pr) return null;
  const rec = ssr.matchRecommendation;
  return rec && rec.companyId === pr.companyId && rec.name === pr.name && rec.percentage >= 100
    ? "Auto matched"
    : "Manually linked";
}

function PurchaseInvoiceStatusBadge({ row }: { row: PurchaseReceiptRow | PurchaseReceiptRow[] | null | undefined }) {
  const purchaseReceipts = row ? (Array.isArray(row) ? row : [row]) : [];
  const hasPrPi = purchaseReceipts.some((receipt) => receipt.purchaseInvoices.length > 0 || Boolean(receipt.purchaseInvoice));
  const hasSsrPi = purchaseReceipts.some((receipt) => receipt.supplierStockReturnPurchaseInvoices.length > 0);
  const hasLegacyMaterialIssue = purchaseReceipts.some((receipt) => receipt.supplierStockReturnMaterialIssues.length > 0);
  if (!hasPrPi && !hasSsrPi && !hasLegacyMaterialIssue) {
    return <span className="text-xs text-muted-foreground">No PI prices</span>;
  }
  const hasSsrLink = purchaseReceipts.some((receipt) => receipt.adjustmentNo);
  const label = !hasSsrLink
    ? "PI linked"
    : hasPrPi && hasSsrPi && hasLegacyMaterialIssue
      ? "PI / MI linked"
      : hasPrPi && hasSsrPi
        ? "PI linked"
        : hasPrPi && hasLegacyMaterialIssue
          ? "MI price linked"
          : hasPrPi
            ? "PR PI linked"
            : hasLegacyMaterialIssue
              ? "MI linked"
              : "SSR PI linked";
  const complete =
    !purchaseReceipts.some((receipt) => receipt.adjustmentNo) ||
    (hasPrPi && (hasSsrPi || hasLegacyMaterialIssue));

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
        complete
          ? "bg-emerald-50 text-emerald-700"
          : "bg-amber-50 text-amber-700"
      }`}
    >
      <CheckCircle2 className="size-3.5" />
      {label}
    </span>
  );
}

function PurchaseInvoicePriceTallyDetails({
  row,
  priceRows,
  defaultOpen = false,
}: {
  row: PurchaseReceiptRow | PurchaseReceiptRow[];
  priceRows: ReturnType<typeof buildPriceTallyRows>;
  defaultOpen?: boolean;
}) {
  const purchaseReceipts = Array.isArray(row) ? row : [row];
  const purchaseInvoices = purchaseReceipts
    .flatMap((receipt) => receipt.purchaseInvoices.length > 0
      ? receipt.purchaseInvoices
      : receipt.purchaseInvoice
        ? [receipt.purchaseInvoice]
        : [],
    )
    .filter((invoice, index, invoices) => invoices.findIndex((candidate) => candidate.name === invoice.name) === index);
  const supplierStockReturnPurchaseInvoices = purchaseReceipts
    .flatMap((receipt) =>
      receipt.supplierStockReturnPurchaseInvoices.length > 0
        ? receipt.supplierStockReturnPurchaseInvoices
        : receipt.supplierStockReturnPurchaseInvoice
          ? [receipt.supplierStockReturnPurchaseInvoice]
          : [],
    )
    .filter((invoice, index, invoices) => invoices.findIndex((candidate) => candidate.name === invoice.name) === index);
  const materialIssues = purchaseReceipts
    .flatMap((receipt) => receipt.supplierStockReturnMaterialIssues)
    .filter((issue, index, issues) =>
      issues.findIndex((candidate) => `${candidate.stockReturnName}:${candidate.name}` === `${issue.stockReturnName}:${issue.name}`) === index,
    );
  const sourceDescription =
    purchaseInvoices.length === 0
      ? "No linked purchase receipt invoice stored yet."
      : supplierStockReturnPurchaseInvoices.length === 0 && materialIssues.length === 0
        ? "No linked supplier stock return invoice or Material Issue valuation stored yet."
        : `PR PI ${purchaseInvoices.map((invoice) => invoice.name).join(", ")} vs ${[
            supplierStockReturnPurchaseInvoices.length > 0
              ? `SSR PI ${supplierStockReturnPurchaseInvoices.map((invoice) => invoice.name).join(", ")}`
              : null,
            materialIssues.length > 0
              ? `Material Issue ${materialIssues.map((issue) => issue.name).join(", ")}`
              : null,
          ].filter(Boolean).join("; ")}`;

  return (
    <details className="rounded-lg border bg-background/50 p-3" open={defaultOpen}>
      <summary className="cursor-pointer list-none">
        <div className="flex flex-col gap-1">
          <div className="text-sm font-semibold">Purchase invoice price tally</div>
          <div className="text-xs text-muted-foreground">{sourceDescription}</div>
        </div>
      </summary>
      <div className="mt-3 space-y-3">
        <div className="flex flex-wrap gap-3">
          {purchaseInvoices.map((invoice) => invoice.erpUrl && (
            <a
              key={invoice.name}
              href={invoice.erpUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-fit items-center gap-2 text-sm text-primary hover:underline"
            >
              <ExternalLink className="size-4" />
              Open PR PI {invoice.name}
            </a>
          ))}
          {supplierStockReturnPurchaseInvoices.map((invoice) => invoice.erpUrl && (
            <a
              key={invoice.name}
              href={invoice.erpUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-fit items-center gap-2 text-sm text-primary hover:underline"
            >
              <ExternalLink className="size-4" />
              Open SSR PI {invoice.name}
            </a>
          ))}
          {materialIssues.map((issue) => issue.erpUrl && (
            <a
              key={`${issue.stockReturnName}:${issue.name}`}
              href={issue.erpUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-fit items-center gap-2 text-sm text-primary hover:underline"
            >
              <ExternalLink className="size-4" />
              Open Material Issue {issue.name}
            </a>
          ))}
        </div>
        {(purchaseInvoices.length > 0 || supplierStockReturnPurchaseInvoices.length > 0 || materialIssues.length > 0) && (
          <div className="overflow-x-auto rounded-md border bg-background/70">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>SKU</TableHead>
                  <TableHead>Item Name</TableHead>
                  <TableHead className="text-right">PR Price</TableHead>
                  <TableHead className="text-right">SSR Price</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {priceRows.length === 0 ? (
                  <TableRow>
                      <TableCell colSpan={4} className="h-16 text-center text-muted-foreground">
                      No price rows found.
                    </TableCell>
                  </TableRow>
                ) : (
                  priceRows.map((item) => (
                    <TableRow key={item.itemCode} className={item.issue ? "bg-amber-500/10" : undefined}>
                      <TableCell className="font-medium">{item.itemCode}</TableCell>
                      <TableCell>{item.itemName ?? "-"}</TableCell>
                      <TableCell className="text-right">
                        {item.prPrices.length > 1
                          ? item.prPrices.map((price) => (
                              <div key={price.invoiceName}>
                                {price.invoiceName}: {price.rate == null ? "-" : price.rate.toFixed(2)}
                              </div>
                            ))
                          : item.prRate == null
                            ? "-"
                            : item.prRate.toFixed(2)}
                      </TableCell>
                      <TableCell className="text-right">
                        {item.ssrPrices.length > 1
                          ? item.ssrPrices.map((price) => (
                              <div key={price.invoiceName}>
                                {price.invoiceName}: {price.rate == null ? "-" : price.rate.toFixed(2)}
                              </div>
                            ))
                          : item.ssrRate == null
                            ? "-"
                            : item.ssrRate.toFixed(2)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </details>
  );
}

function buildItemMatchRows(
  pr: PurchaseReceiptRow | PurchaseReceiptRow[],
  ssr: SupplierStockReturnRow | SupplierStockReturnRow[] | null,
) {
  if (!ssr) return [];
  const purchaseReceipts = Array.isArray(pr) ? pr : [pr];
  const stockReturns = Array.isArray(ssr) ? ssr : [ssr];
  const prTotals = new Map<string, { itemName: string | null; qty: number }>();
  const ssrTotals = new Map<string, { itemName: string | null; qty: number }>();

  for (const purchaseReceipt of purchaseReceipts) {
    for (const item of purchaseReceipt.items) {
      const current = prTotals.get(item.itemCode);
      prTotals.set(item.itemCode, {
        itemName: current?.itemName ?? item.itemName,
        qty: (current?.qty ?? 0) + (item.stockQty ?? item.qty),
      });
    }
  }
  for (const stockReturn of stockReturns) {
    for (const item of stockReturn.items) {
      const current = ssrTotals.get(item.itemCode);
      ssrTotals.set(item.itemCode, {
        itemName: current?.itemName ?? item.itemName,
        qty: (current?.qty ?? 0) + item.qty,
      });
    }
  }

  return Array.from(new Set([...prTotals.keys(), ...ssrTotals.keys()]))
    .map((itemCode) => {
      const prItem = prTotals.get(itemCode);
      const ssrItem = ssrTotals.get(itemCode);
      const prQty = prItem?.qty ?? 0;
      const ssrQty = ssrItem?.qty ?? 0;
      return {
        itemCode,
        itemName: prItem?.itemName ?? ssrItem?.itemName ?? null,
        prQty,
        ssrQty,
        matched: Math.abs(prQty - ssrQty) <= 0.000001,
      };
    })
    .sort((a, b) => Number(a.matched) - Number(b.matched) || a.itemCode.localeCompare(b.itemCode));
}
function GrnStageTimeline({
  row,
  permissions,
  busyKey,
  onRevert,
  onHandoverReceived,
  onNotReceived,
  onValuationConfirmed,
  onValuationUnconfirmed,
  onApprovePayment,
  onMarkPaymentPaid,
}: {
  row: PurchaseReceiptRow;
  permissions: GrnPanelPermissions;
  busyKey: string | null;
  onRevert: (row: PurchaseReceiptRow, field: "handoverAt" | "valuedAt" | "receivedAt") => void;
  onHandoverReceived: (row: PurchaseReceiptRow) => void;
  onNotReceived: (row: PurchaseReceiptRow) => void;
  onValuationConfirmed: (row: PurchaseReceiptRow, purchaseInvoiceName?: string) => void;
  onValuationUnconfirmed: (row: PurchaseReceiptRow) => void;
  onApprovePayment: (row: PurchaseReceiptRow) => void;
  onMarkPaymentPaid: (row: PurchaseReceiptRow) => void;
}) {
  const [selectedDraftInvoice, setSelectedDraftInvoice] = useState("all");
  const stages = [
    ...(usesVaultValuationFlow ? [{
      label: "Handover",
      field: "handoverAt" as const,
      at: row.handoverAt,
      by: row.handoverBy,
      fallbackBy: null,
      revertedAt: row.handoverRevertedAt,
      revertedBy: row.handoverRevertedBy,
      valuationRejectedAt: null,
      valuationConfirmedAt: null,
      valuationConfirmedBy: null,
      valuationConfirmRevertedAt: null,
      valuationConfirmRevertedBy: null,
      handoverReceivedAt: row.handoverReceivedAt,
      handoverReceivedBy: row.handoverReceivedBy,
      notReceivedAt: row.notReceivedAt,
      notReceivedBy: row.notReceivedBy,
      canRevert: permissions.canMarkHandover,
      canMarkNotReceived: usesVaultValuationFlow && permissions.canMarkValued,
      canConfirm: false,
      canMarkPayment: false,
      canMarkPaid: false,
      paidAt: null,
    },
    {
      label: "Valued",
      field: "valuedAt" as const,
      at: row.valuedAt,
      by: row.valuedBy,
      fallbackBy: "Cosmo API",
      revertedAt: row.valuedRevertedAt,
      revertedBy: row.valuedRevertedBy,
      valuationRejectedAt: row.valuationRejectedAt,
      valuationConfirmedAt: null,
      valuationConfirmedBy: null,
      valuationConfirmRevertedAt: null,
      valuationConfirmRevertedBy: null,
      handoverReceivedAt: null,
      handoverReceivedBy: null,
      notReceivedAt: null,
      notReceivedBy: null,
      canRevert: permissions.canMarkValued,
      canMarkNotReceived: false,
      canConfirm: false,
      canMarkPayment: false,
      canMarkPaid: false,
      paidAt: null,
    },
    ] : []),
    ...(!usesVaultValuationFlow && !row.isIntercompanySupplier && row.requiresValuationConfirmation
      ? [{
          label: "Confirm",
          field: "valuedAt" as const,
          at: row.valuationConfirmedAt,
          by: row.valuationConfirmedBy,
          fallbackBy: null,
          revertedAt: row.valuationConfirmRevertedAt,
          revertedBy: row.valuationConfirmRevertedBy,
          valuationRejectedAt: null,
          valuationConfirmedAt: null,
          valuationConfirmedBy: null,
          valuationConfirmRevertedAt: null,
          valuationConfirmRevertedBy: null,
          handoverReceivedAt: null,
          handoverReceivedBy: null,
          notReceivedAt: null,
          notReceivedBy: null,
          canRevert: false,
          canMarkNotReceived: false,
          canConfirm: permissions.canMarkValued,
          canMarkPayment: false,
          canMarkPaid: false,
          paidAt: null,
        }]
      : []),
    ...([{
      label: "GRN Received",
      field: "receivedAt" as const,
      at: row.receivedAt,
      by: row.receivedBy,
      fallbackBy: null,
      revertedAt: row.receivedRevertedAt,
      revertedBy: row.receivedRevertedBy,
      valuationRejectedAt: null,
      valuationConfirmedAt: null,
      valuationConfirmedBy: null,
      valuationConfirmRevertedAt: null,
      valuationConfirmRevertedBy: null,
      handoverReceivedAt: null,
      handoverReceivedBy: null,
      notReceivedAt: null,
      notReceivedBy: null,
      canRevert: permissions.canMarkReceived,
      canMarkNotReceived: false,
      canConfirm: false,
      canMarkPayment: false,
      canMarkPaid: false,
      paidAt: null,
    }]),
    ...(permissions.canViewMarginApproval && !row.isIntercompanySupplier
      ? [{
          label: "Margin approval",
          // Margin approval is item-level and intentionally has no PR-stage revert.
          field: "receivedAt" as const,
          at: row.marginApprovedAt,
          by: null,
          fallbackBy: "GRN margin approval",
          revertedAt: null,
          revertedBy: null,
          valuationRejectedAt: null,
          valuationConfirmedAt: null,
          valuationConfirmedBy: null,
          valuationConfirmRevertedAt: null,
          valuationConfirmRevertedBy: null,
          handoverReceivedAt: null,
          handoverReceivedBy: null,
          notReceivedAt: null,
          notReceivedBy: null,
          canRevert: false,
          canMarkNotReceived: false,
          canConfirm: false,
          canMarkPayment: false,
          canMarkPaid: false,
          paidAt: null,
        }]
      : []),
    ...(permissions.canViewPaymentApproval && !usesVaultValuationFlow
      ? [{
          label: "Paid",
          field: "receivedAt" as const,
          at: row.paymentPaidAt,
          by: null,
          fallbackBy: "ERP Payment Entry",
          revertedAt: null,
          revertedBy: null,
          valuationRejectedAt: null,
          valuationConfirmedAt: null,
          valuationConfirmedBy: null,
          valuationConfirmRevertedAt: null,
          valuationConfirmRevertedBy: null,
          handoverReceivedAt: null,
          handoverReceivedBy: null,
          notReceivedAt: null,
          notReceivedBy: null,
          canRevert: false,
          canMarkNotReceived: false,
          canConfirm: false,
          canMarkPayment: false,
          canMarkPaid: false,
          paidAt: null,
        }]
      : []),
    ...(permissions.canViewPaymentApproval
      ? [{
          label: "Payment approval",
          field: "receivedAt" as const,
          at: row.paymentApprovedAt,
          by: null,
          fallbackBy: "GRN payment approval",
          revertedAt: null,
          revertedBy: null,
          valuationRejectedAt: null,
          valuationConfirmedAt: null,
          valuationConfirmedBy: null,
          valuationConfirmRevertedAt: null,
          valuationConfirmRevertedBy: null,
          handoverReceivedAt: null,
          handoverReceivedBy: null,
          notReceivedAt: null,
          notReceivedBy: null,
          canRevert: false,
          canMarkNotReceived: false,
          canConfirm: false,
          canMarkPayment: permissions.canMarkPaymentApproval && (usesVaultValuationFlow || Boolean(row.paymentPaidAt)),
          canMarkPaid: usesVaultValuationFlow && permissions.canMarkPaid,
          paidAt: usesVaultValuationFlow ? row.paymentPaidAt : null,
        }]
      : []),
  ];

  return (
    <div className="rounded-lg border bg-background/50 p-4">
      <h3 className="mb-3 text-sm font-semibold">GRN stages</h3>
      <div className="space-y-0">
        {stages.map((stage, index) => {
          const complete = Boolean(stage.at);
          return (
            <div key={stage.label} className="relative grid grid-cols-[2rem_1fr_auto] gap-3 pb-5 last:pb-0">
              {index < stages.length - 1 && (
                <span className="absolute left-4 top-8 h-[calc(100%-2rem)] w-px bg-border" />
              )}
              <span
                className={
                  complete
                    ? "relative z-10 flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground"
                    : "relative z-10 flex size-8 items-center justify-center rounded-full border border-border bg-background text-muted-foreground"
                }
              >
                {complete ? <CheckCircle2 className="size-4" /> : <Circle className="size-4" />}
              </span>
              <div>
                <div className="font-semibold">{stage.label}</div>
                {stage.label === "Paid" && row.paymentEntryName && (
                  <a className="text-xs text-primary hover:underline" href={row.paymentEntryUrl || undefined} target="_blank" rel="noreferrer">ERP Payment Entry {row.paymentEntryName}</a>
                )}
                <div className="text-sm text-muted-foreground">
                  {userLabel(stage.by)
                    ? `Marked by ${userLabel(stage.by)}`
                    : complete && stage.fallbackBy
                      ? `Marked by ${stage.fallbackBy}`
                      : "-"}
                </div>
                {stage.revertedAt && (
                  <div className="text-xs text-amber-300">
                    Reverted by {userLabel(stage.revertedBy) ?? "Unknown"} on {formatDate(stage.revertedAt)}
                  </div>
                )}
                {stage.valuationRejectedAt && (
                  <div className="text-xs text-destructive">
                    Valuation got rejected on {formatDate(stage.valuationRejectedAt)}
                  </div>
                )}
                {usesVaultValuationFlow && stage.handoverReceivedAt && (
                  <div className="text-xs text-emerald-300">
                    Purchasing received {userLabel(stage.handoverReceivedBy) ?? "Unknown"} on {formatDate(stage.handoverReceivedAt)}
                  </div>
                )}
                {usesVaultValuationFlow && stage.notReceivedAt && (
                  <div className="text-xs text-amber-300">
                    Marked not received by {userLabel(stage.notReceivedBy) ?? "Unknown"} on {formatDate(stage.notReceivedAt)}
                  </div>
                )}
                {stage.valuationConfirmedAt && (
                  <div className="text-xs text-emerald-300">
                    Confirmed by {userLabel(stage.valuationConfirmedBy) ?? "ERP Purchase Invoice submission"} on {formatDate(stage.valuationConfirmedAt)}
                  </div>
                )}
                {stage.label === "Confirm" && row.piSubmitError && !row.valuationConfirmedAt && (
                  <div className="mt-1 max-w-xl break-words text-xs text-destructive" role="alert">
                    PI submission failed{row.piSubmitErrorAt ? ` on ${formatDate(row.piSubmitErrorAt)}` : ""}: {row.piSubmitError}
                  </div>
                )}
                {stage.valuationConfirmRevertedAt && (
                  <div className="text-xs text-amber-300">
                    Confirmation reverted by {userLabel(stage.valuationConfirmRevertedBy) ?? "Unknown"} on {formatDate(stage.valuationConfirmRevertedAt)}
                  </div>
                )}
                {stage.paidAt && (
                  <div className="text-xs text-emerald-300">
                    Paid on {formatDate(stage.paidAt)}
                  </div>
                )}
              </div>
              <div className="flex flex-col items-end gap-2 text-right text-sm text-muted-foreground">
                <span>{formatDate(stage.at)}</span>
                {!complete && stage.canMarkPayment && grnReady(row) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={row.isCancelled || busyKey === `payment:${row.companyId}:${row.name}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onApprovePayment(row);
                    }}
                  >
                    Approve payment
                  </Button>
                )}
                {complete && !stage.paidAt && stage.canMarkPaid && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={row.isCancelled || busyKey === `payment-paid:${row.companyId}:${row.name}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onMarkPaymentPaid(row);
                    }}
                  >
                    Mark paid
                  </Button>
                )}
                {((complete && stage.canRevert) || (!complete && stage.canConfirm && row.valuedAt)) && (
                  <div className="flex flex-wrap justify-end gap-2">
                    {stage.canMarkNotReceived && !row.receivedAt && !row.handoverReceivedAt && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={row.isCancelled || busyKey === `${row.companyId}:${row.name}:${stage.field}:handover_received`}
                        onClick={(event) => {
                          event.stopPropagation();
                          onHandoverReceived(row);
                        }}
                      >
                      Received
                      </Button>
                    )}
                    {stage.canMarkNotReceived && !row.receivedAt && row.handoverReceivedAt && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={row.isCancelled || busyKey === `${row.companyId}:${row.name}:${stage.field}:not_received`}
                        onClick={(event) => {
                          event.stopPropagation();
                          onNotReceived(row);
                        }}
                      >
                        Not received
                      </Button>
                    )}
                    {stage.canConfirm && !stage.valuationConfirmedAt && (
                      <div className="flex flex-wrap items-center gap-2">
                      {row.purchaseInvoices.filter((invoice) => invoice.docstatus === 0).length > 1 && (
                        <select className="h-8 rounded border bg-background px-2 text-xs" value={selectedDraftInvoice} onChange={(event) => setSelectedDraftInvoice(event.target.value)} onClick={(event) => event.stopPropagation()} aria-label="Draft purchase invoice to submit">
                          <option value="all">All draft PIs</option>
                          {row.purchaseInvoices.filter((invoice) => invoice.docstatus === 0).map((invoice) => <option key={invoice.name} value={invoice.name}>{invoice.name}</option>)}
                        </select>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={row.isCancelled || busyKey === `${row.companyId}:${row.name}:${stage.field}:valuation_confirmed`}
                        onClick={(event) => {
                          event.stopPropagation();
                          onValuationConfirmed(row, selectedDraftInvoice === "all" ? undefined : selectedDraftInvoice);
                        }}
                      >
                        {row.piSubmitError ? "Retry PI submission" : "Confirm"}
                      </Button>
                      </div>
                    )}
                    {stage.canConfirm && stage.valuationConfirmedAt && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={row.isCancelled || busyKey === `${row.companyId}:${row.name}:${stage.field}:valuation_unconfirmed`}
                        onClick={(event) => {
                          event.stopPropagation();
                          onValuationUnconfirmed(row);
                        }}
                      >
                        Revert confirmation
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={row.isBackfill || row.isCancelled || busyKey === `${row.companyId}:${row.name}:${stage.field}:revert`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onRevert(row, stage.field);
                      }}
                    >
                      Revert
                    </Button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {row.specialLinkReasons.length > 0 && (
        <div className="mt-4 space-y-2 border-t pt-3">
          <div className="text-sm font-semibold">Special link</div>
          {row.specialLinkReasons.map((link) => (
            <div key={link.stockReturnName} className="rounded-md bg-amber-500/10 px-3 py-2 text-sm">
              <span className="font-medium">{link.stockReturnName}: </span>
              {link.reason}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
function TallyBadge({
  row,
  missingSsrLink = false,
}: {
  row: PurchaseReceiptRow;
  missingSsrLink?: boolean;
}) {
  if (missingSsrLink) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-1 text-xs font-medium text-amber-300 ring-1 ring-amber-400/25">
        <TriangleAlert className="size-3.5" />
        Issue - missing SSR
      </span>
    );
  }
  if (row.tallyStatus === "matched") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700">
        <CheckCircle2 className="size-3.5" />
        Matched {row.tallyPercentage == null ? "" : `${row.tallyPercentage.toFixed(2)}%`}
      </span>
    );
  }
  if (row.tallyStatus === "issue") {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800"
        title={row.tallyIssueItems.join(", ")}
      >
        <TriangleAlert className="size-3.5" />
        Issue {row.tallyPercentage == null ? "" : `${row.tallyPercentage.toFixed(2)}%`}
      </span>
    );
  }
  return <span className="text-xs text-muted-foreground">Not linked</span>;
}

function PaginationControls({
  page,
  pageCount,
  total,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: {
  page: number;
  pageCount: number;
  total: number;
  pageSize: PageSize;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: PageSize) => void;
}) {
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);

  return (
    <div className="flex flex-col gap-2 border-t bg-background/35 px-4 py-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
      <div>
        Showing {start}-{end} of {total}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <select
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          value={pageSize}
          onChange={(event) => onPageSizeChange(Number(event.target.value) as PageSize)}
        >
          {PAGE_SIZE_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {option} / page
            </option>
          ))}
        </select>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => onPageChange(Math.max(1, page - 1))}
          >
            Previous
          </Button>
          <span className="min-w-20 text-center">
            Page {page} of {pageCount}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page >= pageCount}
            onClick={() => onPageChange(Math.min(pageCount, page + 1))}
          >
            Next
          </Button>
        </div>
      </div>
    </div>
  );
}

function PurchaseReceiptPicker({
  value,
  disabled,
  purchaseReceipts,
  onChange,
}: {
  value: string;
  disabled: boolean;
  purchaseReceipts: PurchaseReceiptRow[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = purchaseReceipts.find((row) => `${row.companyId}:${row.name}` === value) ?? null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="h-auto min-h-9 w-full justify-between gap-2 px-3 py-2 text-left font-normal"
        >
          <span className="min-w-0">
            {selected ? (
              <>
                <span className="block truncate font-medium">{selected.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {selected.supplierName ?? selected.supplier} - {selected.companyName}
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">Search purchase receipt</span>
            )}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(520px,calc(100vw-2rem))] border-border/70 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search PR, supplier, user..." />
          <CommandList>
            <CommandEmpty>No purchase receipt found.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="__none__ no purchase receipt"
                onSelect={() => {
                  onChange("");
                  setOpen(false);
                }}
              >
                <span className="text-muted-foreground">No purchase receipt</span>
              </CommandItem>
              {purchaseReceipts.map((pr) => (
                <CommandItem
                  key={`${pr.companyId}:${pr.name}`}
                  value={[pr.name, pr.supplier, pr.supplierName, pr.grnBy, pr.companyName].filter(Boolean).join(" ")}
                  onSelect={() => {
                    onChange(`${pr.companyId}:${pr.name}`);
                    setOpen(false);
                  }}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{pr.name}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {pr.supplierName ?? pr.supplier} - {pr.companyName}
                    </div>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function SupplierStockReturnPicker({
  value,
  disabled,
  supplierStockReturns,
  onChange,
}: {
  value: string;
  disabled: boolean;
  supplierStockReturns: SupplierStockReturnRow[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = supplierStockReturns.find((row) => `${row.companyId}:${row.name}` === value) ?? null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="h-auto min-h-9 w-full justify-between gap-2 px-3 py-2 text-left font-normal"
        >
          <span className="min-w-0">
            {selected ? (
              <>
                <span className="block truncate font-medium">{selected.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {selected.supplierName ?? selected.supplier} - {selected.companyName}
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">Search supplier stock return</span>
            )}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(520px,calc(100vw-2rem))] border-border/70 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search SSR, supplier, company..." />
          <CommandList>
            <CommandEmpty>No supplier stock return found.</CommandEmpty>
            <CommandGroup>
              {supplierStockReturns.map((ssr) => (
                <CommandItem
                  key={`${ssr.companyId}:${ssr.name}`}
                  value={[ssr.name, ssr.supplier, ssr.supplierName, ssr.companyName].filter(Boolean).join(" ")}
                  onSelect={() => {
                    onChange(`${ssr.companyId}:${ssr.name}`);
                    setOpen(false);
                  }}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{ssr.name}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {ssr.supplierName ?? ssr.supplier} - {ssr.companyName}
                    </div>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
export function GrnPanel({ permissions }: { permissions: GrnPanelPermissions }) {
  const [data, setData] = useState<PageData>({
    purchaseReceipts: [],
    supplierStockReturns: [],
    intercompanySuppliers: [],
    deletedRecords: [],
    cancelledRecords: [],
  });
  const [loading, setLoading] = useState(true);
  const [storageLinks, setStorageLinks] = useState<Record<string, Array<{ folderId: string; fileCount: number }>>>({});
  const [storageLinksStatus, setStorageLinksStatus] = useState<"loading" | "ready" | "error">("loading");
  const [storagePreview, setStoragePreview] = useState<{ folderId: string; document: PurchaseInvoiceRef | SupplierStockReturnRow;
    type: "PI" | "SSR" } | null>(null);
  const [previewFiles, setPreviewFiles] = useState<Array<{ id: string; displayName: string; mimeType: string; extension: string }>>([]);
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewRequestId = useRef(0);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [companyFilter, setCompanyFilter] = useState("all");
  const [ssrSearch, setSsrSearch] = useState("");
  const [multipleSsrSearch, setMultipleSsrSearch] = useState("");
  const [specialPurchaseReceiptKey, setSpecialPurchaseReceiptKey] = useState("");
  const [specialStockReturnKey, setSpecialStockReturnKey] = useState("");
  const [specialLinkReason, setSpecialLinkReason] = useState("");
  const [deletedSearch, setDeletedSearch] = useState("");
  const [cancelledSearch, setCancelledSearch] = useState("");
  const [ssrStatusFilter, setSsrStatusFilter] = useState<SsrStatusFilter>("all");
  const [stageFilter, setStageFilter] = useState<GrnStageFilter>(() => {
    const stage = firstAllowedStage(permissions);
    return { stage, status: usesVaultValuationFlow ? "pending" : stage === "received" ? "pending" : "pricing_review" };
  });
  const [activeTab, setActiveTab] = useState("grn");
  const [prPage, setPrPage] = useState(1);
  const [ssrPage, setSsrPage] = useState(1);
  const [prPageSize, setPrPageSize] = useState<PageSize>(DEFAULT_PAGE_SIZE);
  const [ssrPageSize, setSsrPageSize] = useState<PageSize>(DEFAULT_PAGE_SIZE);
  const [dateRange, setDateRange] = useState(() => getCurrentMonthRange());
  const [selectedPrBySsr, setSelectedPrBySsr] = useState<Record<string, string>>({});
  const [additionalPrBySsr, setAdditionalPrBySsr] = useState<Record<string, string>>({});
  const [additionalSsrByPr, setAdditionalSsrByPr] = useState<Record<string, string>>({});
  const [selectedPr, setSelectedPr] = useState<PurchaseReceiptRow | null>(null);
  const [selectedPrFocus, setSelectedPrFocus] = useState<PrDialogFocus>(null);
  const [selectedSsr, setSelectedSsr] = useState<SupplierStockReturnRow | null>(null);
  const [selectedBulkPrKeys, setSelectedBulkPrKeys] = useState<Set<string>>(() => new Set());
  const [marginApprovalRows, setMarginApprovalRows] = useState<MarginApprovalRow[]>([]);
  const [marginApprovalLoading, setMarginApprovalLoading] = useState(false);
  const [marginDiscount, setMarginDiscount] = useState(5);
  const [marginCompanyFilter, setMarginCompanyFilter] = useState("all");
  const [marginSupplierFilter, setMarginSupplierFilter] = useState("all");
  const loadDataRequestId = useRef(0);
  const loadDataAbortController = useRef<AbortController | null>(null);

  const loadData = useCallback(async () => {
    const requestId = loadDataRequestId.current + 1;
    loadDataRequestId.current = requestId;
    loadDataAbortController.current?.abort();
    const controller = new AbortController();
    loadDataAbortController.current = controller;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (dateRange.from) params.set("from", dateRange.from);
      if (dateRange.to) params.set("to", dateRange.to);
      const res = await fetch(`/api/admin/purchasing/grn/page-data?${params.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to load GRN data");
      }
      const json = (await res.json()) as PageData;
      if (requestId !== loadDataRequestId.current) return;
      const purchaseReceiptKeyByName = new Map(
        json.purchaseReceipts.map((row) => [row.name, `${row.companyId}:${row.name}`]),
      );
      setData(json);
      setSelectedPrBySsr(
        Object.fromEntries(
          json.supplierStockReturns.map((row) => [
            `${row.companyId}:${row.name}`,
            row.purchaseReceiptName
              ? purchaseReceiptKeyByName.get(row.purchaseReceiptName) ?? row.purchaseReceiptName
              : row.matchRecommendation && row.matchRecommendation.percentage > 0
                ? `${row.matchRecommendation.companyId}:${row.matchRecommendation.name}`
                : "",
          ]),
        ),
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      notify.error(error instanceof Error ? error.message : "Failed to load GRN data");
    } finally {
      if (requestId === loadDataRequestId.current) {
        setLoading(false);
      }
    }
  }, [dateRange.from, dateRange.to]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!permissions.canViewStorage || data.purchaseReceipts.length === 0) return;
    const controller = new AbortController();
    const invoices = data.purchaseReceipts.flatMap((row) =>
      row.companyLocationId ? row.purchaseInvoices
        .map((invoice) => ({ name: invoice.name, companyLocationId: row.companyLocationId! })) : []);
    const unique = [...new Map(invoices.map((invoice) => [`${invoice.companyLocationId}:${invoice.name}`, invoice])).values()];
    const returnNames = new Set(data.purchaseReceipts.flatMap((row) => row.adjustmentNos));
    const returns = data.supplierStockReturns.filter((row) => returnNames.has(row.name) && row.erpCompany)
      .map((row) => ({ name: row.name, companyName: row.erpCompany! }));
    const uniqueReturns = [...new Map(returns.map((row) => [`${row.companyName}:${row.name}`, row])).values()];
    let pending = unique;
    let pendingReturns = uniqueReturns;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setStorageLinks({});
    setStorageLinksStatus("loading");
    async function loadLinks() {
      try {
        const next: Record<string, Array<{ folderId: string; fileCount: number }>> = {};
        const batches = [
          ...Array.from({ length: Math.ceil(pending.length / 500) }, (_, i) => ({
            invoices: pending.slice(i * 500, i * 500 + 500), stockReturns: [] as typeof pendingReturns,
          })),
          ...Array.from({ length: Math.ceil(pendingReturns.length / 500) }, (_, i) => ({
            invoices: [] as typeof pending, stockReturns: pendingReturns.slice(i * 500, i * 500 + 500),
          })),
        ];
        for (const batch of batches) {
          const response = await fetch("/api/admin/purchasing/grn-storage/grn-links", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify(batch), signal: controller.signal,
          });
          if (!response.ok) throw new Error("Failed to load storage links");
          const result = await response.json() as { links: Array<{ folderId: string; companyLocationId: string;
            companyName?: string; name: string; type: "PI" | "SSR"; fileCount: number }> };
          for (const link of result.links) {
            const key = link.type === "SSR" ? `SSR:${link.companyName}:${link.name}` : `${link.companyLocationId}:${link.name}`;
            (next[key] ??= []).push({ folderId: link.folderId, fileCount: link.fileCount });
          }
          if (!controller.signal.aborted) setStorageLinks((current) => ({ ...current, ...next }));
        }
        if (!controller.signal.aborted) {
          setStorageLinks((current) => ({ ...current, ...next }));
          pending = pending.filter((invoice) => !next[`${invoice.companyLocationId}:${invoice.name}`]);
          pendingReturns = pendingReturns.filter((row) => !next[`SSR:${row.companyName}:${row.name}`]);
          setStorageLinksStatus("ready");
        }
      } catch { if (!controller.signal.aborted) setStorageLinksStatus("error"); }
      if (!controller.signal.aborted && (pending.length || pendingReturns.length)) {
        timer = setTimeout(() => { void loadLinks(); }, 60_000);
      }
    }
    if (pending.length || pendingReturns.length) void loadLinks();
    else setStorageLinksStatus("ready");
    return () => { controller.abort(); if (timer) clearTimeout(timer); };
  }, [data.purchaseReceipts, data.supplierStockReturns, permissions.canViewStorage]);

  useEffect(
    () => () => {
      loadDataAbortController.current?.abort();
    },
    [],
  );

  const loadMarginApproval = useCallback(async () => {
    if (!permissions.canViewMarginApproval) return;
    setMarginApprovalLoading(true);
    try {
      const params = new URLSearchParams();
      if (dateRange.from) params.set("from", dateRange.from);
      if (dateRange.to) params.set("to", dateRange.to);
      const res = await fetch(`/api/admin/purchasing/grn/margin-approval?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to load margin approvals");
      }
      const json = (await res.json()) as { rows: MarginApprovalRow[] };
      setMarginApprovalRows(json.rows);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Failed to load margin approvals");
    } finally {
      setMarginApprovalLoading(false);
    }
  }, [dateRange.from, dateRange.to, permissions.canViewMarginApproval]);

  useEffect(() => {
    if (activeTab === "margin") void loadMarginApproval();
  }, [activeTab, loadMarginApproval]);

  async function approveMarginItems(rows: MarginApprovalRow[]) {
    const pending = rows.filter((row) => !row.approvedAt);
    if (pending.length === 0) return;
    setBusyKey(`margin-approve:${pending.length === 1 ? pending[0]!.purchaseReceiptName : "bulk"}`);
    try {
      const res = await fetch("/api/admin/purchasing/grn/margin-approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: pending.map(({ companyId, purchaseReceiptName, purchaseReceiptIsBackfill, itemCode }) => ({
            companyId,
            purchaseReceiptName,
            purchaseReceiptIsBackfill,
            itemCode,
          })),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to approve margin items");
      }
      await loadMarginApproval();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Failed to approve margin items");
    } finally {
      setBusyKey(null);
    }
  }

  async function rejectMarginItem(row: MarginApprovalRow) {
    const key = `margin-reject:${row.purchaseReceiptName}`;
    setBusyKey(key);
    try {
      const res = await fetch("/api/admin/purchasing/grn/margin-approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reject",
          items: [{
            companyId: row.companyId,
            purchaseReceiptName: row.purchaseReceiptName,
            purchaseReceiptIsBackfill: row.purchaseReceiptIsBackfill,
            itemCode: row.itemCode,
          }],
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to reject margin approval");
      }
      notify.success("Valuation rejected and returned to pending");
      await Promise.all([loadMarginApproval(), loadData()]);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Failed to reject margin approval");
    } finally {
      setBusyKey(null);
    }
  }

  useEffect(() => {
    setStageFilter((current) => {
      const allowedStages: GrnActionStage[] = [
        ...(usesVaultValuationFlow && permissions.canViewHandover ? (["handover"] as const) : []),
        ...(permissions.canViewValued ? (["valued"] as const) : []),
        ...((permissions.canViewReceived || permissions.canViewPaymentApproval) ? (["received"] as const) : []),
      ];
      if (allowedStages.length === 0 || allowedStages.includes(current.stage)) return current;
      return { stage: allowedStages[0], status: usesVaultValuationFlow ? "pending" : allowedStages[0] === "received" ? "pending" : "pricing_review" };
    });
  }, [permissions.canViewHandover, permissions.canViewPaymentApproval, permissions.canViewReceived, permissions.canViewValued]);

  const activePurchaseReceipts = useMemo(
    () => data.purchaseReceipts.filter((row) => !row.isCancelled),
    [data.purchaseReceipts],
  );

  const marginCompanies = useMemo(
    () => [...new Set(marginApprovalRows.map((row) => row.company))].sort((a, b) => a.localeCompare(b)),
    [marginApprovalRows],
  );
  const marginSuppliers = useMemo(
    () => [...new Set(marginApprovalRows.map((row) => row.supplier))].sort((a, b) => a.localeCompare(b)),
    [marginApprovalRows],
  );
  const filteredMarginApprovalRows = useMemo(
    () => marginApprovalRows.filter(
      (row) =>
        (marginCompanyFilter === "all" || row.company === marginCompanyFilter) &&
        (marginSupplierFilter === "all" || row.supplier === marginSupplierFilter),
    ),
    [marginApprovalRows, marginCompanyFilter, marginSupplierFilter],
  );
  const marginApprovalGroups = useMemo(() => {
    const suppliers = new Map<string, Map<string, MarginApprovalRow[]>>();
    for (const row of filteredMarginApprovalRows) {
      const skus = suppliers.get(row.supplier) ?? new Map<string, MarginApprovalRow[]>();
      const entries = skus.get(row.itemCode) ?? [];
      entries.push(row);
      skus.set(row.itemCode, entries);
      suppliers.set(row.supplier, skus);
    }
    return [...suppliers.entries()].map(([supplier, skus]) => ({
      supplier,
      skus: [...skus.entries()].map(([itemCode, rows]) => ({
        itemCode,
        rows: rows.sort((a, b) => a.company.localeCompare(b.company) || a.purchaseReceiptName.localeCompare(b.purchaseReceiptName)),
      })),
    }));
  }, [filteredMarginApprovalRows]);

  const intercompanySupplierPrefixes = useMemo(
    () =>
      data.intercompanySuppliers
        .map((row) => ({
          locationId: row.id,
          supplier: row.supplier,
          key: row.supplier.trim().toLowerCase(),
        }))
        .filter((row) => row.key.length > 0),
    [data.intercompanySuppliers],
  );
  const intercompanySupplierRuleForSupplier = useCallback(
    (supplier: string | null | undefined, supplierName?: string | null) => {
      const values = [supplier, supplierName]
        .map((value) => value?.trim().toLowerCase() ?? "")
        .filter(Boolean);
      return intercompanySupplierPrefixes.find((row) => values.some((value) => value.includes(row.key))) ?? null;
    },
    [intercompanySupplierPrefixes],
  );

  const activeIntercompanyPurchaseReceipts = useMemo(
    () =>
      activePurchaseReceipts.filter(
        (row) =>
          !row.adjustmentNo &&
          intercompanySupplierPrefixes.some((rule) => rule.locationId === row.companyLocationId),
      ),
    [activePurchaseReceipts, intercompanySupplierPrefixes],
  );

  const purchaseReceiptByKey = useMemo(
    () => new Map(data.purchaseReceipts.map((row) => [`${row.companyId}:${row.name}`, row])),
    [data.purchaseReceipts],
  );

  const purchaseReceiptOptionsForSsr = useCallback(
    (row: SupplierStockReturnRow) => {
      const rule = intercompanySupplierRuleForSupplier(row.supplier, row.supplierName);
      if (!rule) return [];
      const options = activeIntercompanyPurchaseReceipts.filter(
        (receipt) => receipt.companyLocationId === rule.locationId,
      );
      const linkedNames = new Set(row.purchaseReceiptNames);
      const availableOptions = options.filter((receipt) => !linkedNames.has(receipt.name));
      if (row.matchReviewStatus !== "conflict" || row.conflictMatches.length === 0) return availableOptions;
      const optionByKey = new Map(availableOptions.map((receipt) => [`${receipt.companyId}:${receipt.name}`, receipt]));
      for (const match of row.conflictMatches) {
        const receipt = purchaseReceiptByKey.get(`${match.companyId}:${match.name}`);
        if (receipt) optionByKey.set(`${receipt.companyId}:${receipt.name}`, receipt);
      }
      return [...optionByKey.values()].sort((a, b) => a.name.localeCompare(b.name));
    },
    [activeIntercompanyPurchaseReceipts, intercompanySupplierRuleForSupplier, purchaseReceiptByKey],
  );

  const supplierStockReturnOptionsForPr = useCallback(
    (row: PurchaseReceiptRow) => {
      const linkedNames = new Set(row.adjustmentNos);
      return data.supplierStockReturns
        .filter(
          (stockReturn) =>
            stockReturn.docstatus === 1 &&
            !stockReturn.isCancelled &&
            stockReturn.companyId === row.companyId &&
            !linkedNames.has(stockReturn.name) &&
            Boolean(intercompanySupplierRuleForSupplier(stockReturn.supplier, stockReturn.supplierName)) &&
            (stockReturn.matchRecommendation?.percentage ?? 0) < 100,
        )
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    [data.supplierStockReturns, intercompanySupplierRuleForSupplier],
  );

  const purchaseReceiptByName = useMemo(
    () => new Map(data.purchaseReceipts.map((row) => [row.name, row])),
    [data.purchaseReceipts],
  );

  const supplierStockReturnByName = useMemo(
    () => new Map(data.supplierStockReturns.map((row) => [row.name, row])),
    [data.supplierStockReturns],
  );

  const linkedStockReturnsForPr = useCallback(
    (row: PurchaseReceiptRow) =>
      row.adjustmentNos
        .map((name) => supplierStockReturnByName.get(name) ?? null)
        .filter(
          (stockReturn): stockReturn is SupplierStockReturnRow =>
            stockReturn !== null && stockReturn.companyId === row.companyId,
        ),
    [supplierStockReturnByName],
  );

  const linkedPurchaseReceiptsForPr = useCallback(
    (row: PurchaseReceiptRow) => {
      const names = new Set([row.name]);
      for (const stockReturn of linkedStockReturnsForPr(row)) {
        for (const name of stockReturn.purchaseReceiptNames) names.add(name);
      }
      return [...names]
        .map((name) => purchaseReceiptByKey.get(`${row.companyId}:${name}`) ?? purchaseReceiptByName.get(name) ?? null)
        .filter((receipt): receipt is PurchaseReceiptRow => Boolean(receipt));
    },
    [linkedStockReturnsForPr, purchaseReceiptByKey, purchaseReceiptByName],
  );

  const priceTallyRowsForPr = useCallback(
    (row: PurchaseReceiptRow) =>
      buildPriceTallyRows(linkedStockReturnsForPr(row), linkedPurchaseReceiptsForPr(row)),
    [linkedPurchaseReceiptsForPr, linkedStockReturnsForPr],
  );

  const hasPriceMismatchForPr = useCallback(
    (row: PurchaseReceiptRow) => priceTallyRowsForPr(row).some((priceRow) => priceRow.issue),
    [priceTallyRowsForPr],
  );

  const priceIssueCountForPr = useCallback(
    (row: PurchaseReceiptRow) => priceTallyRowsForPr(row).filter((priceRow) => priceRow.issue).length,
    [priceTallyRowsForPr],
  );



  const selectedPrStockReturns = selectedPr ? linkedStockReturnsForPr(selectedPr) : [];
  const selectedPrStockReturn = selectedPrStockReturns[0] ?? null;
  const selectedPrLinkedPurchaseReceipts = selectedPr ? linkedPurchaseReceiptsForPr(selectedPr) : [];
  const selectedPrMatchRows = selectedPr
    ? buildItemMatchRows(selectedPrLinkedPurchaseReceipts, selectedPrStockReturns)
    : [];
  const selectedPrPriceRows = selectedPr && selectedPrStockReturns.length > 0
    ? buildPriceTallyRows(selectedPrStockReturns, selectedPrLinkedPurchaseReceipts)
    : [];

  const selectedSsrPurchaseReceipt = selectedSsr?.purchaseReceiptName
    ? purchaseReceiptByName.get(selectedSsr.purchaseReceiptName) ?? null
    : null;
  const selectedSsrLinkedPurchaseReceipts = selectedSsr
    ? selectedSsr.purchaseReceiptNames
      .map((name) => purchaseReceiptByName.get(name) ?? null)
      .filter((receipt): receipt is PurchaseReceiptRow => Boolean(receipt))
    : [];

  const selectedSsrKey = selectedSsr ? `${selectedSsr.companyId}:${selectedSsr.name}` : "";
  const selectedSsrPickerValue = selectedSsrKey ? selectedPrBySsr[selectedSsrKey] ?? "" : "";
  const selectedSsrPickerPurchaseReceipt = selectedSsrPickerValue
    ? purchaseReceiptByKey.get(selectedSsrPickerValue) ?? purchaseReceiptByName.get(selectedSsrPickerValue) ?? null
    : null;
  const selectedSsrSuggestedPurchaseReceipt = selectedSsr?.matchRecommendation
    ? purchaseReceiptByKey.get(`${selectedSsr.matchRecommendation.companyId}:${selectedSsr.matchRecommendation.name}`) ?? null
    : null;
  const selectedSsrComparisonPurchaseReceipts = selectedSsrLinkedPurchaseReceipts.length > 0
    ? selectedSsrLinkedPurchaseReceipts
    : [selectedSsrPurchaseReceipt ?? selectedSsrPickerPurchaseReceipt ?? selectedSsrSuggestedPurchaseReceipt].filter(
        (receipt): receipt is PurchaseReceiptRow => Boolean(receipt),
      );
  const selectedSsrComparisonPurchaseReceipt = selectedSsrComparisonPurchaseReceipts[0] ?? null;
  const selectedSsrMatchRows = selectedSsrComparisonPurchaseReceipts.length > 0
    ? buildItemMatchRows(selectedSsrComparisonPurchaseReceipts, selectedSsr)
    : [];

  const selectedSsrPriceRows = selectedSsr
    ? buildPriceTallyRows(selectedSsr, selectedSsrComparisonPurchaseReceipts)
    : [];

  const allowedStageFilters = useMemo(
    () =>
      [
        usesVaultValuationFlow && permissions.canViewHandover ? { key: "handover" as const, label: "Handover marking" } : null,
        permissions.canViewValued ? { key: "valued" as const, label: usesVaultValuationFlow ? "Valued marking" : "Pricing review" } : null,
        (permissions.canViewReceived || permissions.canViewPaymentApproval)
          ? { key: "received" as const, label: usesVaultValuationFlow ? "GRN received" : "Payment" }
          : null,
      ].filter((row): row is { key: GrnActionStage; label: string } => Boolean(row)),
    [permissions.canViewHandover, permissions.canViewPaymentApproval, permissions.canViewReceived, permissions.canViewValued],
  );
  const visibleStageColumnCount =
    (usesVaultValuationFlow && permissions.canViewHandover ? 1 : 0) +
    (usesVaultValuationFlow && permissions.canViewValued ? 1 : 0) +
    (permissions.canViewReceived ? 1 : 0);
  const prTableColumnCount = 8 + visibleStageColumnCount + (permissions.canViewStorage ? 1 : 0);
  const isFinanceStage = stageFilter.stage === "received";
  const companyOptions = useMemo(
    () => [...new Map(data.purchaseReceipts.map((row) => [row.companyName, row.companyName])).entries()]
      .sort((a, b) => a[1].localeCompare(b[1])),
    [data.purchaseReceipts],
  );

  const rowRequiresPricingReview = useCallback(
    (row: PurchaseReceiptRow) => !usesVaultValuationFlow && !row.isIntercompanySupplier && row.requiresValuationConfirmation,
    [],
  );

  const rowBelongsToStage = useCallback((row: PurchaseReceiptRow, stage: GrnActionStage) => {
    if (row.isCancelled) return false;
    if (stage === "handover") return true;
    if (stage === "valued" && !usesVaultValuationFlow) return true;
    if (stage === "valued") return Boolean(row.valuedAt || (row.handoverAt && (usesVaultValuationFlow ? row.handoverReceivedAt : true)));
    return valuationComplete(row);
  }, []);

  const rowCompletedForStage = useCallback((row: PurchaseReceiptRow, stage: GrnActionStage) => {
    if (stage === "handover") return Boolean(row.handoverAt);
    if (stage === "valued") return usesVaultValuationFlow ? Boolean(row.valuedAt) : getCosmoGrnReviewStatus(row, row.isIntercompanySupplier) === "completed";
    return grnReady(row);
  }, []);

  const rowNeedsValuingVerification = useCallback((row: PurchaseReceiptRow) => {
    return !row.isCancelled && (usesVaultValuationFlow
      ? Boolean(row.handoverAt) && !row.handoverReceivedAt && !row.valuedAt
      : rowRequiresPricingReview(row) && !row.valuationConfirmedAt);
  }, [rowRequiresPricingReview]);

  const rowNeedsVerification = useCallback((row: PurchaseReceiptRow, stage: GrnActionStage) => {
    if (row.isCancelled) return false;
    if (stage === "handover") return Boolean(row.notReceivedAt) && !row.handoverAt;
    if (stage === "valued") return usesVaultValuationFlow && rowNeedsValuingVerification(row);
    return false;
  }, [rowNeedsValuingVerification]);

  const rowNotReceivedByValuing = useCallback(
    (row: PurchaseReceiptRow) => !row.isCancelled && Boolean(row.handoverAt) && !row.handoverReceivedAt && !row.valuedAt,
    [],
  );

  const rowMissingIntercompanySsr = useCallback(
    (row: PurchaseReceiptRow) => {
      return (
        !row.isCancelled &&
        Boolean(intercompanySupplierRuleForSupplier(row.supplier, row.supplierName)) &&
        !row.adjustmentNo
      );
    },
    [intercompanySupplierRuleForSupplier],
  );

  const rowHasVisibleIssue = useCallback(
    (row: PurchaseReceiptRow) =>
      !row.isCancelled &&
      (itemIssueCount(row) > 0 || hasPriceMismatchForPr(row) || rowMissingIntercompanySsr(row)),
    [hasPriceMismatchForPr, rowMissingIntercompanySsr],
  );

  const rowMismatchedForStage = useCallback((row: PurchaseReceiptRow, stage: GrnActionStage) => {
    if (stage === "handover") return row.tallyStatus === "issue" || rowMissingIntercompanySsr(row);
    if (stage === "valued") return hasPriceMismatchForPr(row);
    return false;
  }, [hasPriceMismatchForPr, rowMissingIntercompanySsr]);

  const stageCardCounts = useMemo(
    () =>
      Object.fromEntries(
        allowedStageFilters.map(({ key }) => {
          const rows = data.purchaseReceipts.filter(
            (row) => (companyFilter === "all" || row.companyName === companyFilter) && rowBelongsToStage(row, key),
          );
          const completed = rows.filter((row) => rowCompletedForStage(row, key)).length;
          const mismatch = rows.filter((row) => rowMismatchedForStage(row, key)).length;
          const verify = data.purchaseReceipts.filter(
            (row) => (companyFilter === "all" || row.companyName === companyFilter) && rowNeedsVerification(row, key),
          ).length;
          const notReceived = data.purchaseReceipts.filter(
            (row) => (companyFilter === "all" || row.companyName === companyFilter) &&
              key === "handover" && rowNotReceivedByValuing(row),
          ).length;
          const paymentRows = rows.filter(grnReady);
          return [
            key,
            {
              all: rows.length,
              pending: rows.length - completed,
              completed,
              value: key === "valued" ? rows.filter((row) => !row.valuedAt).length : 0,
              pricing_review: key === "valued" && !usesVaultValuationFlow
                ? rows.filter((row) => getCosmoGrnReviewStatus(row, row.isIntercompanySupplier) === "pricing_review").length
                : 0,
              issues: key === "valued" ? data.purchaseReceipts.filter((row) =>
                (companyFilter === "all" || row.companyName === companyFilter) && rowHasVisibleIssue(row),
              ).length : 0,
              mismatch,
              verify,
              not_received: notReceived,
              payment_pending: paymentRows.filter((row) => !row.paymentApprovedAt && (usesVaultValuationFlow || !row.paymentPaidAt)).length,
              paid: paymentRows.filter((row) => Boolean(row.paymentPaidAt && !row.paymentApprovedAt)).length,
              payment_approved: paymentRows.filter((row) => Boolean(row.paymentApprovedAt)).length,
            },
          ];
        }),
      ) as Record<GrnActionStage, Record<GrnStageStatusFilter, number>>,
    [allowedStageFilters, companyFilter, data.purchaseReceipts, rowBelongsToStage, rowCompletedForStage, rowHasVisibleIssue, rowMismatchedForStage, rowNeedsVerification, rowNotReceivedByValuing],
  );

  const filteredPrs = useMemo(() => {
    const term = search.trim().toLowerCase();
    return data.purchaseReceipts.filter((row) => {
      if (companyFilter !== "all" && row.companyName !== companyFilter) return false;
      if (term) {
        const matchesSearch = [row.name, row.adjustmentNo, row.supplier, row.supplierName, row.grnBy, row.companyName]
          .filter(Boolean)
          .some((value) => value!.toLowerCase().includes(term));
        if (!matchesSearch) return false;
        if (!(stageFilter.stage === "valued" && stageFilter.status === "issues")) return !row.isCancelled;
      }
      const matchesStage =
        allowedStageFilters.length === 0
          ? !row.isCancelled
          : stageFilter.status === "not_received"
            ? stageFilter.stage === "handover" && rowNotReceivedByValuing(row)
          : stageFilter.status === "verify"
            ? rowNeedsVerification(row, stageFilter.stage)
          : stageFilter.status === "payment_pending"
            ? stageFilter.stage === "received" && grnReady(row) && !(usesVaultValuationFlow ? row.paymentApprovedAt : row.paymentPaidAt || row.paymentApprovedAt)
          : stageFilter.status === "paid"
            ? stageFilter.stage === "received" && grnReady(row) && Boolean(row.paymentPaidAt) && !row.paymentApprovedAt
          : stageFilter.status === "payment_approved"
            ? stageFilter.stage === "received" && grnReady(row) && Boolean(row.paymentApprovedAt)
          : stageFilter.stage === "valued" && stageFilter.status === "value"
            ? rowBelongsToStage(row, "valued") && !row.valuedAt
          : stageFilter.stage === "valued" && stageFilter.status === "pricing_review"
            ? rowBelongsToStage(row, "valued") && !usesVaultValuationFlow && getCosmoGrnReviewStatus(row, row.isIntercompanySupplier) === "pricing_review"
          : stageFilter.stage === "valued" && stageFilter.status === "issues"
            ? rowHasVisibleIssue(row)
            : rowBelongsToStage(row, stageFilter.stage) &&
        (stageFilter.status === "all" ||
          (stageFilter.status === "pending" && !rowCompletedForStage(row, stageFilter.stage)) ||
          (stageFilter.status === "completed" && rowCompletedForStage(row, stageFilter.stage) && (stageFilter.stage !== "valued" || usesVaultValuationFlow || valuationComplete(row))) ||
          (stageFilter.status === "mismatch" && rowMismatchedForStage(row, stageFilter.stage)));
      return matchesStage;
    });
  }, [allowedStageFilters.length, companyFilter, data.purchaseReceipts, rowBelongsToStage, rowCompletedForStage, rowHasVisibleIssue, rowMismatchedForStage, rowNeedsVerification, rowNotReceivedByValuing, search, stageFilter.stage, stageFilter.status]);

  const fieldForStage = useCallback((stage: GrnActionStage): "handoverAt" | "valuedAt" | "receivedAt" => {
    if (stage === "handover") return "handoverAt";
    if (stage === "valued") return "valuedAt";
    return "receivedAt";
  }, []);

  const isVerificationBulk = usesVaultValuationFlow && stageFilter.stage === "valued" && stageFilter.status === "verify";
  const isConfirmationBulk = !usesVaultValuationFlow && stageFilter.stage === "valued" && stageFilter.status === "pricing_review";
  const isPaymentPendingBulk = stageFilter.stage === "received" && (usesVaultValuationFlow ? stageFilter.status === "payment_pending" : stageFilter.status === "paid");

  const canBulkMarkRow = useCallback(
    (row: PurchaseReceiptRow) => {
      if (row.isCancelled) return false;
      if (isPaymentPendingBulk) {
        return permissions.canMarkPaymentApproval && grnReady(row) && !row.paymentApprovedAt && (usesVaultValuationFlow || Boolean(row.paymentPaidAt));
      }
      if (isConfirmationBulk) {
        return permissions.canMarkValued && rowRequiresPricingReview(row) && !row.valuationConfirmedAt;
      }
      if (!usesVaultValuationFlow) return stageFilter.stage === "received" && permissions.canMarkReceived && !row.receivedAt && valuationComplete(row);
      if (isVerificationBulk) {
        return permissions.canMarkValued && (usesVaultValuationFlow
          ? Boolean(row.handoverAt) && !row.handoverReceivedAt && !row.valuedAt
          : rowRequiresPricingReview(row) && !row.valuationConfirmedAt);
      }
      if (rowCompletedForStage(row, stageFilter.stage)) return false;
      if (stageFilter.stage === "handover") {
        return permissions.canMarkHandover && row.tallyStatus !== "issue" && !rowMissingIntercompanySsr(row);
      }
      if (stageFilter.stage === "valued") {
        return permissions.canMarkValued && Boolean(row.handoverAt) && (!usesVaultValuationFlow || Boolean(row.handoverReceivedAt)) && !hasPriceMismatchForPr(row);
      }
      return permissions.canMarkReceived && Boolean(row.handoverAt) && (!usesVaultValuationFlow || Boolean(row.handoverReceivedAt)) &&
        Boolean(row.valuedAt) && (!rowRequiresPricingReview(row) || Boolean(row.valuationConfirmedAt));
    },
    [
      isVerificationBulk,
      isConfirmationBulk,
      isPaymentPendingBulk,
      permissions.canMarkHandover,
      permissions.canMarkPaymentApproval,
      permissions.canMarkReceived,
      permissions.canMarkValued,
      rowCompletedForStage,
      hasPriceMismatchForPr,
      rowMissingIntercompanySsr,
      rowRequiresPricingReview,
      stageFilter.stage,
    ],
  );

  const bulkMarkablePrs = useMemo(
    () => filteredPrs.filter((row) => canBulkMarkRow(row)),
    [canBulkMarkRow, filteredPrs],
  );
  const bulkActionLabel = isPaymentPendingBulk
    ? "Approve selected"
    : isConfirmationBulk
      ? "Confirm selected"
    : isVerificationBulk ? (usesVaultValuationFlow ? "Mark received" : "Confirm selected") : "Mark all";
  const bulkRowsLabel = isPaymentPendingBulk
    ? "payment-pending row"
    : isConfirmationBulk
      ? "confirmation-pending row"
    : isVerificationBulk ? (usesVaultValuationFlow ? "handovered row" : "valued row") : "clean pending row";
  const bulkBusyKey = isPaymentPendingBulk
    ? "bulk:payment:approve"
    : isConfirmationBulk
      ? "bulk:valuedAt:valuation_confirmed"
    : isVerificationBulk
    ? usesVaultValuationFlow ? "bulk:handoverAt:handover_received" : "bulk:valuedAt:valuation_confirmed"
    : `bulk:${fieldForStage(stageFilter.stage)}:mark`;

  const bulkMarkableKeys = useMemo(
    () => new Set(bulkMarkablePrs.map((row) => `${row.companyId}:${row.name}`)),
    [bulkMarkablePrs],
  );

  const ssrMatchesSearch = useCallback(
    (row: SupplierStockReturnRow) => {
      const term = ssrSearch.trim().toLowerCase();
      if (!term) return true;
      return [row.name, row.supplier, row.supplierName, row.purchaseReceiptName, row.owner, row.companyName, row.matchRecommendation?.name]
        .filter(Boolean)
        .some((value) => value!.toLowerCase().includes(term));
    },
    [ssrSearch],
  );

  const ssrReviewBaseRows = useMemo(
    () =>
      data.supplierStockReturns.filter(
        (row) =>
          row.docstatus === 1 &&
          (!row.purchaseReceiptName || (row.matchRecommendation?.percentage ?? 0) < 100) &&
          (!permissions.canMatchSsr || Boolean(intercompanySupplierRuleForSupplier(row.supplier, row.supplierName))),
      ),
    [data.supplierStockReturns, intercompanySupplierRuleForSupplier, permissions.canMatchSsr],
  );

  const ssrStatusCounts = useMemo(
    () => {
      const counts: Record<SsrStatusFilter, number> = {
        all: ssrReviewBaseRows.length,
        waiting: 0,
        partial: 0,
        conflict: 0,
      };
      for (const row of ssrReviewBaseRows) {
        counts[ssrStatusForFilter(row)] += 1;
      }
      return counts;
    },
    [ssrReviewBaseRows],
  );

  const filteredSsrs = useMemo(
    () =>
      ssrReviewBaseRows.filter(
        (row) =>
          (ssrStatusFilter === "all" || ssrStatusForFilter(row) === ssrStatusFilter) &&
          ssrMatchesSearch(row),
      ),
    [ssrMatchesSearch, ssrReviewBaseRows, ssrStatusFilter],
  );

  const filteredMatchedSsrs = useMemo(
    () =>
      data.supplierStockReturns.filter(
        (row) =>
          ((row.docstatus === 2 && (Boolean(row.purchaseReceiptName) || row.purchaseReceiptNames.length > 0)) ||
            (row.docstatus === 1 && Boolean(row.purchaseReceiptName) &&
              (row.matchRecommendation?.percentage ?? 0) >= 100 &&
              (!permissions.canMatchSsr || Boolean(intercompanySupplierRuleForSupplier(row.supplier, row.supplierName))))) &&
          ssrMatchesSearch(row),
      ),
    [data.supplierStockReturns, intercompanySupplierRuleForSupplier, permissions.canMatchSsr, ssrMatchesSearch],
  );

  const multiLinkSsrs = useMemo(
    () =>
      data.supplierStockReturns.filter(
        (row) =>
          row.docstatus === 1 &&
          (row.matchRecommendation?.percentage ?? 0) < 100 &&
          (!permissions.canMatchSsr || Boolean(intercompanySupplierRuleForSupplier(row.supplier, row.supplierName))) &&
          ssrMatchesSearch(row),
      ),
    [data.supplierStockReturns, intercompanySupplierRuleForSupplier, permissions.canMatchSsr, ssrMatchesSearch],
  );

  const multiLinkPrs = useMemo(() => {
    const term = multipleSsrSearch.trim().toLowerCase();
    return activePurchaseReceipts.filter((row) => {
      if (row.docstatus === 2) return false;
      const hasExistingSsrLink = row.adjustmentNos.length > 0;
      const isIntercompanyPr =
        hasExistingSsrLink ||
        intercompanySupplierPrefixes.some((rule) => rule.locationId === row.companyLocationId);
      if (!isIntercompanyPr) return false;
      const hasCleanFullTally = row.tallyStatus === "matched" && (row.tallyPercentage ?? 0) >= 100;
      if (hasCleanFullTally) return false;
      if (!term) return true;
      return [row.name, row.supplier, row.supplierName, row.companyName, ...row.adjustmentNos]
        .filter(Boolean)
        .some((value) => value!.toLowerCase().includes(term));
    });
  }, [activePurchaseReceipts, intercompanySupplierPrefixes, multipleSsrSearch]);

  const prPageCount = Math.max(1, Math.ceil(filteredPrs.length / prPageSize));
  const ssrPageCount = Math.max(1, Math.ceil(filteredSsrs.length / ssrPageSize));
  const paginatedPrs = useMemo(
    () => filteredPrs.slice((prPage - 1) * prPageSize, prPage * prPageSize),
    [filteredPrs, prPage, prPageSize],
  );
  const paginatedSsrs = useMemo(
    () => filteredSsrs.slice((ssrPage - 1) * ssrPageSize, ssrPage * ssrPageSize),
    [filteredSsrs, ssrPage, ssrPageSize],
  );

  useEffect(() => {
    setPrPage(1);
  }, [companyFilter, search, stageFilter.stage, stageFilter.status, dateRange.from, dateRange.to, prPageSize]);

  useEffect(() => {
    setSsrPage(1);
  }, [ssrSearch, ssrStatusFilter, dateRange.from, dateRange.to, ssrPageSize]);

  useEffect(() => {
    if (prPage > prPageCount) setPrPage(prPageCount);
  }, [prPage, prPageCount]);

  useEffect(() => {
    if (ssrPage > ssrPageCount) setSsrPage(ssrPageCount);
  }, [ssrPage, ssrPageCount]);

  useEffect(() => {
    setSelectedBulkPrKeys((current) => {
      const next = new Set([...current].filter((key) => bulkMarkableKeys.has(key)));
      return next.size === current.size ? current : next;
    });
  }, [bulkMarkableKeys]);

  function openPurchaseReceipt(row: PurchaseReceiptRow, focus: PrDialogFocus = null) {
    setSelectedPrFocus(focus);
    setSelectedPr(row);
  }

  function focusForCurrentMismatchFilter(row: PurchaseReceiptRow): PrDialogFocus {
    if (stageFilter.status !== "mismatch") return null;
    if (stageFilter.stage === "handover" && row.tallyStatus === "issue") return "item-mismatch";
    if (stageFilter.stage === "handover" && rowMissingIntercompanySsr(row)) return "missing-ssr";
    if (stageFilter.stage === "valued" && hasPriceMismatchForPr(row)) return "price-mismatch";
    return null;
  }

  async function mark(
    row: PurchaseReceiptRow,
    field: "handoverAt" | "valuedAt" | "receivedAt",
    action: "mark" | "revert" | "not_received" | "handover_received" | "valuation_confirmed" | "valuation_unconfirmed" = "mark",
    purchaseInvoiceName?: string,
  ) {
    const key = `${row.companyId}:${row.name}:${field}:${action}`;
    setBusyKey(key);
    try {
      const res = await fetch(
        `/api/admin/purchasing/grn/purchase-receipts/${encodeURIComponent(row.name)}/mark`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ field, action, companyId: row.companyId, isBackfill: row.isBackfill, purchaseInvoiceName }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(
          body.error ||
            (action === "revert"
              ? "Failed to revert GRN row"
              : action === "not_received"
                ? "Failed to mark GRN row as not received"
                : "Failed to mark GRN row"),
        );
      }
      await loadData();
    } catch (error) {
      notify.error(
        error instanceof Error
          ? error.message
          : action === "revert"
            ? "Failed to revert GRN row"
            : action === "not_received"
              ? "Failed to mark GRN row as not received"
              : "Failed to mark GRN row",
      );
      if (action === "valuation_confirmed") await loadData();
    } finally {
      setBusyKey(null);
    }
  }

  async function updatePayment(row: PurchaseReceiptRow, action: "approve" | "paid") {
    const key = action === "approve" ? `payment:${row.companyId}:${row.name}` : `payment-paid:${row.companyId}:${row.name}`;
    setBusyKey(key);
    try {
      const res = await fetch("/api/admin/purchasing/grn/payment-approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: row.companyId,
          purchaseReceiptName: row.name,
          purchaseReceiptIsBackfill: row.isBackfill,
          action,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Failed to ${action === "approve" ? "approve payment" : "mark payment paid"}`);
      }
      notify.success(action === "approve" ? "Payment approved" : "Payment marked paid");
      await loadData();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : `Failed to ${action === "approve" ? "approve payment" : "mark payment paid"}`);
    } finally {
      setBusyKey(null);
    }
  }

  async function markSelectedRows() {
    const rows = bulkMarkablePrs.filter((row) => selectedBulkPrKeys.has(`${row.companyId}:${row.name}`));
    if (rows.length === 0) {
      notify.error("Select at least one clean pending row first");
      return;
    }
    const field = isVerificationBulk || isConfirmationBulk
      ? usesVaultValuationFlow ? "handoverAt" : "valuedAt"
      : fieldForStage(stageFilter.stage);
    const action = isVerificationBulk || isConfirmationBulk
      ? usesVaultValuationFlow ? "handover_received" : "valuation_confirmed"
      : "mark";
    const bulkKey = isPaymentPendingBulk ? "bulk:payment:approve" : `bulk:${field}:${action}`;
    setBusyKey(bulkKey);
    try {
      const sendRow = (row: PurchaseReceiptRow) =>
          isPaymentPendingBulk
            ? fetch("/api/admin/purchasing/grn/payment-approval", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  companyId: row.companyId,
                  purchaseReceiptName: row.name,
                  purchaseReceiptIsBackfill: row.isBackfill,
                  action: "approve",
                }),
              })
            : fetch(`/api/admin/purchasing/grn/purchase-receipts/${encodeURIComponent(row.name)}/mark`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ field, action, companyId: row.companyId, isBackfill: row.isBackfill }),
              });
      const failures: { name: string; error: string }[] = [];
      if (isConfirmationBulk) {
        // Each GRN can have its own draft PIs. Submit them independently and keep going after a failure.
        for (const row of rows) {
          try {
            const response = await sendRow(row);
            if (!response.ok) {
              const body = await response.json().catch(() => ({}));
              failures.push({ name: row.name, error: body.error || `HTTP ${response.status}` });
            }
          } catch (error) {
            failures.push({ name: row.name, error: error instanceof Error ? error.message : String(error) });
          }
        }
      } else {
        const results = await Promise.allSettled(rows.map(sendRow));
        for (const [index, result] of results.entries()) {
          if (result.status === "rejected") {
            failures.push({ name: rows[index]!.name, error: String(result.reason) });
          } else if (!result.value.ok) {
            failures.push({ name: rows[index]!.name, error: `HTTP ${result.value.status}` });
          }
        }
      }
      const failed = failures.length;
      if (failed > 0) {
        notify.error(`${failed} row${failed === 1 ? "" : "s"} could not be marked: ${failures.slice(0, 2).map((failure) => `${failure.name}: ${failure.error}`).join("; ")}`);
      } else if (isPaymentPendingBulk) {
        notify.success(`${rows.length} payment${rows.length === 1 ? "" : "s"} approved`);
      } else if (isConfirmationBulk || isVerificationBulk) {
        notify.success(`${rows.length} row${rows.length === 1 ? "" : "s"} ${usesVaultValuationFlow ? "marked received" : "confirmed"}`);
      }
      setSelectedBulkPrKeys(new Set(failures.map((failure) => `${rows.find((row) => row.name === failure.name)!.companyId}:${failure.name}`)));
      await loadData();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Failed to mark selected rows");
    } finally {
      setBusyKey(null);
    }
  }

  async function linkSsr(row: SupplierStockReturnRow) {
    if (!permissions.canMatchSsr) {
      notify.error("You do not have permission to match SSRs");
      return;
    }
    const key = `${row.companyId}:${row.name}`;
    const selectedPrKey = selectedPrBySsr[key] || "";
    const separatorIndex = selectedPrKey.indexOf(":");
    const purchaseReceiptCompanyId = separatorIndex >= 0 ? selectedPrKey.slice(0, separatorIndex) : undefined;
    const purchaseReceiptName = separatorIndex >= 0 ? selectedPrKey.slice(separatorIndex + 1) : selectedPrKey || null;
    setBusyKey(`link:${key}`);
    try {
      const res = await fetch(
        `/api/admin/purchasing/grn/supplier-stock-returns/${encodeURIComponent(row.name)}/link`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ purchaseReceiptName, companyId: row.companyId, purchaseReceiptCompanyId }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to link SSR");
      }
      await loadData();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Failed to link SSR");
    } finally {
      setBusyKey(null);
    }
  }

  async function appendSsrPurchaseReceipt(row: SupplierStockReturnRow) {
    if (!permissions.canMatchSsr) {
      notify.error("You do not have permission to match SSRs");
      return;
    }
    const key = `${row.companyId}:${row.name}`;
    const selectedPrKey = additionalPrBySsr[key] || "";
    const separatorIndex = selectedPrKey.indexOf(":");
    const purchaseReceiptCompanyId = separatorIndex >= 0 ? selectedPrKey.slice(0, separatorIndex) : undefined;
    const purchaseReceiptName = separatorIndex >= 0 ? selectedPrKey.slice(separatorIndex + 1) : selectedPrKey;
    if (!purchaseReceiptName) {
      notify.error("Select another purchase receipt first");
      return;
    }
    setBusyKey(`append-link:${key}`);
    try {
      const res = await fetch(
        `/api/admin/purchasing/grn/supplier-stock-returns/${encodeURIComponent(row.name)}/link`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "append",
            purchaseReceiptName,
            companyId: row.companyId,
            purchaseReceiptCompanyId,
          }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to add purchase receipt link");
      }
      setAdditionalPrBySsr((previous) => {
        const next = { ...previous };
        delete next[key];
        return next;
      });
      await loadData();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Failed to add purchase receipt link");
    } finally {
      setBusyKey(null);
    }
  }

  async function removeSsrPurchaseReceipt(row: SupplierStockReturnRow, purchaseReceiptName: string) {
    if (!permissions.canMatchSsr) {
      notify.error("You do not have permission to match SSRs");
      return;
    }
    const purchaseReceipt = data.purchaseReceipts.find((candidate) => candidate.name === purchaseReceiptName);
    if (!purchaseReceipt) {
      notify.error("Purchase receipt not found in the current data range");
      return;
    }
    const key = `${row.companyId}:${row.name}`;
    setBusyKey(`remove-link:${key}:${purchaseReceiptName}`);
    try {
      const res = await fetch(
        `/api/admin/purchasing/grn/supplier-stock-returns/${encodeURIComponent(row.name)}/link`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "remove",
            purchaseReceiptName,
            companyId: row.companyId,
            purchaseReceiptCompanyId: purchaseReceipt.companyId,
          }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to remove purchase receipt link");
      }
      await loadData();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Failed to remove purchase receipt link");
    } finally {
      setBusyKey(null);
    }
  }

  async function appendPrSupplierStockReturn(row: PurchaseReceiptRow) {
    if (!permissions.canMatchSsr) {
      notify.error("You do not have permission to match SSRs");
      return;
    }
    const key = `${row.companyId}:${row.name}`;
    const selectedSsrKey = additionalSsrByPr[key] || "";
    const separatorIndex = selectedSsrKey.indexOf(":");
    const stockReturnCompanyId = separatorIndex >= 0 ? selectedSsrKey.slice(0, separatorIndex) : undefined;
    const stockReturnName = separatorIndex >= 0 ? selectedSsrKey.slice(separatorIndex + 1) : selectedSsrKey;
    if (!stockReturnName || !stockReturnCompanyId) {
      notify.error("Select another supplier stock return first");
      return;
    }
    setBusyKey(`append-ssr-link:${key}`);
    try {
      const res = await fetch(
        `/api/admin/purchasing/grn/supplier-stock-returns/${encodeURIComponent(stockReturnName)}/link`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "append",
            purchaseReceiptName: row.name,
            companyId: stockReturnCompanyId,
            purchaseReceiptCompanyId: row.companyId,
          }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to add supplier stock return link");
      }
      setAdditionalSsrByPr((previous) => {
        const next = { ...previous };
        delete next[key];
        return next;
      });
      await loadData();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Failed to add supplier stock return link");
    } finally {
      setBusyKey(null);
    }
  }

  async function removePrSupplierStockReturn(row: PurchaseReceiptRow, stockReturnName: string) {
    if (!permissions.canMatchSsr) {
      notify.error("You do not have permission to match SSRs");
      return;
    }
    const stockReturn = data.supplierStockReturns.find(
      (candidate) => candidate.companyId === row.companyId && candidate.name === stockReturnName,
    );
    if (!stockReturn) {
      notify.error("Supplier stock return not found in the current data range");
      return;
    }
    const key = `${row.companyId}:${row.name}`;
    setBusyKey(`remove-ssr-link:${key}:${stockReturnName}`);
    try {
      const res = await fetch(
        `/api/admin/purchasing/grn/supplier-stock-returns/${encodeURIComponent(stockReturnName)}/link`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "remove",
            purchaseReceiptName: row.name,
            companyId: stockReturn.companyId,
            purchaseReceiptCompanyId: row.companyId,
          }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to remove supplier stock return link");
      }
      await loadData();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Failed to remove supplier stock return link");
    } finally {
      setBusyKey(null);
    }
  }

  async function unlinkSsr(row: SupplierStockReturnRow) {
    if (!permissions.canMatchSsr) {
      notify.error("You do not have permission to match SSRs");
      return;
    }
    const key = `${row.companyId}:${row.name}`;
    setBusyKey(`unlink:${key}`);
    try {
      const res = await fetch(
        `/api/admin/purchasing/grn/supplier-stock-returns/${encodeURIComponent(row.name)}/link`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ purchaseReceiptName: null, companyId: row.companyId }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to unlink SSR");
      }
      setSelectedPrBySsr((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      await loadData();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Failed to unlink SSR");
    } finally {
      setBusyKey(null);
    }
  }

  async function createSpecialLink() {
    if (!permissions.canMatchSsr) {
      notify.error("You do not have permission to match SSRs");
      return;
    }
    const purchaseReceiptName = specialPurchaseReceiptKey.split(":").slice(1).join(":");
    const supplierStockReturnName = specialStockReturnKey.split(":").slice(1).join(":");
    const purchaseReceipt = purchaseReceiptByKey.get(specialPurchaseReceiptKey);
    const stockReturn = data.supplierStockReturns.find((row) => `${row.companyId}:${row.name}` === specialStockReturnKey);
    if (!purchaseReceiptName || !supplierStockReturnName || !purchaseReceipt || !stockReturn || !specialLinkReason.trim()) {
      notify.error("Select a PR, an SSR, and enter the reason for this special link");
      return;
    }
    setBusyKey("special-link");
    try {
      const res = await fetch("/api/admin/purchasing/grn/special-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purchaseReceiptName, purchaseReceiptIsBackfill: purchaseReceipt.isBackfill, supplierStockReturnName, supplierStockReturnIsBackfill: stockReturn.isBackfill, reason: specialLinkReason.trim() }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to save special link");
      }
      setSpecialPurchaseReceiptKey("");
      setSpecialStockReturnKey("");
      setSpecialLinkReason("");
      notify.success("Special link saved");
      await loadData();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Failed to save special link");
    } finally {
      setBusyKey(null);
    }
  }

  function downloadGrnExport(format: "xlsx" | "pdf") {
    const params = new URLSearchParams({ format });
    if (dateRange.from) params.set("from", dateRange.from);
    if (dateRange.to) params.set("to", dateRange.to);
    window.location.href = `/api/admin/purchasing/grn/export?${params.toString()}`;
  }

  function downloadIntercompanyReport() {
    const params = new URLSearchParams();
    if (dateRange.from) params.set("from", dateRange.from);
    if (dateRange.to) params.set("to", dateRange.to);
    window.location.href = `/api/admin/purchasing/grn/intercompany-export?${params.toString()}`;
  }

  async function uploadStorageDocument(folderId: string, file: File, key: string) {
    const send = async (mode?: "replace" | "keep") => {
      const form = new FormData(); form.set("folderId", folderId); form.set("file", file);
      if (mode) form.set("duplicateMode", mode);
      const response = await fetch("/api/admin/purchasing/grn-storage/files", { method: "POST", body: form });
      const body = await response.json().catch(() => ({})) as { error?: string };
      return { response, body };
    };
    try {
      let result = await send();
      if (result.response.status === 409) {
        if (window.confirm(`${file.name} exists. Replace it?`)) result = await send("replace");
        else if (window.confirm("Keep both files?")) result = await send("keep");
        else return;
      }
      if (!result.response.ok) throw new Error(result.body.error || "Upload failed");
      notify.success(`${file.name} uploaded`);
      setStorageLinks((current) => ({ ...current, [key]: (current[key] || []).map((link) =>
        link.folderId === folderId ? { ...link, fileCount: link.fileCount + 1 } : link) }));
    } catch (cause) {
      notify.error(cause instanceof Error ? cause.message : "Upload failed");
    }
  }

  async function openStoragePreview(folderId: string, document: PurchaseInvoiceRef | SupplierStockReturnRow,
    type: "PI" | "SSR" = "PI") {
    const requestId = ++previewRequestId.current;
    setStoragePreview({ folderId, document, type });
    setPreviewFiles([]);
    setPreviewFileId(null);
    setPreviewError(null);
    setPreviewLoading(true);
    try {
      const response = await fetch(`/api/admin/purchasing/grn-storage/files?folderId=${encodeURIComponent(folderId)}`,
        { cache: "no-store" });
      const body = await response.json() as { files?: Array<{ id: string; displayName: string; mimeType: string; extension: string }>; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not load documents");
      if (requestId !== previewRequestId.current) return;
      const files = body.files || [];
      setPreviewFiles(files);
      setPreviewFileId(files[0]?.id || null);
    } catch (cause) {
      if (requestId === previewRequestId.current) setPreviewError(cause instanceof Error ? cause.message : "Could not load documents");
    } finally {
      if (requestId === previewRequestId.current) setPreviewLoading(false);
    }
  }

  const previewFile = previewFiles.find((file) => file.id === previewFileId);

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">GRN</h1>
          <p className="text-sm text-muted-foreground">
            Purchase receipt handover, valuation, receiving, and supplier stock return matching.
          </p>
        </div>
        <Button variant="outline" onClick={loadData} disabled={loading}>
          {loading ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          Refresh
        </Button>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          className="sm:w-40"
          type="date"
          value={dateRange.from}
          onChange={(event) =>
            setDateRange((current) => ({ ...current, from: event.target.value }))
          }
        />
        <Input
          className="sm:w-40"
          type="date"
          value={dateRange.to}
          onChange={(event) =>
            setDateRange((current) => ({ ...current, to: event.target.value }))
          }
        />

      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-4">
        <TabsList className="h-auto w-full justify-start gap-1 sm:w-fit">
          <TabsTrigger value="grn">GRN table</TabsTrigger>
          {permissions.canViewMarginApproval && <TabsTrigger value="margin">Margin approval</TabsTrigger>}
          <TabsTrigger value="ssr">SSR matcher</TabsTrigger>
          <TabsTrigger value="multi">Multiple PR links</TabsTrigger>
          <TabsTrigger value="multi-ssr">Multiple SSR links</TabsTrigger>
          <TabsTrigger value="special">Special links</TabsTrigger>
          <TabsTrigger value="cancelled">Cancelled records</TabsTrigger>
          <TabsTrigger value="deleted">Deleted records</TabsTrigger>
        </TabsList>

        <TabsContent value="grn" className="space-y-4 rounded-lg border bg-card/60 p-4 md:p-6">
          {allowedStageFilters.length > 0 && (
            <div className="grid gap-3 xl:grid-cols-3">
              {allowedStageFilters.map(({ key, label }) => (
                <div key={key} className="rounded-lg border bg-background/45 p-3">
                  <div className="mb-2 text-sm font-semibold">{label}</div>
                  <div
                    className={
                      key === "received"
                        ? "grid grid-cols-[repeat(auto-fit,minmax(96px,1fr))] gap-2"
                        : "grid grid-cols-[repeat(auto-fit,minmax(104px,1fr))] gap-2"
                    }
                  >
                    {(
                      key === "received"
                        ? (usesVaultValuationFlow
                          ? (["all", "pending", "completed", "payment_pending", "payment_approved"] as const)
                          : (["all", "pending", "completed", "payment_pending", "paid", "payment_approved"] as const))
                        : key === "valued" && !usesVaultValuationFlow
                        ? (["all", "pricing_review", "issues", "completed"] as const)
                      : ([
                          "all",
                          "pending",
                          "completed",
                          "mismatch",
                          ...(key === "valued" && usesVaultValuationFlow ? (["verify"] as const) : []),
                          ...(key === "handover" && usesVaultValuationFlow ? (["not_received"] as const) : []),
                        ] as const)
                    ).map((status) => {
                      const active = stageFilter.stage === key && stageFilter.status === status;
                      return (
                        <button
                          key={status}
                          type="button"
                          className={[
                            "min-w-0 rounded-md border px-3 py-2 text-left transition-colors",
                            active
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-card hover:bg-muted/60",
                          ].join(" ")}
                          onClick={() => setStageFilter({ stage: key, status })}
                        >
                          <div className="truncate text-xs font-medium capitalize text-muted-foreground">
                            {key === "received" && status === "pending" ? "GRN pending" : key === "received" && status === "completed" ? "GRN Received" : status === "not_received"
                              ? "Not received"
                              : status === "pricing_review"
                                ? "Pricing Review"
                                : status === "issues"
                                  ? "Issues"
                              : status === "verify" && key === "valued" && !usesVaultValuationFlow
                                ? "Confirm"
                              : status === "payment_pending"
                                ? "Payment pending"
                                : status === "payment_approved"
                                  ? "Payment approved"
                                  : status}
                          </div>
                          <div className="text-xl font-semibold leading-tight">
                            {stageCardCounts[key]?.[status] ?? 0}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <h2 className="text-lg font-semibold">Purchase receipts</h2>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
              <select
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                value={companyFilter}
                onChange={(event) => setCompanyFilter(event.target.value)}
                aria-label="Filter by company"
              >
                <option value="all">All companies</option>
                {companyOptions.map(([companyName]) => (
                  <option key={companyName} value={companyName}>
                    {companyName}
                  </option>
                ))}
              </select>
              <Input
                className="sm:w-72"
                placeholder="Search PR, adjustment, supplier"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <Button type="button" variant="outline" onClick={() => downloadGrnExport("xlsx")}>
                <FileDown className="size-4" />
                Excel
              </Button>
              <Button type="button" variant="outline" onClick={() => downloadGrnExport("pdf")}>
                <FileDown className="size-4" />
                PDF
              </Button>
              <Button type="button" variant="outline" onClick={downloadIntercompanyReport}>
                <FileDown className="size-4" />
                Export intercompany report
              </Button>
            </div>
          </div>
          {allowedStageFilters.length > 0 && (usesVaultValuationFlow || stageFilter.stage === "received" || isConfirmationBulk || isPaymentPendingBulk) && (
            <div className="flex flex-col gap-2 rounded-lg border bg-background/45 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm text-muted-foreground">
                {selectedBulkPrKeys.size} selected from {bulkMarkablePrs.length} {bulkRowsLabel}{bulkMarkablePrs.length === 1 ? "" : "s"}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={bulkMarkablePrs.length === 0}
                  onClick={() => setSelectedBulkPrKeys(new Set(bulkMarkablePrs.map((row) => `${row.companyId}:${row.name}`)))}
                >
                  Select all
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={selectedBulkPrKeys.size === 0}
                  onClick={() => setSelectedBulkPrKeys(new Set())}
                >
                  Clear
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={selectedBulkPrKeys.size === 0 || busyKey === bulkBusyKey}
                  onClick={markSelectedRows}
                >
                  {busyKey === bulkBusyKey && <Loader2 className="size-4 animate-spin" />}
                  {bulkActionLabel}
                </Button>
              </div>
            </div>
          )}
          <div className="overflow-hidden rounded-lg border bg-background/45">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <input
                    type="checkbox"
                    aria-label={`Select all ${bulkRowsLabel}s`}
                    checked={bulkMarkablePrs.length > 0 && selectedBulkPrKeys.size === bulkMarkablePrs.length}
                    disabled={bulkMarkablePrs.length === 0}
                    onChange={(event) =>
                      setSelectedBulkPrKeys(
                        event.target.checked
                          ? new Set(bulkMarkablePrs.map((row) => `${row.companyId}:${row.name}`))
                          : new Set(),
                      )
                    }
                  />
                </TableHead>
                <TableHead>PR No</TableHead>
                <TableHead className="w-28 whitespace-normal leading-tight">Adjustment<br />No</TableHead>
                <TableHead>GRN Date</TableHead>
                <TableHead>GRN By</TableHead>
                <TableHead>Supplier</TableHead>
                {permissions.canViewStorage && <TableHead>Documents</TableHead>}
                {usesVaultValuationFlow && permissions.canViewHandover && (
                  <TableHead className="w-24 whitespace-normal leading-tight">Handover<br />Date</TableHead>
                )}
                {usesVaultValuationFlow && permissions.canViewValued && <TableHead>Valued</TableHead>}
                <TableHead className="w-20 whitespace-normal leading-tight">PI<br />Prices</TableHead>
                {permissions.canViewReceived && (
                  <TableHead className="w-24 whitespace-normal leading-tight">GRN<br />Received</TableHead>
                )}
                <TableHead>{isFinanceStage ? "Total" : "Tally"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={prTableColumnCount} className="h-24 text-center text-muted-foreground">
                    Loading GRN data...
                  </TableCell>
                </TableRow>
              ) : filteredPrs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={prTableColumnCount} className="h-24 text-center text-muted-foreground">
                    No purchase receipts found.
                  </TableCell>
                </TableRow>
              ) : (
                paginatedPrs.map((row) => (
                  <TableRow key={`${row.companyId}:${row.name}`} className="cursor-pointer" onClick={() => openPurchaseReceipt(row, focusForCurrentMismatchFilter(row))}>
                    <TableCell onClick={(event) => event.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${row.name}`}
                        checked={selectedBulkPrKeys.has(`${row.companyId}:${row.name}`)}
                        disabled={!canBulkMarkRow(row)}
                        onChange={(event) =>
                          setSelectedBulkPrKeys((current) => {
                            const next = new Set(current);
                            const key = `${row.companyId}:${row.name}`;
                            if (event.target.checked) next.add(key);
                            else next.delete(key);
                            return next;
                          })
                        }
                      />
                    </TableCell>
                    <TableCell className="font-medium">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className="text-left text-primary underline-offset-4 hover:underline"
                          onClick={(event) => {
                            event.stopPropagation();
                            openPurchaseReceipt(row, focusForCurrentMismatchFilter(row));
                          }}
                        >
                          {row.name}
                        </button>
                        {row.isCancelled && <CancelledBadge />}
                      </div>
                      {row.amendedFrom && (
                        <div className="text-xs text-muted-foreground">Amended from {row.amendedFrom}</div>
                      )}
                      {rowHasVisibleIssue(row) && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {rowMissingIntercompanySsr(row) && (
                            <button
                              type="button"
                              className="rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-medium text-amber-300 ring-1 ring-amber-400/25 underline-offset-4 hover:underline"
                              onClick={(event) => {
                                event.stopPropagation();
                                openPurchaseReceipt(row, "missing-ssr");
                              }}
                            >
                              Missing SSR link
                            </button>
                          )}
                          {itemIssueCount(row) > 0 && (
                            <button
                              type="button"
                              className="rounded bg-amber-500/10 px-1.5 py-0.5 text-xs font-medium text-amber-800"
                              onClick={(event) => {
                                event.stopPropagation();
                                openPurchaseReceipt(row, "item-mismatch");
                              }}
                            >
                              {itemIssueCount(row)} item issue{itemIssueCount(row) === 1 ? "" : "s"}
                            </button>
                          )}
                          {priceIssueCountForPr(row) > 0 && (
                            <button
                              type="button"
                              className="rounded bg-amber-500/10 px-1.5 py-0.5 text-xs font-medium text-amber-800"
                              onClick={(event) => {
                                event.stopPropagation();
                                openPurchaseReceipt(row, "price-mismatch");
                              }}
                            >
                              {priceIssueCountForPr(row)} price issue{priceIssueCountForPr(row) === 1 ? "" : "s"}
                            </button>
                          )}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        {row.adjustmentNos.length > 0 ? row.adjustmentNos.map((name) => {
                          const stockReturn = supplierStockReturnByName.get(name);
                          const key = stockReturn?.erpCompany ? `SSR:${stockReturn.erpCompany}:${name}` : "";
                          const links = key ? storageLinks[key] || [] : [];
                          return <div key={name} className="flex flex-col gap-1">
                            <button type="button" className="w-fit text-left text-primary underline-offset-4 hover:underline"
                              onClick={(event) => { event.stopPropagation(); if (stockReturn) setSelectedSsr(stockReturn); }}>
                              {name}
                            </button>
                            {permissions.canViewStorage && stockReturn && <div className="flex flex-wrap items-center gap-2 text-xs">
                              {links.length ? links.map((link) => <span key={link.folderId} className="flex items-center gap-2">
                                <button type="button" className="text-primary hover:underline"
                                  onClick={(event) => { event.stopPropagation(); void openStoragePreview(link.folderId, stockReturn, "SSR"); }}>View ({link.fileCount})</button>
                                {permissions.canManageStorage && <label className="cursor-pointer text-primary hover:underline"
                                  onClick={(event) => event.stopPropagation()}>Upload
                                  <input type="file" className="hidden" accept=".pdf,.xls,.xlsx,.csv,.doc,.docx,.jpg,.jpeg,.png,.webp,.heic,.tif,.tiff" onChange={(event) => {
                                    const file = event.target.files?.[0]; if (file) void uploadStorageDocument(link.folderId, file, key);
                                    event.target.value = "";
                                  }} />
                                </label>}
                              </span>) : <span className="text-muted-foreground">{storageLinksStatus === "loading" ? "Loading folder..." :
                                storageLinksStatus === "error" ? "Folder lookup failed" : "No credit note folder"}</span>}
                            </div>}
                          </div>;
                        }) : (
                          <span>-</span>
                        )}
                        {row.adjustmentDocstatus === 2 && <CancelledBadge />}
                      </div>
                    </TableCell>
                    <TableCell>{formatDate(row.grnDate)}</TableCell>
                    <TableCell>{row.grnBy ?? "-"}</TableCell>
                    <TableCell>
                      <div>{row.supplier}</div>
                      {row.supplierName && (
                        <div className="text-xs text-muted-foreground">{row.supplierName}</div>
                      )}
                    </TableCell>
                    {permissions.canViewStorage && <TableCell onClick={(event) => event.stopPropagation()}>
                      <div className="flex flex-col gap-1">
                        {[...new Map(row.purchaseInvoices.map((invoice) => [invoice.name, invoice])).values()].map((invoice) => {
                          const key = `${row.companyLocationId}:${invoice.name}`;
                          const links = storageLinks[key] || [];
                          return <div key={invoice.name} className="flex flex-wrap items-center gap-2 text-xs">
                            <span>{invoice.name}</span>
                            {links.length ? links.map((link) => <span key={link.folderId} className="flex items-center gap-2">
                              <button type="button" className="text-primary hover:underline" onClick={() => void openStoragePreview(link.folderId, invoice)}>View ({link.fileCount})</button>
                              {permissions.canManageStorage && <label className="cursor-pointer text-primary hover:underline">Upload
                                <input type="file" className="hidden" accept=".pdf,.xls,.xlsx,.csv,.doc,.docx,.jpg,.jpeg,.png,.webp,.heic,.tif,.tiff" onChange={(event) => {
                                  const file = event.target.files?.[0]; if (file) void uploadStorageDocument(link.folderId, file, key);
                                  event.target.value = "";
                                }} />
                              </label>}
                            </span>) : <span className="text-muted-foreground">{storageLinksStatus === "loading" ? "Loading folder..." :
                              storageLinksStatus === "error" ? "Folder lookup failed" : "No storage folder"}</span>}
                          </div>;
                        })}
                        {row.purchaseInvoices.length === 0 && <span className="text-muted-foreground">No linked PI</span>}
                      </div>
                    </TableCell>}
                    {usesVaultValuationFlow && permissions.canViewHandover && (
                      <TableCell>
                        {row.handoverAt ? (
                          formatDate(row.handoverAt)
                        ) : permissions.canMarkHandover ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={row.isCancelled || busyKey === `${row.companyId}:${row.name}:handoverAt:mark`}
                            onClick={(event) => {
                              event.stopPropagation();
                              mark(row, "handoverAt");
                            }}
                          >
                            Mark
                          </Button>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>
                    )}
                    {usesVaultValuationFlow && permissions.canViewValued && (
                      <TableCell>
                        {row.valuedAt ? (
                          formatDate(row.valuedAt)
                        ) : permissions.canMarkValued ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={row.isCancelled || !row.handoverAt || (usesVaultValuationFlow && !row.handoverReceivedAt) || busyKey === `${row.companyId}:${row.name}:valuedAt:mark`}
                            onClick={(event) => {
                              event.stopPropagation();
                              mark(row, "valuedAt");
                            }}
                          >
                            Mark
                          </Button>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>
                    )}
                    <TableCell>
                  <PurchaseInvoiceStatusBadge row={linkedPurchaseReceiptsForPr(row)} />
                    </TableCell>
                    {permissions.canViewReceived && (
                      <TableCell>
                        {row.receivedAt ? (
                          formatDate(row.receivedAt)
                        ) : permissions.canMarkReceived ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={row.isCancelled || !valuationComplete(row) || (usesVaultValuationFlow && (!row.handoverAt || !row.handoverReceivedAt)) || busyKey === `${row.companyId}:${row.name}:receivedAt:mark`}
                            onClick={(event) => {
                              event.stopPropagation();
                              mark(row, "receivedAt");
                            }}
                          >
                            Mark
                          </Button>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>
                    )}
                    <TableCell>
                      {isFinanceStage ? (
                        row.purchaseInvoice ? (
                          purchaseInvoiceTotal(row).toLocaleString("en-LK", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )
                      ) : (
                        <TallyBadge row={row} missingSsrLink={rowMissingIntercompanySsr(row)} />
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <PaginationControls
            page={prPage}
            pageCount={prPageCount}
            total={filteredPrs.length}
            pageSize={prPageSize}
            onPageChange={setPrPage}
            onPageSizeChange={setPrPageSize}
          />
          </div>
        </TabsContent>

        {permissions.canViewMarginApproval && (
          <TabsContent value="margin" className="space-y-4 rounded-lg border bg-card/60 p-4 md:p-6">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="text-lg font-semibold">Margin approval</h2>
                <p className="text-sm text-muted-foreground">
                  GRN-received items only. MRP is fetched live from the PR company&apos;s Standard Selling price list.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  Company
                  <select
                    className="h-9 max-w-56 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                    value={marginCompanyFilter}
                    onChange={(event) => setMarginCompanyFilter(event.target.value)}
                  >
                    <option value="all">All companies</option>
                    {marginCompanies.map((company) => (
                      <option key={company} value={company}>{company}</option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  Supplier
                  <select
                    className="h-9 max-w-56 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                    value={marginSupplierFilter}
                    onChange={(event) => setMarginSupplierFilter(event.target.value)}
                  >
                    <option value="all">All suppliers</option>
                    {marginSuppliers.map((supplier) => (
                      <option key={supplier} value={supplier}>{supplier}</option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  Discount
                  <select
                    className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                    value={marginDiscount}
                    onChange={(event) => setMarginDiscount(Number(event.target.value))}
                  >
                    {[5, 10, 15, 20, 25].map((percentage) => (
                      <option key={percentage} value={percentage}>{percentage}%</option>
                    ))}
                  </select>
                </label>
                <Button type="button" variant="outline" disabled={marginApprovalLoading} onClick={() => void loadMarginApproval()}>
                  <RefreshCw className={`size-4 ${marginApprovalLoading ? "animate-spin" : ""}`} />
                  Refresh
                </Button>
                {permissions.canMarkMarginApproval && (
                  <Button
                    type="button"
                    disabled={
                      marginApprovalLoading ||
                      busyKey === "margin-approve:bulk" ||
                      !filteredMarginApprovalRows.some((row) => !row.approvedAt && row.mrp != null && row.cost != null)
                    }
                    onClick={() => void approveMarginItems(filteredMarginApprovalRows.filter((row) => row.mrp != null && row.cost != null))}
                  >
                    <CheckCircle2 className="size-4" />
                    Approve all
                  </Button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border bg-background/45">
              <Table className="min-w-[1100px] table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[150px]">GRN</TableHead>
                    <TableHead className="w-[300px]">Company</TableHead>
                    <TableHead className="w-[105px] text-right">MRP</TableHead>
                    <TableHead className="w-[135px] text-right">Discounted price</TableHead>
                    <TableHead className="w-[105px] text-right">Cost</TableHead>
                    <TableHead className="w-[105px] text-right">Margin %</TableHead>
                    <TableHead className="w-[190px] whitespace-nowrap text-right">After Discount Margin %</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {marginApprovalGroups.flatMap(({ supplier, skus }) => {
                    const supplierRows = skus.flatMap(({ rows }) => rows);
                    const canApproveSupplier = supplierRows.some((row) => !row.approvedAt && row.mrp != null && row.cost != null);
                    return [
                      <TableRow key={`supplier:${supplier}`} className="bg-muted/35 hover:bg-muted/35">
                        <TableCell colSpan={7} className="font-semibold">
                          <div className="flex items-center justify-between gap-3">
                            <span>{supplier}</span>
                          {permissions.canMarkMarginApproval && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={!canApproveSupplier || busyKey === "margin-approve:bulk"}
                              onClick={() => void approveMarginItems(supplierRows.filter((row) => row.mrp != null && row.cost != null))}
                            >
                              Approve supplier
                            </Button>
                          )}
                          </div>
                        </TableCell>
                      </TableRow>,
                      ...skus.flatMap(({ itemCode, rows }) => [
                      <TableRow key={`sku:${supplier}:${itemCode}`} className="bg-background/60 hover:bg-background/60">
                        <TableCell colSpan={7} className="pl-8 font-medium">SKU: {itemCode}</TableCell>
                      </TableRow>,
                      ...rows.map((row) => {
                        const discountedPrice = row.mrp == null ? null : row.mrp * (1 - marginDiscount / 100);
                        const canApprove = row.mrp != null && row.cost != null;
                        return (
                          <TableRow key={`${row.companyId}:${row.purchaseReceiptName}:${row.purchaseReceiptIsBackfill}:${row.itemCode}`}>
                            <TableCell className="font-medium">
                              <div>{row.purchaseReceiptName}</div>
                              {row.approvedAt ? (
                                <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                                  <CheckCircle2 className="size-3.5" /> Approved
                                </span>
                              ) : permissions.canMarkMarginApproval ? (
                                <div className="mt-1 flex flex-wrap gap-2">
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={!canApprove || busyKey === `margin-approve:${row.purchaseReceiptName}`}
                                    onClick={() => void approveMarginItems([row])}
                                  >
                                    Approve
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="destructive"
                                    disabled={busyKey === `margin-reject:${row.purchaseReceiptName}`}
                                    onClick={() => void rejectMarginItem(row)}
                                  >
                                    Reject
                                  </Button>
                                </div>
                              ) : (
                                <span className="text-xs text-muted-foreground">Pending</span>
                              )}
                            </TableCell>
                            <TableCell>
                              <div className="truncate" title={row.company}>{row.company}</div>
                              {row.itemName && <div className="truncate text-xs text-muted-foreground" title={row.itemName}>{row.itemName}</div>}
                            </TableCell>
                            <TableCell className="text-right">{formatAmount(row.mrp)}</TableCell>
                            <TableCell className="text-right">{formatAmount(discountedPrice)}</TableCell>
                            <TableCell className="text-right">{formatAmount(row.cost)}</TableCell>
                            <TableCell className="text-right">{formatMarginPercent(row.mrp, row.cost)}</TableCell>
                            <TableCell className="text-right">{formatMarginPercent(discountedPrice, row.cost)}</TableCell>
                          </TableRow>
                        );
                      }),
                      ]),
                    ];
                  })}
                  {!marginApprovalLoading && filteredMarginApprovalRows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                        No GRN-received items match these filters.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </TabsContent>
        )}

        <TabsContent value="ssr" className="space-y-4 rounded-lg border bg-card/60 p-4 md:p-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <h2 className="text-lg font-semibold">SSR review queue</h2>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                className="sm:w-72"
                placeholder="Search SSR, supplier, PR"
                value={ssrSearch}
                onChange={(event) => setSsrSearch(event.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => setActiveTab("multi")}
              >
                <Link2 className="size-4" />
                Multiple PR links
              </Button>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {SSR_STATUS_FILTERS.map((option) => {
              const active = ssrStatusFilter === option.key;
              return (
                <button
                  key={option.key}
                  type="button"
                  className={`rounded-lg border px-4 py-3 text-left transition ${
                    active
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border bg-background/45 text-muted-foreground hover:border-primary/60 hover:text-foreground"
                  }`}
                  onClick={() => setSsrStatusFilter(option.key)}
                >
                  <span className="block text-sm font-medium">{option.label}</span>
                  <span className="mt-1 block text-2xl font-semibold text-foreground">
                    {ssrStatusCounts[option.key]}
                  </span>
                </button>
              );
            })}
          </div>
        <div className="overflow-hidden rounded-lg border bg-background/45">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>SSR No</TableHead>
                <TableHead>Return Date</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead>Details</TableHead>
                <TableHead>Suggested PR</TableHead>
                <TableHead>Match</TableHead>
                <TableHead className="w-20 whitespace-normal leading-tight">PI<br />Prices</TableHead>
                <TableHead>Purchase Receipt</TableHead>
                <TableHead className="w-24">Link</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredSsrs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="h-24 text-center text-muted-foreground">
                    No supplier stock returns waiting for review.
                  </TableCell>
                </TableRow>
              ) : (
                paginatedSsrs.map((row) => {
                  const rowKey = `${row.companyId}:${row.name}`;
                  const suggestedPr = row.matchRecommendation && row.matchRecommendation.percentage > 0
                    ? purchaseReceiptByKey.get(`${row.matchRecommendation.companyId}:${row.matchRecommendation.name}`) ?? null
                    : null;
                  return (
                  <TableRow key={rowKey} className="cursor-pointer" onClick={() => setSelectedSsr(row)}>
                    <TableCell className="font-medium">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className="text-left text-primary underline-offset-4 hover:underline"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedSsr(row);
                          }}
                        >
                          {row.name}
                        </button>
                        {row.docstatus === 2 && <CancelledBadge />}
                      </div>
                      {row.amendedFrom && (
                        <div className="text-xs text-muted-foreground">Amended from {row.amendedFrom}</div>
                      )}
                    </TableCell>
                    <TableCell>{formatDate(row.returnDate ?? row.creation)}</TableCell>
                    <TableCell>
                      <div>{row.supplier}</div>
                      {row.supplierName && (
                        <div className="text-xs text-muted-foreground">{row.supplierName}</div>
                      )}
                    </TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelectedSsr(row);
                        }}
                      >
                        <Eye className="size-4" />
                        View
                      </Button>
                    </TableCell>
                    <TableCell>
                      {suggestedPr ? (
                        <div className="space-y-1">
                          <button
                            type="button"
                            className="text-left text-primary underline-offset-4 hover:underline"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedPr(suggestedPr);
                            }}
                          >
                            <span className="block font-medium">{suggestedPr.name}</span>
                            <span className="block text-xs text-muted-foreground">
                              {suggestedPr.supplierName ?? suggestedPr.supplier}
                            </span>
                          </button>
                          {row.matchReviewStatus === "conflict" && row.conflictMatches.length > 1 && (
                            <div className="text-xs text-amber-300">
                              Also matches {row.conflictMatches.filter((match) => match.name !== suggestedPr.name).map((match) => match.name).join(", ")}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">Waiting</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {row.matchRecommendation && row.matchRecommendation.percentage > 0 ? (
                        <div>
                          <div className="font-medium">{row.matchRecommendation.percentage.toFixed(2)}%</div>
                          <div className="text-xs text-muted-foreground">
                            {row.matchReviewStatus === "matched"
                              ? "Matched"
                              : row.matchReviewStatus === "conflict"
                                ? "Conflict"
                              : row.matchReviewStatus === "review"
                                ? row.matchRecommendation.percentage >= 100
                                  ? "Ready to link"
                                  : "Partial match"
                                : row.matchRecommendation.percentage === 0
                                  ? "Waiting - no SKU/qty overlap"
                                  : "Waiting"}
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">No candidate</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <PurchaseInvoiceStatusBadge row={suggestedPr} />
                    </TableCell>
                    <TableCell onClick={(event) => event.stopPropagation()}>
                      <PurchaseReceiptPicker
                        value={selectedPrBySsr[rowKey] ?? ""}
                        disabled={row.docstatus === 2 || !permissions.canMatchSsr}
                        purchaseReceipts={purchaseReceiptOptionsForSsr(row)}
                        onChange={(value) =>
                          setSelectedPrBySsr((prev) => ({
                            ...prev,
                            [rowKey]: value,
                          }))
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={row.docstatus === 2 || !permissions.canMatchSsr || busyKey === `link:${rowKey}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          linkSsr(row);
                        }}
                      >
                        <Link2 className="size-4" />
                        Save
                      </Button>
                      {row.purchaseReceiptName && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={row.docstatus === 2 || !permissions.canMatchSsr || busyKey === `unlink:${rowKey}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            unlinkSsr(row);
                          }}
                        >
                          <Trash2 className="size-4" />
                          Unlink
                        </Button>
                      )}
                      </div>
                    </TableCell>
                  </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
          <PaginationControls
            page={ssrPage}
            pageCount={ssrPageCount}
            total={filteredSsrs.length}
            pageSize={ssrPageSize}
            onPageChange={setSsrPage}
            onPageSizeChange={setSsrPageSize}
          />
        </div>

        <div className="space-y-3">
          <h3 className="text-base font-semibold">Linked SSR records</h3>
          <div className="overflow-hidden rounded-lg border bg-background/45">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>SSR No</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Current PR</TableHead>
                  <TableHead>Match</TableHead>
                  <TableHead className="w-20 whitespace-normal leading-tight">PI<br />Prices</TableHead>
                  <TableHead>Replace primary PR</TableHead>
                  <TableHead className="w-24">Save</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredMatchedSsrs.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="h-20 text-center text-muted-foreground">
                      No linked SSR records found.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredMatchedSsrs.map((row) => {
                    const rowKey = `${row.companyId}:${row.name}`;
                    const linkedPr = row.purchaseReceiptName
                      ? purchaseReceiptByName.get(row.purchaseReceiptName) ?? null
                      : row.matchRecommendation
                        ? purchaseReceiptByKey.get(`${row.matchRecommendation.companyId}:${row.matchRecommendation.name}`) ?? null
                        : null;
                    const linkedPrKey = linkedPr ? `${linkedPr.companyId}:${linkedPr.name}` : "";
                    const selectedPrChanged =
                      Boolean(selectedPrBySsr[rowKey]) &&
                      selectedPrBySsr[rowKey] !== linkedPrKey &&
                      selectedPrBySsr[rowKey] !== row.purchaseReceiptName;
                    const matchedPercentage = row.matchRecommendation?.percentage ?? 0;
                    const isCleanMatch = matchedPercentage >= 100;
                    return (
                      <TableRow key={`matched:${rowKey}`} className="cursor-pointer" onClick={() => setSelectedSsr(row)}>
                        <TableCell className="font-medium">{row.name}{row.docstatus === 2 && <div className="mt-1"><CancelledBadge /></div>}</TableCell>
                        <TableCell>
                          <div>{row.supplier}</div>
                          {row.supplierName && (
                            <div className="text-xs text-muted-foreground">{row.supplierName}</div>
                          )}
                        </TableCell>
                        <TableCell>
                          {row.purchaseReceiptNames.length > 0
                            ? row.purchaseReceiptNames.map((name) => <div key={name}>{name}</div>)
                            : linkedPr?.name ?? "-"}
                        </TableCell>
                        <TableCell>
                          {row.matchRecommendation ? (
                            <div>
                              <div className="font-medium">{row.matchRecommendation.percentage.toFixed(2)}%</div>
                              <div className="text-xs text-muted-foreground">
                                {row.matchReviewStatus === "conflict"
                                  ? "Conflict"
                                  : isCleanMatch
                                    ? "Matched"
                                    : matchedPercentage <= 0
                                      ? "Issue - no SKU/qty overlap"
                                      : "Issue - needs review"}
                              </div>
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">-</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <PurchaseInvoiceStatusBadge row={linkedPr} />
                        </TableCell>
                        <TableCell onClick={(event) => event.stopPropagation()}>
                          <PurchaseReceiptPicker
                            value={selectedPrBySsr[rowKey] ?? ""}
                            disabled={row.docstatus === 2 || !permissions.canMatchSsr}
                            purchaseReceipts={purchaseReceiptOptionsForSsr(row)}
                            onChange={(value) =>
                              setSelectedPrBySsr((prev) => ({
                                ...prev,
                                [rowKey]: value,
                              }))
                            }
                          />
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-2">
                          {selectedPrChanged ? (
                            <Button
                              size="sm"
                              disabled={row.docstatus === 2 || !permissions.canMatchSsr || busyKey === `link:${rowKey}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                linkSsr(row);
                              }}
                            >
                              <Link2 className="size-4" />
                              Save
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">-</span>
                          )}
                          {(row.purchaseReceiptName || row.purchaseReceiptNames.length > 0) && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!permissions.canMatchSsr || busyKey === `unlink:${rowKey}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                unlinkSsr(row);
                              }}
                            >
                              <Trash2 className="size-4" />
                              Unlink
                            </Button>
                          )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </div>
        </TabsContent>

        <TabsContent value="multi" className="space-y-4 rounded-lg border bg-card/60 p-4 md:p-6">
        <div id="multiple-pr-links" className="space-y-3 scroll-mt-4">
          <div>
            <h3 className="text-base font-semibold">Multiple PR links</h3>
            <p className="text-sm text-muted-foreground">
              Add or remove PRs for an SSR here. The combined tally uses every linked PR.
            </p>
          </div>
          <div className="overflow-hidden rounded-lg border bg-background/45">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>SSR No</TableHead>
                  <TableHead>Linked PRs</TableHead>
                  <TableHead>Combined tally</TableHead>
                  <TableHead>Price tally</TableHead>
                  <TableHead>Add another PR</TableHead>
                  <TableHead className="w-28">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {multiLinkSsrs.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="h-20 text-center text-muted-foreground">
                      No pending or mismatched SSR records available for multiple PR matching.
                    </TableCell>
                  </TableRow>
                ) : (
                  multiLinkSsrs.map((row) => {
                    const rowKey = `${row.companyId}:${row.name}`;
                    const linkedReceipts = row.purchaseReceiptNames
                      .map((name) => purchaseReceiptByName.get(name) ?? null)
                      .filter((receipt): receipt is PurchaseReceiptRow => Boolean(receipt));
                    const percentage = row.matchRecommendation?.percentage ?? 0;
                    const priceRows = buildPriceTallyRows(row, linkedReceipts);
                    const combinedPrTotal = priceRows.reduce((total, item) => total + item.prAmount, 0);
                    const ssrTotal = priceRows.reduce((total, item) => total + Math.abs(item.ssrAmount), 0);
                    const priceIssueCount = priceRows.filter((item) => item.issue).length;
                    return (
                      <TableRow key={`multi-link:${rowKey}`}>
                        <TableCell className="font-medium">
                          <button
                            type="button"
                            className="text-left text-primary underline-offset-4 hover:underline"
                            onClick={() => setSelectedSsr(row)}
                          >
                            {row.name}
                          </button>
                        </TableCell>
                        <TableCell>
                          <div className="space-y-1">
                            {row.purchaseReceiptNames.map((name) => (
                              <div key={name} className="flex items-center gap-2">
                                <button
                                  type="button"
                                  className="text-primary underline-offset-4 hover:underline"
                                  onClick={() => {
                                    const receipt = linkedReceipts.find((candidate) => candidate.name === name);
                                    if (receipt) setSelectedPr(receipt);
                                  }}
                                >
                                  {name}
                                </button>
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="size-7"
                                  title={`Remove ${name}`}
                                  aria-label={`Remove ${name}`}
                                  disabled={busyKey === `remove-link:${rowKey}:${name}`}
                                  onClick={() => removeSsrPurchaseReceipt(row, name)}
                                >
                                  <Trash2 className="size-3.5" />
                                </Button>
                              </div>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="font-medium">{percentage.toFixed(2)}%</div>
                          <div className="text-xs text-muted-foreground">
                            {linkedReceipts.length} PR{linkedReceipts.length === 1 ? "" : "s"} combined
                          </div>
                        </TableCell>
                        <TableCell>
                          {priceRows.length === 0 ? (
                            <span className="text-xs text-muted-foreground">No PI prices</span>
                          ) : (
                            <div className={priceIssueCount > 0 ? "text-amber-300" : "text-emerald-300"}>
                              <div className="font-medium">
                                {combinedPrTotal.toFixed(2)} / {ssrTotal.toFixed(2)}
                              </div>
                              <div className="text-xs">
                                {priceIssueCount > 0 ? `${priceIssueCount} price issue${priceIssueCount === 1 ? "" : "s"}` : "Prices match"}
                              </div>
                            </div>
                          )}
                        </TableCell>
                        <TableCell onClick={(event) => event.stopPropagation()}>
                          <PurchaseReceiptPicker
                            value={additionalPrBySsr[rowKey] ?? ""}
                            disabled={row.docstatus === 2 || !permissions.canMatchSsr}
                            purchaseReceipts={purchaseReceiptOptionsForSsr(row)}
                            onChange={(value) =>
                              setAdditionalPrBySsr((previous) => ({
                                ...previous,
                                [rowKey]: value,
                              }))
                            }
                          />
                        </TableCell>
                        <TableCell onClick={(event) => event.stopPropagation()}>
                          <Button
                            type="button"
                            size="sm"
                            disabled={
                              row.docstatus === 2 ||
                              !permissions.canMatchSsr ||
                              !additionalPrBySsr[rowKey] ||
                              busyKey === `append-link:${rowKey}`
                            }
                            onClick={() => appendSsrPurchaseReceipt(row)}
                          >
                            <Link2 className="size-4" />
                            Add PR
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </div>
        </TabsContent>

        <TabsContent value="multi-ssr" className="space-y-4 rounded-lg border bg-card/60 p-4 md:p-6">
          <div id="multiple-ssr-links" className="space-y-3 scroll-mt-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h3 className="text-base font-semibold">Multiple SSR links</h3>
                <p className="text-sm text-muted-foreground">
                  Add or remove SSRs for a PR here. Links are manual and the combined tally uses every linked SSR.
                </p>
              </div>
              <Input
                className="sm:w-80"
                placeholder="Search PR, SSR, supplier"
                value={multipleSsrSearch}
                onChange={(event) => setMultipleSsrSearch(event.target.value)}
              />
            </div>
            <div className="overflow-hidden rounded-lg border bg-background/45">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>PR No</TableHead>
                    <TableHead>Linked SSRs</TableHead>
                    <TableHead>Combined tally</TableHead>
                    <TableHead>Add another SSR</TableHead>
                    <TableHead className="w-28">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {multiLinkPrs.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="h-20 text-center text-muted-foreground">
                        No pending or mismatched intercompany PR records available for multiple SSR matching.
                      </TableCell>
                    </TableRow>
                  ) : (
                    multiLinkPrs.map((row) => {
                      const rowKey = `${row.companyId}:${row.name}`;
                      const linkedSsrs = row.adjustmentNos
                        .map((name) => supplierStockReturnByName.get(name) ?? null)
                        .filter((stockReturn): stockReturn is SupplierStockReturnRow => Boolean(stockReturn));
                      const percentage = row.tallyPercentage ?? 0;
                      return (
                        <TableRow key={`multi-ssr-link:${rowKey}`}>
                          <TableCell className="font-medium">
                            <button
                              type="button"
                              className="text-left text-primary underline-offset-4 hover:underline"
                              onClick={() => setSelectedPr(row)}
                            >
                              {row.name}
                            </button>
                          </TableCell>
                          <TableCell>
                            <div className="space-y-1">
                              {row.adjustmentNos.length === 0 ? (
                                <span className="text-xs text-muted-foreground">No SSR linked</span>
                              ) : (
                                row.adjustmentNos.map((name) => (
                                  <div key={name} className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      className="text-primary underline-offset-4 hover:underline"
                                      onClick={() => {
                                        const stockReturn = linkedSsrs.find((candidate) => candidate.name === name);
                                        if (stockReturn) setSelectedSsr(stockReturn);
                                      }}
                                    >
                                      {name}
                                    </button>
                                    <Button
                                      type="button"
                                      size="icon"
                                      variant="ghost"
                                      className="size-7"
                                      title={`Remove ${name}`}
                                      aria-label={`Remove ${name}`}
                                      disabled={busyKey === `remove-ssr-link:${rowKey}:${name}`}
                                      onClick={() => removePrSupplierStockReturn(row, name)}
                                    >
                                      <Trash2 className="size-3.5" />
                                    </Button>
                                  </div>
                                ))
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="font-medium">{percentage.toFixed(2)}%</div>
                            <div className="text-xs text-muted-foreground">
                              {linkedSsrs.length} SSR{linkedSsrs.length === 1 ? "" : "s"} combined
                            </div>
                          </TableCell>
                          <TableCell onClick={(event) => event.stopPropagation()}>
                            <SupplierStockReturnPicker
                              value={additionalSsrByPr[rowKey] ?? ""}
                              disabled={!permissions.canMatchSsr}
                              supplierStockReturns={supplierStockReturnOptionsForPr(row)}
                              onChange={(value) =>
                                setAdditionalSsrByPr((previous) => ({
                                  ...previous,
                                  [rowKey]: value,
                                }))
                              }
                            />
                          </TableCell>
                          <TableCell onClick={(event) => event.stopPropagation()}>
                            <Button
                              type="button"
                              size="sm"
                              disabled={
                                !permissions.canMatchSsr ||
                                !additionalSsrByPr[rowKey] ||
                                busyKey === `append-ssr-link:${rowKey}`
                              }
                              onClick={() => appendPrSupplierStockReturn(row)}
                            >
                              <Link2 className="size-4" />
                              Add SSR
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="special" className="space-y-4 rounded-lg border bg-card/60 p-4 md:p-6">
          <div className="space-y-1">
            <h3 className="text-base font-semibold">Special links</h3>
            <p className="text-sm text-muted-foreground">
              Link a PR and SSR that do not follow the normal intercompany company-direction rules. A reason is required and remains visible in the GRN stages timeline.
            </p>
          </div>
          <div className="grid gap-3 rounded-lg border bg-background/45 p-4 md:grid-cols-2">
            <PurchaseReceiptPicker
              value={specialPurchaseReceiptKey}
              disabled={!permissions.canMatchSsr || busyKey === "special-link"}
              purchaseReceipts={activePurchaseReceipts.filter((row) => row.docstatus !== 2)}
              onChange={setSpecialPurchaseReceiptKey}
            />
            <SupplierStockReturnPicker
              value={specialStockReturnKey}
              disabled={!permissions.canMatchSsr || busyKey === "special-link"}
              supplierStockReturns={data.supplierStockReturns.filter((row) => row.docstatus !== 2)}
              onChange={setSpecialStockReturnKey}
            />
            <Textarea
              value={specialLinkReason}
              onChange={(event) => setSpecialLinkReason(event.target.value)}
              placeholder="Reason for linking records from different company flows"
              className="min-h-24 md:col-span-2"
              disabled={!permissions.canMatchSsr || busyKey === "special-link"}
            />
            <div className="md:col-span-2">
              <Button type="button" disabled={!permissions.canMatchSsr || busyKey === "special-link"} onClick={createSpecialLink}>
                <Link2 className="size-4" />
                Save special link
              </Button>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="cancelled" className="space-y-4 rounded-lg border bg-card/60 p-4 md:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h3 className="text-base font-semibold">Cancelled records</h3>
              <p className="text-sm text-muted-foreground">
                Cancelled PRs, SSRs, and PIs are kept here as read-only GRN history and excluded from matching, stages, and exports.
              </p>
            </div>
            <Input
              className="sm:w-80"
              placeholder="Search PR, SSR, PI, supplier, company"
              value={cancelledSearch}
              onChange={(event) => setCancelledSearch(event.target.value)}
            />
          </div>
          <div className="overflow-hidden rounded-lg border bg-background/45">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Type</TableHead>
                  <TableHead>Document</TableHead>
                  <TableHead>Company</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Document date</TableHead>
                  <TableHead>Source</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.cancelledRecords
                  .filter((row) => {
                    const query = cancelledSearch.trim().toLowerCase();
                    if (!query) return true;
                    return [row.documentType, row.name, row.companyName, row.supplier, row.supplierName]
                      .some((value) => value?.toLowerCase().includes(query));
                  })
                  .map((row) => (
                    <TableRow key={`${row.documentType}:${row.name}:${row.isBackfill ? "backfill" : "live"}`}>
                      <TableCell className="font-medium">{row.documentType}</TableCell>
                      <TableCell>
                        {row.erpUrl ? (
                          <a href={row.erpUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                            {row.name}<ExternalLink className="size-3.5" />
                          </a>
                        ) : row.name}
                        {row.amendedTo && <div className="text-xs text-muted-foreground">Amended to {row.amendedTo}</div>}
                      </TableCell>
                      <TableCell>{row.companyName}</TableCell>
                      <TableCell>{row.supplierName ?? row.supplier}</TableCell>
                      <TableCell>{formatDate(row.documentDate)}</TableCell>
                      <TableCell>{row.isBackfill ? "Backfill" : "Webhook"}</TableCell>
                    </TableRow>
                  ))}
                {data.cancelledRecords.filter((row) => {
                  const query = cancelledSearch.trim().toLowerCase();
                  return !query || [row.documentType, row.name, row.companyName, row.supplier, row.supplierName]
                    .some((value) => value?.toLowerCase().includes(query));
                }).length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="h-20 text-center text-muted-foreground">
                      No cancelled GRN records found.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        <TabsContent value="deleted" className="space-y-4 rounded-lg border bg-card/60 p-4 md:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h3 className="text-base font-semibold">Deleted records</h3>
              <p className="text-sm text-muted-foreground">
                ERP-deleted PRs, SSRs, and PIs are kept here as read-only GRN history and excluded from matching, stages, and exports.
              </p>
            </div>
            <Input
              className="sm:w-80"
              placeholder="Search PR, SSR, PI, supplier, company"
              value={deletedSearch}
              onChange={(event) => setDeletedSearch(event.target.value)}
            />
          </div>
          <div className="overflow-hidden rounded-lg border bg-background/45">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Type</TableHead>
                  <TableHead>Document</TableHead>
                  <TableHead>Company</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Document date</TableHead>
                  <TableHead>Deleted in ERP</TableHead>
                  <TableHead>Source</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.deletedRecords
                  .filter((row) => {
                    const query = deletedSearch.trim().toLowerCase();
                    if (!query) return true;
                    return [row.documentType, row.name, row.companyName, row.supplier, row.supplierName]
                      .some((value) => value?.toLowerCase().includes(query));
                  })
                  .map((row) => (
                    <TableRow key={`${row.documentType}:${row.name}:${row.isBackfill ? "backfill" : "live"}`}>
                      <TableCell className="font-medium">{row.documentType}</TableCell>
                      <TableCell>
                        {row.erpUrl ? (
                          <a href={row.erpUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                            {row.name}<ExternalLink className="size-3.5" />
                          </a>
                        ) : row.name}
                      </TableCell>
                      <TableCell>{row.companyName}</TableCell>
                      <TableCell>{row.supplierName ?? row.supplier}</TableCell>
                      <TableCell>{formatDate(row.documentDate)}</TableCell>
                      <TableCell>{formatDate(row.deletedAt)}</TableCell>
                      <TableCell>{row.isBackfill ? "Backfill" : "Webhook"}</TableCell>
                    </TableRow>
                  ))}
                {data.deletedRecords.filter((row) => {
                  const query = deletedSearch.trim().toLowerCase();
                  return !query || [row.documentType, row.name, row.companyName, row.supplier, row.supplierName]
                    .some((value) => value?.toLowerCase().includes(query));
                }).length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="h-20 text-center text-muted-foreground">
                      No deleted GRN records found.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={Boolean(storagePreview)} onOpenChange={(open) => {
        if (!open) { previewRequestId.current += 1; setStoragePreview(null); }
      }}>
        <DialogContent className="left-0 top-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-3 overflow-hidden border-0 p-3 sm:p-5">
          <DialogHeader className="shrink-0 pr-8">
            <DialogTitle>{storagePreview?.document.name} documents</DialogTitle>
            <DialogDescription>Files attached to this {storagePreview?.type === "SSR" ? "supplier stock return" : "purchase invoice"}.</DialogDescription>
          </DialogHeader>
          {previewLoading ? <div className="py-10 text-center text-sm text-muted-foreground">Loading documents...</div>
            : previewError ? <div className="py-10 text-center text-sm text-destructive">{previewError}</div>
            : previewFiles.length === 0 ? <div className="py-10 text-center text-sm text-muted-foreground">No files uploaded yet.</div>
            : <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
              <aside className="flex min-h-0 shrink-0 flex-col gap-3 overflow-y-auto border-b pb-3 lg:w-[45%] lg:border-b-0 lg:border-r lg:pb-0 lg:pr-3">
                {storagePreview?.type === "SSR" ? <SsrDetails stockReturn={storagePreview.document as SupplierStockReturnRow} />
                  : <PiDetails invoice={storagePreview?.document as PurchaseInvoiceRef || null} folderId={storagePreview?.folderId || ""} canEdit={permissions.canManageStorage} />}
              </aside>
              {previewFile && <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <select aria-label="Uploaded file" className="min-w-0 flex-1 rounded-md border bg-background p-2" value={previewFileId || ""} onChange={(event) => setPreviewFileId(event.target.value)}>{previewFiles.map((file) => <option key={file.id} value={file.id}>{file.displayName}</option>)}</select>
                  <a className="shrink-0 text-primary hover:underline" href={`/api/admin/purchasing/grn-storage/files?id=${encodeURIComponent(previewFile.id)}`}>Download</a>
                </div>
                <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-md border bg-muted/30">
                  {previewFile.mimeType.startsWith("image/") && !["heic", "tif", "tiff"].includes(previewFile.extension)
                    ? <Image src={`/api/admin/purchasing/grn-storage/files?id=${encodeURIComponent(previewFile.id)}&preview=1`}
                        alt={previewFile.displayName} fill unoptimized className="object-contain" />
                    : previewFile.mimeType === "application/pdf"
                      ? <iframe title={previewFile.displayName} className="h-full w-full" src={`/api/admin/purchasing/grn-storage/files?id=${encodeURIComponent(previewFile.id)}&preview=1`} />
                      : <p className="p-4 text-center text-sm text-muted-foreground">Preview is unavailable for this file type. Use Download to open it.</p>}
                </div>
              </div>}
            </div>}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(selectedPr)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedPr(null);
            setSelectedPrFocus(null);
          }
        }}
      >
        <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-4xl overflow-y-auto overscroll-contain border-border/70 bg-[linear-gradient(180deg,color-mix(in_srgb,var(--background)_94%,white),color-mix(in_srgb,var(--secondary)_10%,transparent))]">
          <DialogHeader>
            <div className="flex flex-col gap-2 pr-10">
              <div>
                <DialogTitle>{selectedPr?.name ?? "Purchase receipt"}</DialogTitle>
                <DialogDescription>
                  {selectedPr
                    ? `${selectedPr.supplierName ?? selectedPr.supplier} - ${formatDate(selectedPr.grnDate)}`
                    : "Purchase receipt details"}
                </DialogDescription>
              </div>
              {selectedPr?.erpUrl && (
                <a
                  href={selectedPr.erpUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex w-fit items-center gap-2 text-sm text-primary hover:underline"
                >
                  <ExternalLink className="size-4" />
                  Open in ERP
                </a>
              )}
            </div>
          </DialogHeader>
          {selectedPr && (
            <>
              <div className="grid gap-3 text-sm sm:grid-cols-3">
              <div>
                <div className="text-xs text-muted-foreground">Supplier</div>
                <div className="font-medium">{selectedPr.supplier}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">GRN By</div>
                <div className="font-medium">{selectedPr.grnBy ?? "-"}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Adjustment No</div>
                <div className="flex flex-col items-start gap-1 font-medium">
                  {selectedPrStockReturns.length > 0 ? selectedPrStockReturns.map((stockReturn) => (
                    <button
                      key={stockReturn.name}
                      type="button"
                      className="text-primary underline-offset-4 hover:underline"
                      onClick={() => {
                        setSelectedPr(null);
                        setSelectedSsr(stockReturn);
                      }}
                    >
                      {stockReturn.name}
                    </button>
                  )) : (
                    selectedPr.adjustmentNo ?? "-"
                  )}
                </div>
                {linkModeLabel(selectedPrStockReturn, selectedPr) && (
                  <div className="mt-1 text-xs text-muted-foreground">
                    {linkModeLabel(selectedPrStockReturn, selectedPr)}
                  </div>
                )}
              </div>
            </div>
              <GrnStageTimeline
                row={selectedPr}
                permissions={permissions}
                busyKey={busyKey}
                onRevert={(row, field) => mark(row, field, "revert")}
                onHandoverReceived={(row) => mark(row, "handoverAt", "handover_received")}
                onNotReceived={(row) => mark(row, "handoverAt", "not_received")}
                onValuationConfirmed={(row, invoiceName) => mark(row, "valuedAt", "valuation_confirmed", invoiceName)}
                onValuationUnconfirmed={(row) => mark(row, "valuedAt", "valuation_unconfirmed")}
                onApprovePayment={(row) => updatePayment(row, "approve")}
                onMarkPaymentPaid={(row) => updatePayment(row, "paid")}
              />
              {rowMissingIntercompanySsr(selectedPr) && (
                <details
                  className="rounded-lg border border-amber-400/35 bg-amber-500/10 p-3"
                  open={selectedPrFocus === "missing-ssr"}
                >
                  <summary className="cursor-pointer list-none">
                    <div className="flex items-start gap-2">
                      <TriangleAlert className="mt-0.5 size-4 text-amber-300" />
                      <div className="flex flex-col gap-1">
                        <div className="text-sm font-semibold">Missing SSR link</div>
                        <div className="text-xs text-amber-100/80">
                          This purchase receipt is from an intercompany supplier, but no supplier stock return is linked yet.
                        </div>
                      </div>
                    </div>
                  </summary>
                </details>
              )}
              {selectedPrStockReturn && (
                <details className="rounded-lg border bg-background/50 p-3" open={selectedPrFocus === "item-mismatch"}>
                  <summary className="cursor-pointer list-none">
                    <div className="flex flex-col gap-1">
                      <div className="text-sm font-semibold">
                        SSR/PR matched products {selectedPr.tallyPercentage == null ? "" : `(${selectedPr.tallyPercentage.toFixed(2)}%)`}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        100% means every SKU and quantity matches. Lower percentages mean missing, extra, or different quantities.
                      </div>
                    </div>
                  </summary>
                  <div className="mt-3 overflow-x-auto rounded-md border bg-background/70">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>SKU</TableHead>
                          <TableHead>Item Name</TableHead>
                          <TableHead className="text-right">PR Qty</TableHead>
                          <TableHead className="text-right">SSR Qty</TableHead>
                          <TableHead>Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {selectedPrMatchRows.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={5} className="h-16 text-center text-muted-foreground">
                              No linked SSR items found.
                            </TableCell>
                          </TableRow>
                        ) : (
                          selectedPrMatchRows.map((item) => (
                            <TableRow key={item.itemCode} className={item.matched ? undefined : "bg-amber-500/10"}>
                              <TableCell className="font-medium">{item.itemCode}</TableCell>
                              <TableCell>{item.itemName ?? "-"}</TableCell>
                              <TableCell className="text-right">{item.prQty}</TableCell>
                              <TableCell className="text-right">{item.ssrQty}</TableCell>
                              <TableCell>{item.matched ? "Matched" : "Mismatch"}</TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </details>
              )}
              {selectedPrStockReturn && (
                <PurchaseInvoicePriceTallyDetails
                  row={selectedPrLinkedPurchaseReceipts}
                  priceRows={selectedPrPriceRows}
                  defaultOpen={selectedPrFocus === "price-mismatch"}
                />
              )}
            </>
          )}
          <details className="rounded-lg border bg-background/50 p-3">
            <summary className="cursor-pointer list-none">
              <div className="flex flex-col gap-1">
                <div className="text-sm font-semibold">Purchase receipt items</div>
                <div className="text-xs text-muted-foreground">{selectedPr?.items.length ?? 0} items</div>
              </div>
            </summary>
            <div className="mt-3 overflow-x-auto rounded-lg border bg-background/60">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item Code</TableHead>
                    <TableHead>Item Name</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Stock Qty</TableHead>
                    <TableHead>Warehouse</TableHead>
                    <TableHead>UOM</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!selectedPr || selectedPr.items.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="h-20 text-center text-muted-foreground">
                        No items found.
                      </TableCell>
                    </TableRow>
                  ) : (
                    selectedPr.items.map((item) => (
                      <TableRow key={item.name}>
                        <TableCell className="font-medium">{item.itemCode}</TableCell>
                        <TableCell>{item.itemName ?? "-"}</TableCell>
                        <TableCell className="text-right">{item.qty}</TableCell>
                        <TableCell className="text-right">{item.stockQty ?? "-"}</TableCell>
                        <TableCell>{item.warehouse ?? "-"}</TableCell>
                        <TableCell>{item.stockUom ?? "-"}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </details>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(selectedSsr)} onOpenChange={(open) => !open && setSelectedSsr(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-4xl overflow-y-auto overscroll-contain border-border/70 bg-[linear-gradient(180deg,color-mix(in_srgb,var(--background)_94%,white),color-mix(in_srgb,var(--secondary)_10%,transparent))]">
          <DialogHeader>
            <div className="flex flex-col gap-2 pr-10">
              <div>
                <DialogTitle>{selectedSsr?.name ?? "Supplier stock return"}</DialogTitle>
                <DialogDescription>
                  {selectedSsr
                    ? `${selectedSsr.supplierName ?? selectedSsr.supplier} - ${formatDate(selectedSsr.returnDate ?? selectedSsr.creation)}`
                    : "Supplier stock return details"}
                </DialogDescription>
              </div>
              {selectedSsr?.erpUrl && (
                <a
                  href={selectedSsr.erpUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex w-fit items-center gap-2 text-sm text-primary hover:underline"
                >
                  <ExternalLink className="size-4" />
                  Open in ERP
                </a>
              )}
              {selectedSsrPurchaseReceipt && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-fit"
                  onClick={() => {
                    setSelectedSsr(null);
                    setSelectedPr(selectedSsrPurchaseReceipt);
                  }}
                >
                  Back to PR
                </Button>
              )}
            </div>
          </DialogHeader>
          {selectedSsrComparisonPurchaseReceipts.length > 0 && selectedSsr && (
            <div className="rounded-lg border bg-background/50 p-3">
              <div className="text-sm font-semibold">
                {selectedSsrLinkedPurchaseReceipts.length > 1 ? "Linked purchase receipts" : "Linked purchase receipt"}
              </div>
              <div className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
                <div>
                  <div className="text-xs text-muted-foreground">Linked PRs</div>
                  <div className="space-y-1">
                    {selectedSsrComparisonPurchaseReceipts.map((receipt) => (
                      <button
                        key={receipt.name}
                        type="button"
                        className="block font-medium text-primary underline-offset-4 hover:underline"
                        onClick={() => setSelectedPr(receipt)}
                      >
                        {receipt.name}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Supplier</div>
                  <div className="font-medium">{selectedSsrComparisonPurchaseReceipt?.supplierName ?? selectedSsrComparisonPurchaseReceipt?.supplier}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Combined tally</div>
                  <div className="mt-1 font-medium">
                    {selectedSsr.matchRecommendation?.percentage == null
                      ? "-"
                      : `${selectedSsr.matchRecommendation.percentage.toFixed(2)}%`}
                  </div>
                </div>
              </div>
            </div>
          )}
          {selectedSsrMatchRows.some((item) => !item.matched) && (
            <details className="rounded-lg border border-amber-400/60 bg-amber-500/10 p-3">
              <summary className="cursor-pointer list-none">
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-200">
                  <TriangleAlert className="size-4" />
                  Tally mismatch
                </div>
              </summary>
              <div className="mt-3 overflow-x-auto rounded-md border border-amber-400/40 bg-background/70">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>SKU</TableHead>
                      <TableHead>Item Name</TableHead>
                      <TableHead className="text-right">PR Qty</TableHead>
                      <TableHead className="text-right">SSR Qty</TableHead>
                      <TableHead className="text-right">Difference</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {selectedSsrMatchRows.filter((item) => !item.matched).map((item) => (
                      <TableRow key={item.itemCode}>
                        <TableCell className="font-medium">{item.itemCode}</TableCell>
                        <TableCell>{item.itemName ?? "-"}</TableCell>
                        <TableCell className="text-right">{item.prQty}</TableCell>
                        <TableCell className="text-right">{item.ssrQty}</TableCell>
                        <TableCell className="text-right">{item.prQty - item.ssrQty}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </details>
          )}
          {selectedSsr && selectedSsrComparisonPurchaseReceipt && (
            <div className="rounded-lg border bg-background/50 p-3">
              <div className="flex flex-col gap-1">
                <div className="text-sm font-semibold">
                  SSR/PR matched products{" "}
                  {selectedSsr.matchRecommendation ? `(${selectedSsr.matchRecommendation.percentage.toFixed(2)}%)` : ""}
                </div>
                <div className="text-xs text-muted-foreground">
                  Comparing against {selectedSsrComparisonPurchaseReceipts.map((receipt) => receipt.name).join(", ")}. 100% means every SKU and quantity matches.
                </div>
              </div>
              <div className="mt-3 overflow-x-auto rounded-md border bg-background/70">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>SKU</TableHead>
                      <TableHead>Item Name</TableHead>
                      <TableHead className="text-right">PR Qty</TableHead>
                      <TableHead className="text-right">SSR Qty</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {selectedSsrMatchRows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="h-16 text-center text-muted-foreground">
                          No comparable items found.
                        </TableCell>
                      </TableRow>
                    ) : (
                      selectedSsrMatchRows.map((item) => (
                        <TableRow key={item.itemCode} className={item.matched ? undefined : "bg-amber-500/10"}>
                          <TableCell className="font-medium">{item.itemCode}</TableCell>
                          <TableCell>{item.itemName ?? "-"}</TableCell>
                          <TableCell className="text-right">{item.prQty}</TableCell>
                          <TableCell className="text-right">{item.ssrQty}</TableCell>
                          <TableCell>{item.matched ? "Matched" : "Mismatch"}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
          {selectedSsrComparisonPurchaseReceipts.length > 0 && (
            <PurchaseInvoicePriceTallyDetails row={selectedSsrComparisonPurchaseReceipts} priceRows={selectedSsrPriceRows} />
          )}
          <details className="rounded-lg border bg-background/50 p-3">
            <summary className="cursor-pointer list-none">
              <div className="flex flex-col gap-1">
                <div className="text-sm font-semibold">Supplier stock return items</div>
                <div className="text-xs text-muted-foreground">{selectedSsr?.items.length ?? 0} items</div>
              </div>
            </summary>
            <div className="mt-3 overflow-x-auto rounded-lg border bg-background/60">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item Code</TableHead>
                  <TableHead>Item Name</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead>UOM</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!selectedSsr || selectedSsr.items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="h-20 text-center text-muted-foreground">
                      No items found.
                    </TableCell>
                  </TableRow>
                ) : (
                  selectedSsr.items.map((item) => (
                    <TableRow key={item.name}>
                      <TableCell className="font-medium">{item.itemCode}</TableCell>
                      <TableCell>{item.itemName ?? "-"}</TableCell>
                      <TableCell className="text-right">{item.qty}</TableCell>
                      <TableCell>{item.stockUom ?? "-"}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
            </div>
          </details>
        </DialogContent>
      </Dialog>    </div>
  );
}

