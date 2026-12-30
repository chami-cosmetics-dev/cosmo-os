"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Calendar, Check, ChevronsUpDown, Crown, Download, Loader2, Mail, MapPin, Phone, Search, ShieldCheck, Upload, UserRound, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { invoiceLineDisplayName, formatInvoiceCouponLabel, saleBusinessLabel } from "@/lib/customer-insight/invoices";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { appendInsightFilterList } from "@/lib/customer-insight/filter-query-params";
import {
  applyPurchasePerformanceView,
  parseMinPurchases,
  parsePurchasePerformanceSort,
  PURCHASE_PERFORMANCE_SORT_LABELS,
  PURCHASE_PERFORMANCE_SORTS,
  type PurchasePerformanceSort,
} from "@/lib/customer-insight/purchase-performance-view";
import { isNonProductInsightItem } from "@/lib/customer-insight/item-junk";
import { formatRemovedEmailLabel } from "@/lib/contacts/removed-email-label";
import {
  isCompletePhoneSearch,
  parseInsightPhoneSearchInput,
} from "@/lib/phone-lookup";
import {
  PRODUCT_ITEM_STATUS_CATEGORIES,
  PRODUCT_ITEM_STATUS_META,
} from "@/lib/product-item-status";
import {
  LOYALTY_GOLD_MIN,
  LOYALTY_PLATINUM_MIN,
} from "@/lib/customer-insight/loyalty-tier";
import {
  goldMilestoneRatio,
  progressBarFillRatio,
} from "@/lib/customer-insight/progress-bar";
import type {
  AllocatedFilterItemDto,
  CustomerInsightDto,
  SearchMatchDto,
  SeriesPointDto,
  TopItemDto,
} from "@/lib/customer-insight/types";
import {
  CONTACT_GENDER_OPTIONS,
  CONTACT_LANGUAGE_OPTIONS,
} from "@/lib/customer-insight/contact-profile-options";
import {
  CALL_CENTER_CATEGORY_VALUES,
  CALL_CENTER_OUTCOME_VALUES,
  CALL_CENTER_UNCONTACTED_CATEGORY,
} from "@/lib/contact-call-center-categories";
import { formatAppDate, formatAppDateTime } from "@/lib/format-datetime";
import {
  contactFirstNameError,
  splitContactName,
} from "@/lib/customer-insight/contact-name";
import { loyaltyProfileIncompleteMessage, getLoyaltyProfileMissingFields } from "@/lib/customer-insight/loyalty-profile-complete";
import { ManualLoyaltyDialog } from "@/app/(dashboard)/dashboard/customer-insight/manual-loyalty-dialog";
import { CallConversionCards } from "@/app/(dashboard)/dashboard/customer-insight/call-conversion-cards";
import { notify } from "@/lib/notify";
import {
  DUMP_HAS_MORE_HEADER,
  DUMP_NEXT_CURSOR_HEADER,
  DUMP_PAGE_CONTACTS_HEADER,
  DUMP_TOTAL_HEADER,
  dumpProgressPercent,
  parseContentDispositionFilename,
  parseDumpCountHeader,
  parseDumpFlagHeader,
  parseDumpTotalHeader,
} from "@/lib/reports/dump-download";
import { priorityLabelClass } from "@/components/organisms/item-trends/priority-label";
import { cn } from "@/lib/utils";

const CHART_BLUE = "#3b82f6";

function loyaltyEligibleCopy(eligibility: {
  suggestedTier: "gold" | "platinum";
  kind: "new" | "upgrade";
}) {
  const next = eligibility.suggestedTier === "platinum" ? "Platinum" : "Gold";
  if (eligibility.kind === "upgrade") {
    return "Eligible for Platinum (currently Gold)";
  }
  return `Eligible for ${next} (still Standard)`;
}

function loyaltyNotInterestedCopy(reason?: string | null) {
  const trimmed = reason?.trim();
  return trimmed ? `Not interested · ${trimmed}` : "Not interested";
}

function formatCancellation(
  cancellation: CustomerInsightDto["cancellation"]
) {
  if (!cancellation || cancellation.orderCount === 0) return null;
  return `${cancellation.percent}% cancelled (${cancellation.cancelledCount} of ${cancellation.orderCount})`;
}

function formatMoney(amount: number, currency = "LKR") {
  return `${currency} ${new Intl.NumberFormat("en-LK", {
    maximumFractionDigits: 0,
  }).format(amount)}`;
}

function formatAmount(value: string | number, currency?: string | null) {
  const n = typeof value === "number" ? value : Number.parseFloat(value);
  if (Number.isNaN(n)) return String(value);
  const formatted = n.toLocaleString("en-LK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency ? `${formatted} ${currency}` : formatted;
}

function vatStatusBadgeClass(status: string) {
  const key = status.trim().toLowerCase().replace(/[_-]+/g, " ");
  if (key === "vat") {
    return "bg-emerald-500/25 text-emerald-800 ring-emerald-500/60 dark:bg-emerald-400/25 dark:text-emerald-100";
  }
  if (key === "non vat" || key === "nonvat") {
    return "bg-slate-500/20 text-slate-800 ring-slate-500/50 dark:bg-slate-400/20 dark:text-slate-100";
  }
  return "bg-amber-500/25 text-amber-800 ring-amber-500/60 dark:bg-amber-400/25 dark:text-amber-100";
}

function LineCatalogBadges({
  priority,
  vatStatus,
}: {
  priority?: string | null;
  vatStatus?: string | null;
}) {
  if (!priority && !vatStatus) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {priority ? (
        <span
          className={cn(
            "inline-flex max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset",
            priorityLabelClass(priority),
          )}
        >
          {priority}
        </span>
      ) : null}
      {vatStatus ? (
        <span
          className={cn(
            "inline-flex max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset",
            vatStatusBadgeClass(vatStatus),
          )}
        >
          {vatStatus}
        </span>
      ) : null}
    </div>
  );
}

function formatChartAxis(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(0)}K`;
  return String(Math.round(value));
}

function formatMonthLabel(monthKey: string) {
  const [y, m] = monthKey.split("-");
  const year = Number(y);
  const month = Number(m);
  if (!year || !month || month < 1 || month > 12) return monthKey;
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-LK", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });
}

function formatDob(
  year: number | null | undefined,
  month: number | null | undefined,
  day: number | null | undefined
) {
  if (!year && !month && !day) return "—";
  const parts = [
    day != null ? String(day).padStart(2, "0") : "??",
    month != null ? String(month).padStart(2, "0") : "??",
    year != null ? String(year) : "????",
  ];
  return parts.join("/");
}

function tierBadgeClass(key: CustomerInsightDto["loyalty"]["key"]) {
  if (key === "gold")
    return "bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950 dark:text-amber-100 dark:border-amber-700";
  if (key === "platinum")
    return "bg-slate-200 text-slate-900 border-slate-400 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-500";
  return "bg-muted text-muted-foreground";
}

function initialFromName(name: string | null | undefined) {
  const trimmed = name?.trim();
  if (!trimmed) return "?";
  return trimmed.charAt(0).toUpperCase();
}

function formatMemberSince(iso: string | null | undefined) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-LK", { month: "short", year: "numeric" });
}

/**
 * `contact.lastPurchaseAt` is newest completed Cosmo/Adapt invoice created date
 * (same as Invoice history Date), not delivery-complete or ContactMaster stamp.
 */
function formatLastPurchased(lastPurchaseAt: string | null, emptyLabel: string) {
  return lastPurchaseAt ? formatAppDate(lastPurchaseAt, "—") : emptyLabel;
}

function truncateLabel(value: string, max = 18) {
  const t = value.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1)}…`;
}

function DetailField({
  label,
  value,
  className,
}: {
  label: string;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <div className="mt-1 text-sm font-medium text-foreground break-words">
        {value || "—"}
      </div>
    </div>
  );
}

function contactPhoneList(contact: {
  phoneNumber: string | null;
  phones?: string[] | null;
}) {
  if (contact.phones?.length) return contact.phones;
  return [contact.phoneNumber].filter(Boolean) as string[];
}

function InsightChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{
    value?: number | string;
    name?: string;
    payload?: Record<string, unknown>;
  }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload ?? {};
  const title =
    (typeof row.name === "string" && row.name) ||
    (typeof row.month === "string" && formatMonthLabel(row.month)) ||
    String(label ?? "");
  const spend = Number(payload[0]?.value ?? row.spend ?? 0);
  const quantity = typeof row.quantity === "number" ? row.quantity : null;
  const orderCount = typeof row.orderCount === "number" ? row.orderCount : null;

  return (
    <div className="max-w-[220px] rounded-md border border-border bg-popover px-2.5 py-2 text-xs shadow-md">
      <p className="font-medium leading-snug text-popover-foreground break-words">{title}</p>
      <p className="mt-1 tabular-nums text-muted-foreground">
        {formatMoney(spend)}
        {quantity != null ? ` · qty ${quantity}` : null}
        {orderCount != null
          ? ` · ${orderCount} invoice${orderCount === 1 ? "" : "s"}`
          : null}
      </p>
    </div>
  );
}

type ProfileForm = {
  firstName: string;
  lastName: string;
  email: string;
  addPhoneNumber: string;
  gender: string;
  language: string;
  address: string;
  city: string;
  birthYear: string;
  birthMonth: string;
  birthDay: string;
};

const BIRTH_MONTH_OPTIONS = Array.from({ length: 12 }, (_, index) => index + 1);
const BIRTH_DAY_OPTIONS = Array.from({ length: 31 }, (_, index) => index + 1);

function birthPartsToForm(
  year: number | null | undefined,
  month: number | null | undefined,
  day: number | null | undefined
) {
  return {
    birthYear: year != null && year >= 1900 && year <= 2100 ? String(year) : "",
    birthMonth: month != null && month >= 1 && month <= 12 ? String(month) : "",
    birthDay: day != null && day >= 1 && day <= 31 ? String(day) : "",
  };
}

function formBirthPartsToDb(form: Pick<ProfileForm, "birthYear" | "birthMonth" | "birthDay">) {
  const birthMonth = form.birthMonth ? Number(form.birthMonth) : null;
  const birthDay = form.birthDay ? Number(form.birthDay) : null;
  const yearText = form.birthYear.trim();
  const birthYear =
    yearText && Number.isFinite(Number(yearText)) ? Number(yearText) : null;
  return { birthYear, birthMonth, birthDay };
}

type InsightSelectOption = {
  value: string;
  label: string;
  sku?: string;
  keywords?: string;
};

type CallQueueRow = {
  contactId: string;
  name: string;
  phoneNumber: string | null;
  assignedMerchant: string | null;
  lifetimeTotal: number;
  lastPurchaseAt: string | null;
  firstPurchaseAt?: string | null;
  lastContactedAt: string | null;
  callUpdateStatus?: string;
  queued: boolean;
  hidden?: boolean;
  hideReason?: string | null;
  newlyAllocatedBadge?: boolean;
  loyaltyOutreachStatus?: string | null;
  loyaltyStage?: string | null;
};

function formatQueueDate(value: string | null) {
  return value ? formatAppDate(value) : "Never";
}

function normalizeSelectOptions(
  options: string[] | InsightSelectOption[]
): InsightSelectOption[] {
  return options.map((option) =>
    typeof option === "string"
      ? { value: option, label: option }
      : { ...option, keywords: option.keywords ?? "" }
  );
}

function InsightSearchableMultiSelect({
  values,
  options,
  placeholder,
  searchPlaceholder,
  allLabel = "Any",
  disabled,
  disableLocalFilter,
  onChange,
  onQueryChange,
}: {
  values: string[];
  options: string[] | InsightSelectOption[];
  placeholder: string;
  searchPlaceholder: string;
  allLabel?: string;
  disabled?: boolean;
  disableLocalFilter?: boolean;
  onChange: (next: string[]) => void;
  onQueryChange?: (q: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const normalized = normalizeSelectOptions(options);
  const selected = values
    .map(
      (value) =>
        normalized.find((option) => option.value === value) ?? {
          value,
          label: value,
          sku: undefined,
          keywords: "",
        }
    )
    .filter(Boolean);

  const triggerLabel =
    selected.length === 0
      ? allLabel
      : selected.length === 1
        ? selected[0]?.sku
          ? `${selected[0].label} · ${selected[0].sku}`
          : selected[0]?.label
        : `${selected.length} selected`;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) onQueryChange?.("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="border-input h-9 w-full justify-between px-3 font-normal"
        >
          <span
            className={cn(
              "min-w-0 truncate text-left",
              selected.length === 0 && "text-muted-foreground"
            )}
            title={selected.map((option) => option.label).join(", ") || allLabel}
          >
            {triggerLabel}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[min(var(--radix-popover-trigger-width),100vw)] min-w-[22rem] p-0"
        align="start"
      >
        <Command shouldFilter={!disableLocalFilter}>
          <CommandInput
            placeholder={searchPlaceholder}
            onValueChange={(q) => onQueryChange?.(q)}
          />
          <CommandList>
            <CommandEmpty>No matches.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value={allLabel}
                onSelect={() => {
                  onChange([]);
                }}
              >
                <Check className={cn("size-4", values.length === 0 ? "opacity-100" : "opacity-0")} />
                {allLabel}
              </CommandItem>
              {normalized.map((option) => {
                const checked = values.includes(option.value);
                return (
                  <CommandItem
                    key={option.value}
                    value={`${option.label} ${option.sku ?? ""} ${option.keywords ?? ""}`.trim()}
                    onSelect={() => {
                      onChange(
                        checked
                          ? values.filter((value) => value !== option.value)
                          : [...values, option.value]
                      );
                    }}
                    className="items-start"
                  >
                    <Check
                      className={cn(
                        "mt-0.5 size-4 shrink-0",
                        checked ? "opacity-100" : "opacity-0"
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{option.label}</span>
                      {option.sku ? (
                        <span className="text-muted-foreground block truncate text-xs">
                          SKU: {option.sku}
                        </span>
                      ) : null}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

async function fetchAllocationContactsExportPage(url: string): Promise<Response> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        credentials: "include",
        cache: "no-store",
        signal: AbortSignal.timeout(120_000),
      });
      if (res.ok || (res.status < 500 && res.status !== 429)) return res;
      lastError = new Error(`Export page failed (${res.status})`);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error("Export page failed");
    }
  }
  throw lastError ?? new Error("Export page failed");
}

function InsightSearchableSelect({
  value,
  options,
  placeholder,
  searchPlaceholder,
  allLabel = "Any",
  disabled,
  disableLocalFilter,
  onChange,
  onQueryChange,
}: {
  value: string;
  options: string[] | InsightSelectOption[];
  placeholder: string;
  searchPlaceholder: string;
  allLabel?: string;
  disabled?: boolean;
  disableLocalFilter?: boolean;
  onChange: (next: string) => void;
  onQueryChange?: (q: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const normalized = normalizeSelectOptions(options);
  const selected =
    normalized.find((option) => option.value === value) ??
    (value
      ? { value, label: value, sku: undefined, keywords: "" }
      : undefined);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) onQueryChange?.("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="border-input h-9 w-full justify-between px-3 font-normal"
        >
          <span
            className={cn("min-w-0 truncate text-left", !selected && "text-muted-foreground")}
            title={
              selected
                ? selected.sku
                  ? `${selected.label} · ${selected.sku}`
                  : selected.label
                : allLabel
            }
          >
            {selected?.label ?? allLabel}
            {selected?.sku ? (
              <span className="text-muted-foreground"> · {selected.sku}</span>
            ) : null}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[min(var(--radix-popover-trigger-width),100vw)] min-w-[22rem] p-0"
        align="start"
      >
        <Command shouldFilter={!disableLocalFilter}>
          <CommandInput
            placeholder={searchPlaceholder}
            onValueChange={(q) => onQueryChange?.(q)}
          />
          <CommandList>
            <CommandEmpty>No matches.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value={allLabel}
                onSelect={() => {
                  onChange("");
                  setOpen(false);
                }}
              >
                <Check className={cn("size-4", !value ? "opacity-100" : "opacity-0")} />
                {allLabel}
              </CommandItem>
              {normalized.map((option) => (
                <CommandItem
                  key={option.value}
                  value={`${option.label} ${option.sku ?? ""} ${option.keywords ?? ""}`.trim()}
                  onSelect={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                  className="items-start"
                >
                  <Check
                    className={cn(
                      "mt-0.5 size-4 shrink-0",
                      value === option.value ? "opacity-100" : "opacity-0"
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{option.label}</span>
                    {option.sku ? (
                      <span className="text-muted-foreground block truncate text-xs">
                        SKU: {option.sku}
                      </span>
                    ) : null}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function CustomerInsightPanel({
  canFilterAllContacts = false,
  canExportFilteredCsv = false,
  canAddContactPhone = false,
  canManageLoyalty = false,
  canAssignLoyalty = false,
  canManualLoyaltyOverride = false,
  initialContactId = null,
  initialEdit = false,
}: {
  canFilterAllContacts?: boolean;
  canExportFilteredCsv?: boolean;
  /** contacts.merge — link extra phones (old numbers kept). */
  canAddContactPhone?: boolean;
  canManageLoyalty?: boolean;
  canAssignLoyalty?: boolean;
  canManualLoyaltyOverride?: boolean;
  initialContactId?: string | null;
  initialEdit?: boolean;
}) {
  const [phone, setPhone] = useState("");
  const [insightTab, setInsightTab] = useState("filters");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [manualLoyaltyOpen, setManualLoyaltyOpen] = useState(false);
  const [matches, setMatches] = useState<SearchMatchDto[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [searched, setSearched] = useState(false);
  const [insight, setInsight] = useState<CustomerInsightDto | null>(null);
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const [invoicePage, setInvoicePage] = useState(1);
  const [itemFilter, setItemFilter] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [profileForm, setProfileForm] = useState<ProfileForm | null>(null);
  const [filterBrands, setFilterBrands] = useState<string[]>([]);
  const [brandOptions, setBrandOptions] = useState<string[]>([]);
  const [filterItems, setFilterItems] = useState<string[]>([]);
  const [filterItemStatuses, setFilterItemStatuses] = useState<string[]>([]);
  const itemStatusOptions = useMemo(
    () =>
      PRODUCT_ITEM_STATUS_CATEGORIES.filter((c) => c !== "UNCATEGORIZED").map(
        (value) => ({
          value,
          label: PRODUCT_ITEM_STATUS_META[value].label,
        })
      ),
    []
  );
  const [itemOptions, setItemOptions] = useState<InsightSelectOption[]>([]);
  const [itemSearch, setItemSearch] = useState("");
  const [itemSearchDebounced, setItemSearchDebounced] = useState("");
  const [filterCity, setFilterCity] = useState("");
  const [cityOptions, setCityOptions] = useState<string[]>([]);
  const [filterAssignedMerchant, setFilterAssignedMerchant] = useState("");
  const [merchantOptions, setMerchantOptions] = useState<InsightSelectOption[]>([]);
  const [queueMerchantOptions, setQueueMerchantOptions] = useState<InsightSelectOption[]>([]);
  const [filterPurchaseLocationId, setFilterPurchaseLocationId] = useState("");
  const [locationOptions, setLocationOptions] = useState<InsightSelectOption[]>([]);
  const [filterOsRegLocation, setFilterOsRegLocation] = useState("");
  const [osRegAssignedMerchant, setOsRegAssignedMerchant] = useState("");
  const [osRegLocationOptions, setOsRegLocationOptions] = useState<InsightSelectOption[]>([]);
  const [osRegResults, setOsRegResults] = useState<AllocatedFilterItemDto[] | null>(
    null
  );
  const [osRegTotal, setOsRegTotal] = useState(0);
  const [osRegIncludeNew, setOsRegIncludeNew] = useState(true);
  const [osRegIncludeAlready, setOsRegIncludeAlready] = useState(true);
  const [filterBirthdayFrom, setFilterBirthdayFrom] = useState("");
  const [filterBirthdayTo, setFilterBirthdayTo] = useState("");
  const [filterLastFrom, setFilterLastFrom] = useState("");
  const [filterLastTo, setFilterLastTo] = useState("");
  const [filterAllocatedFrom, setFilterAllocatedFrom] = useState("");
  const [filterAllocatedTo, setFilterAllocatedTo] = useState("");
  const [filterLoyaltyRegFrom, setFilterLoyaltyRegFrom] = useState("");
  const [filterLoyaltyRegTo, setFilterLoyaltyRegTo] = useState("");
  const [filterNotInterestedInLoyalty, setFilterNotInterestedInLoyalty] =
    useState(false);
  const [filterNoPurchaseFrom, setFilterNoPurchaseFrom] = useState("");
  const [filterNoPurchaseTo, setFilterNoPurchaseTo] = useState("");
  const [filterPurchasedFrom, setFilterPurchasedFrom] = useState("");
  const [filterPurchasedTo, setFilterPurchasedTo] = useState("");
  const [filterCallUpdateStatus, setFilterCallUpdateStatus] = useState("");
  const [filterCustomerType, setFilterCustomerType] = useState("");
  const [filterMin, setFilterMin] = useState("");
  const [filterMax, setFilterMax] = useState("");
  const [filterResults, setFilterResults] = useState<AllocatedFilterItemDto[] | null>(
    null
  );
  const [filterTotal, setFilterTotal] = useState(0);
  const [filterPage, setFilterPage] = useState(1);
  const filterPageSize = 25;
  const [contactHistory, setContactHistory] = useState<
    Array<{
      id: string;
      createdAt: string;
      merchantName: string | null;
      category: string | null;
      remark: string | null;
      outcome: string | null;
    }>
  >([]);
  const [callOutcome, setCallOutcome] = useState<string>(
    CALL_CENTER_UNCONTACTED_CATEGORY,
  );
  const [contactRemark, setContactRemark] = useState("");
  const [notInterestedOpen, setNotInterestedOpen] = useState(false);
  const [notInterestedReason, setNotInterestedReason] = useState("");
  const [loyaltyQueue, setLoyaltyQueue] = useState<
    Array<{
      contactId: string;
      name: string;
      phoneNumber: string | null;
      lifetimeTotal: number;
      suggestedTier: "gold" | "platinum" | null;
      eligibleGroup: string | null;
      suggestionKind?: "new" | "upgrade" | null;
      currentAssignedTier?: "gold" | "platinum" | null;
      erpGroup: string | null;
      shopifyTag: string | null;
      assignedMerchant: string | null;
      missingProfileFields: string[];
    }>
  >([]);
  const [myCallQueue, setMyCallQueue] = useState<CallQueueRow[]>([]);
  const [allocationContactsMerchant, setAllocationContactsMerchant] = useState("");
  const [queueMerchant, setQueueMerchant] = useState("");
  const [queueCandidates, setQueueCandidates] = useState<CallQueueRow[] | null>(null);
  const [queueCandidateTotal, setQueueCandidateTotal] = useState(0);
  const [queueCandidatePage, setQueueCandidatePage] = useState(1);
  const queueCandidatePageSize = 50;
  const [queueSelectedIds, setQueueSelectedIds] = useState<string[]>([]);
  const [queuePushGold, setQueuePushGold] = useState(false);
  const [queuePushPlatinum, setQueuePushPlatinum] = useState(false);
  const [queueLoyalty, setQueueLoyalty] = useState("");
  const [queueLastPurchaseFrom, setQueueLastPurchaseFrom] = useState("");
  const [queueLastPurchaseTo, setQueueLastPurchaseTo] = useState("");
  const [queueAllocatedFrom, setQueueAllocatedFrom] = useState("");
  const [queueAllocatedTo, setQueueAllocatedTo] = useState("");
  const [queueBrands, setQueueBrands] = useState<string[]>([]);
  const [queueAssignedFrom, setQueueAssignedFrom] = useState("");
  const [queueAssignedTo, setQueueAssignedTo] = useState("");
  const [queueNotContacted, setQueueNotContacted] = useState(false);
  const [queueNotInterestedInLoyalty, setQueueNotInterestedInLoyalty] =
    useState(false);
  const [queueNotAllocated, setQueueNotAllocated] = useState(false);
  const [queueCallUpdateStatus, setQueueCallUpdateStatus] = useState("");
  const [queueHideFilter, setQueueHideFilter] = useState<"all" | "eligible" | "hidden">(
    "all"
  );
  const [queueBrandOptions, setQueueBrandOptions] = useState<InsightSelectOption[]>([]);
  const [queueSelectCount, setQueueSelectCount] = useState("");
  const [queueEligibleTotal, setQueueEligibleTotal] = useState(0);
  const [queueAllocatedTotal, setQueueAllocatedTotal] = useState(0);
  const [queueReport, setQueueReport] = useState<{
    mode?: "sales" | "unallocated";
    total?: number;
    rows: Array<{
      queueId?: string;
      contactId?: string;
      name: string;
      phoneNumber: string | null;
      lastContactedAt?: string | null;
      firstPurchaseAt?: string | null;
      merchantLabel?: string;
      assignedAt?: string;
      status?: string;
      category?: string | null;
      lifetimeTotalAtAssign?: number;
      salesAfterAssignment?: number;
      salesAfterContact?: number;
      loyaltyStage?: string | null;
      remark?: string | null;
    }>;
    byMerchant: Array<{
      merchantLabel: string;
      assignedCount: number;
      contactedCount: number;
      salesAfterAssignment: number;
      salesAfterContact: number;
    }>;
  } | null>(null);
  const [loyaltyAssignedMerchant, setLoyaltyAssignedMerchant] = useState("");
  const [loyaltyEligibleSummary, setLoyaltyEligibleSummary] = useState<{
    company: { pending: number; mtdUpdated: number };
    merchants: Array<{
      merchantLabel: string;
      pending: number;
      mtdUpdated: number;
    }>;
  } | null>(null);
  const todayIsoDate = () => {
    const now = new Date();
    const offset = now.getTimezoneOffset();
    const local = new Date(now.getTime() - offset * 60 * 1000);
    return local.toISOString().slice(0, 10);
  };
  const [allocationDateFrom, setAllocationDateFrom] = useState(todayIsoDate);
  const [allocationDateTo, setAllocationDateTo] = useState(todayIsoDate);
  const [allocationSummary, setAllocationSummary] = useState<{
    rows: Array<{
      merchantValue: string;
      merchantLabel: string;
      platinum: number;
      gold: number;
      other: number;
      total: number;
      completeCount: number;
      completePercent: number;
      dateRangeStats?: {
        callsTaken: number;
        birthdayCount: number;
        birthdayPercent: number;
        emailCount: number;
        emailPercent: number;
      };
    }>;
    allocatedTotal: number;
    unallocatedCount: number;
    contactTotal: number;
  } | null>(null);

  type PurchaseCountPreset =
    | "today"
    | "1-30"
    | "31-90"
    | "91-180"
    | "181-365"
    | "over-365"
    | "custom";

  const [purchaseAssignedMerchant, setPurchaseAssignedMerchant] = useState("");
  const [purchasePreset, setPurchasePreset] = useState<PurchaseCountPreset>("today");
  const [purchaseCustomFrom, setPurchaseCustomFrom] = useState("");
  const [purchaseCustomTo, setPurchaseCustomTo] = useState("");
  const [purchaseCountSummary, setPurchaseCountSummary] = useState<{
    rows: Array<{
      merchantValue: string;
      merchantLabel: string;
      allocation: { platinum: number; gold: number; other: number; total: number };
      purchaseCount: { platinum: number; gold: number; other: number; total: number };
      purchaseChannel?: {
        byMerchant: number;
        byOther: number;
        byMerchantPercent: number;
        byOtherPercent: number;
      };
    }>;
  } | null>(null);
  const [purchaseSortBy, setPurchaseSortBy] = useState<PurchasePerformanceSort>("default");
  /** Raw input text so the box can be cleared while typing; parsed to >= 0. */
  const [purchaseMinPurchasesInput, setPurchaseMinPurchasesInput] = useState("0");
  const purchaseMinPurchases = parseMinPurchases(purchaseMinPurchasesInput);
  const visiblePurchaseCountRows = useMemo(
    () =>
      purchaseCountSummary
        ? applyPurchasePerformanceView(purchaseCountSummary.rows, {
            assignedMerchant: purchaseAssignedMerchant,
            sortBy: purchaseSortBy,
            minPurchases: purchaseMinPurchases,
          })
        : [],
    [purchaseCountSummary, purchaseAssignedMerchant, purchaseSortBy, purchaseMinPurchases]
  );
  const invoicesRef = useRef<HTMLDivElement>(null);
  const detailsRef = useRef<HTMLDivElement>(null);
  const queueImportInputRef = useRef<HTMLInputElement>(null);

  const isBusy = busyKey !== null;
  const isOwner = insight?.visibility === "owner";
  const cancellationLabel = formatCancellation(insight?.cancellation);
  /** Exact-phone limited view still gets purchase lines + top items. */
  const showPurchaseLines = Boolean(insight);
  const showTopItemsChart =
    isOwner || insight?.visibility === "limited";

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `/api/admin/customer-insight/filter-options?type=brands`
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || cancelled) return;
        const brands = Array.isArray(data.brands)
          ? (data.brands as unknown[]).filter((b): b is string => typeof b === "string")
          : Array.isArray(data.options)
            ? (data.options as Array<{ value?: string }>)
                .map((o) => o.value)
                .filter((b): b is string => typeof b === "string")
            : [];
        setBrandOptions(brands);
      } catch {
        // Options optional
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => setItemSearchDebounced(itemSearch), 250);
    return () => window.clearTimeout(t);
  }, [itemSearch]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const params = new URLSearchParams({ type: "items" });
        appendInsightFilterList(params, "brand", filterBrands);
        if (itemSearchDebounced.trim()) params.set("q", itemSearchDebounced.trim());
        const res = await fetch(
          `/api/admin/customer-insight/filter-options?${params.toString()}`
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || cancelled) return;
        const items = Array.isArray(data.options)
          ? (data.options as Array<{ value?: string; label?: string; sku?: string | null }>)
              .filter((o): o is { value: string; label?: string; sku?: string | null } =>
                typeof o.value === "string"
              )
              .map((o) => ({
                value: o.value,
                label: o.label ?? o.value,
                sku: o.sku?.trim() || undefined,
                keywords: o.sku?.trim() ?? "",
              }))
              .filter(
                (o) =>
                  !isNonProductInsightItem({
                    title: o.label,
                    sku: o.sku,
                  })
              )
          : [];
        setItemOptions(items);
      } catch {
        // optional
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [filterBrands, itemSearchDebounced]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `/api/admin/customer-insight/filter-options?type=cities`
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || cancelled) return;
        const cities = Array.isArray(data.options)
          ? (data.options as Array<{ value?: string }>)
              .map((o) => o.value)
              .filter((c): c is string => typeof c === "string")
          : [];
        setCityOptions(cities);
      } catch {
        // optional
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!canExportFilteredCsv) return;
    let cancelled = false;
    void (async () => {
      try {
        const [merchantsRes, queueMerchantsRes, locationsRes, brandsRes, osRegRes] = await Promise.all([
          fetch(`/api/admin/customer-insight/filter-options?type=merchants`),
          fetch(
            `/api/admin/customer-insight/filter-options?type=call-queue-merchants`
          ),
          fetch(`/api/admin/customer-insight/filter-options?type=locations`),
          fetch(`/api/admin/customer-insight/filter-options?type=brands`),
          fetch(`/api/admin/customer-insight/filter-options?type=os-reg-locations`),
        ]);
        const merchantsData = await merchantsRes.json().catch(() => ({}));
        const queueMerchantsData = await queueMerchantsRes.json().catch(() => ({}));
        const locationsData = await locationsRes.json().catch(() => ({}));
        const brandsData = await brandsRes.json().catch(() => ({}));
        const osRegData = await osRegRes.json().catch(() => ({}));
        if (cancelled) return;
        if (merchantsRes.ok && Array.isArray(merchantsData.options)) {
          setMerchantOptions(
            (merchantsData.options as Array<{ value?: string; label?: string }>)
              .filter((o): o is { value: string; label?: string } => typeof o.value === "string")
              .map((o) => ({ value: o.value, label: o.label ?? o.value }))
          );
        }
        if (queueMerchantsRes.ok && Array.isArray(queueMerchantsData.options)) {
          setQueueMerchantOptions(
            (queueMerchantsData.options as Array<{ value?: string; label?: string }>)
              .filter((o): o is { value: string; label?: string } => typeof o.value === "string")
              .map((o) => ({ value: o.value, label: o.label ?? o.value }))
          );
        } else if (!queueMerchantsRes.ok) {
          notify.error(
            typeof queueMerchantsData.error === "string"
              ? queueMerchantsData.error
              : "Failed to load merchant list."
          );
        }
        if (locationsRes.ok && Array.isArray(locationsData.options)) {
          setLocationOptions(
            (locationsData.options as Array<{ value?: string; label?: string }>)
              .filter((o): o is { value: string; label?: string } => typeof o.value === "string")
              .map((o) => ({ value: o.value, label: o.label ?? o.value }))
          );
        }
        if (brandsRes.ok && Array.isArray(brandsData.options)) {
          setQueueBrandOptions(
            (brandsData.options as Array<{ value?: string; label?: string }>)
              .filter((o): o is { value: string; label?: string } => typeof o.value === "string")
              .map((o) => ({ value: o.value, label: o.label ?? o.value }))
          );
        }
        if (osRegRes.ok && Array.isArray(osRegData.options)) {
          setOsRegLocationOptions(
            (osRegData.options as Array<{ value?: string; label?: string }>)
              .filter((o): o is { value: string; label?: string } => typeof o.value === "string")
              .map((o) => ({ value: o.value, label: o.label ?? o.value }))
          );
        }
      } catch {
        // optional
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canExportFilteredCsv]);

  useEffect(() => {
    if (!canExportFilteredCsv) return;
    void loadAllocationSummary({ silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once for admin
  }, [canExportFilteredCsv]);

  useEffect(() => {
    if (!canExportFilteredCsv) return;
    const timer = window.setTimeout(() => {
      void loadPurchaseCountSummary({ silent: true });
    }, 500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once for admin
  }, [canExportFilteredCsv]);

  async function loadAllocationSummary(opts?: { silent?: boolean }) {
    if (!canExportFilteredCsv) return;
    if (!opts?.silent) setBusyKey("allocation-summary");
    try {
      const params = new URLSearchParams();
      const from = allocationDateFrom.trim() || todayIsoDate();
      const to = allocationDateTo.trim() || todayIsoDate();
      params.set("from", from);
      params.set("to", to);
      const qs = params.toString();
      const res = await fetch(
        `/api/admin/customer-insight/allocation-summary${qs ? `?${qs}` : ""}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (!opts?.silent) {
          notify.error(data.error ?? "Failed to load allocation counts.");
        }
        return;
      }
      setAllocationSummary({
        rows: Array.isArray(data.rows) ? data.rows : [],
        allocatedTotal:
          typeof data.allocatedTotal === "number" ? data.allocatedTotal : 0,
        unallocatedCount:
          typeof data.unallocatedCount === "number" ? data.unallocatedCount : 0,
        contactTotal:
          typeof data.contactTotal === "number" ? data.contactTotal : 0,
      });
    } catch {
      if (!opts?.silent) notify.error("Failed to load allocation counts.");
    } finally {
      if (!opts?.silent) setBusyKey(null);
    }
  }

  function buildPurchaseCountParams() {
    const params = new URLSearchParams();
    params.set("purchasePreset", purchasePreset);
    if (purchasePreset === "custom") {
      if (purchaseCustomFrom.trim()) params.set("purchaseFrom", purchaseCustomFrom.trim());
      if (purchaseCustomTo.trim()) params.set("purchaseTo", purchaseCustomTo.trim());
    }
    return params;
  }

  async function loadPurchaseCountSummary(opts?: { silent?: boolean }) {
    if (!canExportFilteredCsv) return;
    if (!opts?.silent) setBusyKey("purchase-count-summary");
    try {
      const params = buildPurchaseCountParams();
      const res = await fetch(
        `/api/admin/customer-insight/allocation-summary?${params.toString()}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (!opts?.silent) {
          notify.error(data.error ?? "Failed to load purchase counts.");
        }
        return;
      }
      setPurchaseCountSummary({
        rows: Array.isArray(data.purchaseCount?.rows) ? data.purchaseCount.rows : [],
      });
    } catch {
      if (!opts?.silent) notify.error("Failed to load purchase counts.");
    } finally {
      if (!opts?.silent) setBusyKey(null);
    }
  }

  async function exportAllocationSummaryCsv() {
    if (!canExportFilteredCsv) return;
    setBusyKey("allocation-summary-export");
    try {
      const params = new URLSearchParams();
      params.set("report", "data-collection");
      const from = allocationDateFrom.trim() || todayIsoDate();
      const to = allocationDateTo.trim() || todayIsoDate();
      params.set("from", from);
      params.set("to", to);
      const res = await fetch(
        `/api/admin/customer-insight/allocation-summary/export?${params.toString()}`,
        { credentials: "include" }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify.error(data.error ?? "Export failed");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "insight-merchant-data-collection.csv";
      a.click();
      URL.revokeObjectURL(url);
      notify.success("Data collection downloaded.");
    } catch {
      notify.error("Export failed");
    } finally {
      setBusyKey(null);
    }
  }

  async function exportAllocationContactsCsv() {
    if (!canExportFilteredCsv) return;
    setBusyKey("allocation-contacts-export");
    const toastId = "allocation-contacts-export";
    notify.loading("Preparing allocation contacts…", toastId);
    try {
      const chunks: BlobPart[] = [];
      let after = "";
      let includeHeader = true;
      let expectedRows = 0;
      let receivedContacts = 0;
      const slug = allocationContactsMerchant
        .trim()
        .replace(/[^a-zA-Z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40);
      let fileName = `insight-merchant-allocation-contacts-${
        allocationContactsMerchant.trim() ? slug || "merchant" : "all"
      }.csv`;
      let lastNotified = -1;
      const MAX_PAGES = 500;
      const merchant = allocationContactsMerchant.trim();

      for (let page = 0; page < MAX_PAGES; page += 1) {
        const params = new URLSearchParams();
        params.set("format", "contacts");
        if (merchant) params.set("assignedMerchant", merchant);
        params.set("page", String(page));
        if (after) params.set("after", after);
        if (!includeHeader) params.set("header", "0");

        const res = await fetchAllocationContactsExportPage(
          `/api/admin/customer-insight/allocation-summary/export?${params.toString()}`
        );
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          notify.error(data.error ?? "Export failed", toastId);
          return;
        }

        expectedRows =
          parseDumpTotalHeader(res.headers.get(DUMP_TOTAL_HEADER)) || expectedRows;
        fileName =
          parseContentDispositionFilename(res.headers.get("Content-Disposition")) ??
          fileName;
        const pageContacts = parseDumpCountHeader(
          res.headers.get(DUMP_PAGE_CONTACTS_HEADER)
        );
        const hasMore = parseDumpFlagHeader(res.headers.get(DUMP_HAS_MORE_HEADER));
        const nextCursor = res.headers.get(DUMP_NEXT_CURSOR_HEADER)?.trim() ?? "";
        chunks.push(await res.arrayBuffer());
        receivedContacts += pageContacts;

        if (expectedRows > 0) {
          const percent = dumpProgressPercent(receivedContacts, expectedRows);
          if (percent > 0 && percent !== lastNotified) {
            lastNotified = percent;
            notify.loading(`Downloading contacts — ${percent}%`, toastId);
          }
        } else {
          notify.loading(
            `Downloading contacts — ${receivedContacts.toLocaleString()}`,
            toastId
          );
        }

        if (!hasMore || pageContacts === 0) break;
        after = nextCursor;
        includeHeader = false;
        if (page === MAX_PAGES - 1) {
          notify.error(
            `Export stopped after ${receivedContacts.toLocaleString()} contacts. Try again.`,
            toastId
          );
          return;
        }
      }

      const url = URL.createObjectURL(
        new Blob(chunks, { type: "text/csv;charset=utf-8" })
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      notify.success(
        receivedContacts > 0
          ? `Allocation contacts downloaded (${receivedContacts.toLocaleString()} contacts)`
          : "Allocation contacts downloaded.",
        toastId
      );
    } catch {
      notify.error("Export failed", toastId);
    } finally {
      setBusyKey(null);
    }
  }

  async function exportPurchaseCountCsv() {
    if (!canExportFilteredCsv) return;
    setBusyKey("purchase-count-export");
    try {
      const params = buildPurchaseCountParams();
      params.set("report", "purchase-performance");
      // Export exactly what the table shows (merchant filter, sort, min purchases).
      if (purchaseAssignedMerchant.trim()) {
        params.set("assignedMerchant", purchaseAssignedMerchant.trim());
      }
      params.set("sortBy", purchaseSortBy);
      params.set("minPurchases", String(purchaseMinPurchases));
      const res = await fetch(
        `/api/admin/customer-insight/allocation-summary/export?${params.toString()}`
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify.error(data.error ?? "Export failed");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "insight-merchant-purchase-performance.csv";
      a.click();
      URL.revokeObjectURL(url);
      notify.success("Purchase performance downloaded.");
    } catch {
      notify.error("Export failed");
    } finally {
      setBusyKey(null);
    }
  }

  async function loadMyCallQueue() {
    try {
      const res = await fetch("/api/admin/customer-insight/call-queue");
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data.items)) return;
      setMyCallQueue(data.items as CallQueueRow[]);
    } catch {
      // optional
    }
  }

  useEffect(() => {
    void loadMyCallQueue();
  }, []);

  function appendQueueFilterParams(params: URLSearchParams) {
    if (queuePushGold) params.set("pushToGold", "true");
    if (queuePushPlatinum) params.set("pushToPlatinum", "true");
    if (queueLoyalty.trim()) params.set("loyalty", queueLoyalty.trim());
    if (queueLastPurchaseFrom.trim()) {
      params.set("lastPurchaseFrom", queueLastPurchaseFrom.trim());
    }
    if (queueLastPurchaseTo.trim()) {
      params.set("lastPurchaseTo", queueLastPurchaseTo.trim());
    }
    if (queueAllocatedFrom.trim()) {
      params.set("allocatedFrom", queueAllocatedFrom.trim());
    }
    if (queueAllocatedTo.trim()) {
      params.set("allocatedTo", queueAllocatedTo.trim());
    }
    appendInsightFilterList(params, "brand", queueBrands);
    if (queueAssignedFrom.trim()) {
      params.set("assignedFrom", queueAssignedFrom.trim());
    }
    if (queueAssignedTo.trim()) {
      params.set("assignedTo", queueAssignedTo.trim());
    }
    if (queueNotContacted) params.set("notContacted", "true");
    if (queueNotInterestedInLoyalty) params.set("notInterestedInLoyalty", "true");
    if (queueNotAllocated) params.set("notAllocated", "true");
    if (queueCallUpdateStatus.trim()) {
      params.set("callUpdateStatus", queueCallUpdateStatus.trim());
    }
    params.set("hideFilter", queueHideFilter);
  }

  function appendQueueReportParams(params: URLSearchParams) {
    if (queueMerchant.trim()) params.set("assignedMerchant", queueMerchant.trim());
    if (queuePushGold) params.set("pushToGold", "true");
    if (queuePushPlatinum) params.set("pushToPlatinum", "true");
    if (queueAssignedFrom.trim()) {
      params.set("assignedFrom", queueAssignedFrom.trim());
    }
    if (queueAssignedTo.trim()) {
      params.set("assignedTo", queueAssignedTo.trim());
    }
    if (queueNotContacted) params.set("notContacted", "true");
    if (queueNotInterestedInLoyalty) params.set("notInterestedInLoyalty", "true");
  }

  async function loadQueueCandidates(page = 1) {
    const hasQueueFilter =
      queueBrands.length > 0 ||
      queuePushGold ||
      queuePushPlatinum ||
      Boolean(queueLoyalty.trim()) ||
      Boolean(queueLastPurchaseFrom.trim()) ||
      Boolean(queueLastPurchaseTo.trim()) ||
      Boolean(queueAllocatedFrom.trim()) ||
      Boolean(queueAllocatedTo.trim()) ||
      Boolean(queueAssignedFrom.trim()) ||
      Boolean(queueAssignedTo.trim()) ||
      queueNotContacted ||
      queueNotInterestedInLoyalty ||
      queueNotAllocated ||
      Boolean(queueCallUpdateStatus.trim());
    if (!queueMerchant.trim() && !hasQueueFilter) {
      notify.error(
        "Select a merchant, or add a brand / other filter to load all allocated contacts."
      );
      return;
    }
    setBusyKey("queue-candidates");
    try {
      const params = new URLSearchParams();
      if (queueMerchant.trim() && !queueNotAllocated) {
        params.set("assignedMerchant", queueMerchant.trim());
      }
      params.set("page", String(page));
      params.set("pageSize", String(queueCandidatePageSize));
      appendQueueFilterParams(params);
      const res = await fetch(
        `/api/admin/customer-insight/call-queue/candidates?${params}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(
          typeof data.error === "string" && data.error.trim()
            ? data.error
            : "Failed to load allocated contacts."
        );
        return;
      }
      setQueueCandidates((data.items ?? []) as CallQueueRow[]);
      setQueueCandidateTotal(data.pagination?.total ?? 0);
      setQueueEligibleTotal(data.pagination?.eligibleTotal ?? data.pagination?.total ?? 0);
      setQueueAllocatedTotal(data.pagination?.allocatedTotal ?? 0);
      setQueueCandidatePage(data.pagination?.page ?? page);
      setQueueSelectedIds([]);
    } catch {
      notify.error("Failed to load allocated contacts.");
    } finally {
      setBusyKey(null);
    }
  }

  async function assignSelectedToQueue() {
    if (!queueMerchant.trim() || queueSelectedIds.length === 0) {
      notify.error("Select contacts to assign.");
      return;
    }
    setBusyKey("queue-assign");
    try {
      const cap = 200;
      let assigned = 0;
      let skippedQueued = 0;
      let skippedHidden = 0;
      const remaining = [...queueSelectedIds];
      while (remaining.length > 0) {
        const chunk = remaining.splice(0, cap);
        const res = await fetch("/api/admin/customer-insight/call-queue/assign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            assignedMerchant: queueMerchant.trim(),
            contactIds: chunk,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          notify.error(data.error ?? "Failed to assign queue.");
          return;
        }
        assigned += Number(data.assigned ?? 0);
        skippedQueued += Number(data.skippedQueued ?? 0);
        skippedHidden += Number(data.skippedHidden ?? 0);
      }
      const leftover = remaining.length;
      notify.success(
        leftover > 0
          ? `Assigned ${assigned}. Remaining ${leftover}.`
          : `Assigned ${assigned} contact(s).`
      );
      if (skippedQueued || skippedHidden) {
        notify.success(
          `Skipped queued ${skippedQueued}, hidden ${skippedHidden}.`
        );
      }
      setQueueSelectedIds([]);
      await loadQueueCandidates(queueCandidatePage);
    } catch {
      notify.error("Failed to assign queue.");
    } finally {
      setBusyKey(null);
    }
  }

  async function selectQueueEligibleCount(limit?: number) {
    if (!queueMerchant.trim() && !queueNotAllocated) {
      notify.error("Select a merchant.");
      return;
    }
    setBusyKey("queue-eligible");
    try {
      const params = new URLSearchParams();
      if (queueMerchant.trim() && !queueNotAllocated) {
        params.set("assignedMerchant", queueMerchant.trim());
      }
      appendQueueFilterParams(params);
      if (limit != null) params.set("limit", String(limit));
      const res = await fetch(
        `/api/admin/customer-insight/call-queue/eligible-ids?${params}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(data.error ?? "Failed to select contacts.");
        return;
      }
      const ids = (data.contactIds as string[] | undefined) ?? [];
      setQueueSelectedIds(ids);
      setQueueEligibleTotal(data.eligibleTotal ?? ids.length);
      if (data.truncated) {
        notify.success(`Selected ${ids.length} of ${data.eligibleTotal}. Assign remaining in batches.`);
      }
    } catch {
      notify.error("Failed to select contacts.");
    } finally {
      setBusyKey(null);
    }
  }

  async function exportQueueAssignments() {
    setBusyKey("queue-export");
    try {
      const params = new URLSearchParams();
      if (queueMerchant.trim() && !queueNotAllocated) {
        params.set("assignedMerchant", queueMerchant.trim());
      }
      appendQueueFilterParams(params);
      params.set("kind", "filtered");
      const res = await fetch(
        `/api/admin/customer-insight/call-queue/export?${params}`
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify.error(data.error ?? "Failed to export.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `call-queue-filtered.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      notify.success("Exported Excel.");
    } catch {
      notify.error("Failed to export.");
    } finally {
      setBusyKey(null);
    }
  }

  async function importQueueAssignments(file: File) {
    if (!queueMerchant.trim()) {
      notify.error("Select a merchant.");
      return;
    }
    setBusyKey("queue-import");
    try {
      const form = new FormData();
      form.set("assignedMerchant", queueMerchant.trim());
      form.set("file", file);
      const res = await fetch("/api/admin/customer-insight/call-queue/import", {
        method: "POST",
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(data.error ?? "Failed to import.");
        return;
      }
      const assigned = Number(data.assigned ?? 0);
      const skippedQueued = Number(data.skippedQueued ?? 0);
      const skippedUnknown = Number(data.skippedUnknown ?? 0);
      notify.success(
        `Allocated + queued ${assigned} to merchant` +
          (skippedQueued || skippedUnknown
            ? ` · skipped queued ${skippedQueued}, unknown ${skippedUnknown}`
            : "")
      );
    } catch {
      notify.error("Failed to import.");
    } finally {
      setBusyKey(null);
      if (queueImportInputRef.current) queueImportInputRef.current.value = "";
    }
  }

  async function loadQueueReport() {
    setBusyKey("queue-report");
    try {
      const params = new URLSearchParams();
      appendQueueReportParams(params);
      const res = await fetch(
        `/api/admin/customer-insight/call-queue/report?${params}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(data.error ?? "Failed to load report.");
        return;
      }
      setQueueReport(data);
    } catch {
      notify.error("Failed to load report.");
    } finally {
      setBusyKey(null);
    }
  }

  async function exportQueueReport() {
    setBusyKey("queue-report-export");
    try {
      const params = new URLSearchParams();
      appendQueueReportParams(params);
      const res = await fetch(
        `/api/admin/customer-insight/call-queue/report/export?${params}`
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify.error(data.error ?? "Failed to export report.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `call-queue-sales-report-${todayIsoDate()}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      notify.success("Sales report downloaded.");
    } catch {
      notify.error("Failed to export report.");
    } finally {
      setBusyKey(null);
    }
  }

  async function loadLoyaltyEligibleSummary() {
    if (!canExportFilteredCsv) return;
    setBusyKey("loyalty-eligible-summary");
    try {
      const params = new URLSearchParams();
      if (loyaltyAssignedMerchant.trim()) {
        params.set("assignedMerchant", loyaltyAssignedMerchant.trim());
      }
      const res = await fetch(
        `/api/admin/customer-insight/loyalty-eligible/summary?${params.toString()}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(data.error ?? "Failed to load loyalty eligible summary.");
        return;
      }
      setLoyaltyEligibleSummary({
        company: {
          pending: Number(data.company?.pending ?? 0),
          mtdUpdated: Number(data.company?.mtdUpdated ?? 0),
        },
        merchants: Array.isArray(data.merchants)
          ? data.merchants.map(
              (row: {
                merchantLabel?: string;
                pending?: number;
                mtdUpdated?: number;
              }) => ({
                merchantLabel: String(row.merchantLabel ?? ""),
                pending: Number(row.pending ?? 0),
                mtdUpdated: Number(row.mtdUpdated ?? 0),
              })
            )
          : [],
      });
    } catch {
      notify.error("Failed to load loyalty eligible summary.");
    } finally {
      setBusyKey(null);
    }
  }

  async function openQueueContact(contactId: string) {
    setInsightTab("filters");
    await loadInsight(contactId, 1);
    setEditing(true);
  }

  useEffect(() => {
    if (!canManageLoyalty) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/admin/customer-insight/loyalty-queue");
        const data = await res.json().catch(() => ({}));
        if (!res.ok || cancelled) return;
        setLoyaltyQueue(Array.isArray(data.items) ? data.items : []);
      } catch {
        // optional
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canManageLoyalty]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.location.hash !== "#loyalty-queue") return;
    setInsightTab("queues");
    window.setTimeout(() => {
      document.getElementById("loyalty-queue")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 50);
  }, [loyaltyQueue]);

  async function runSearch() {
    const q = phone.trim();
    const queries = parseInsightPhoneSearchInput(q);
    if (queries.length === 0) {
      notify.error("Enter a phone number to search.");
      return;
    }
    setBusyKey("search");
    setInsight(null);
    setMatches(null);
    setSearched(false);
    setItemFilter(null);
    setEditing(false);
    const exactNumber = queries.every((query) => isCompletePhoneSearch(query));
    // Keep filter results until Clear filters; only skip brand/item scope on insight open.
    let autoOpenId: string | null = null;
    try {
      const res = await fetch(
        `/api/admin/customer-insight/search?phone=${encodeURIComponent(q)}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(data.error ?? "Search failed.");
        return;
      }
      const nextMatches = (data.matches ?? []) as SearchMatchDto[];
      setMatches(nextMatches);
      setTruncated(Boolean(data.truncated));
      setSearched(true);
      if (nextMatches.length === 1 && nextMatches[0]) {
        autoOpenId = nextMatches[0].id;
      }
    } catch {
      notify.error("Search failed.");
    } finally {
      setBusyKey(null);
    }
    if (autoOpenId) {
      await loadInsight(
        autoOpenId,
        1,
        exactNumber ? { brands: [], items: [] } : undefined
      );
    }
  }

  async function loadInsight(
    contactId: string,
    page: number,
    scopeOverride?: { brands?: string[]; items?: string[] },
    viewAsOverride?: string | null
  ) {
    setBusyKey(`insight-${contactId}`);
    setEditing(false);
    setSelectedContactId(contactId);
    setItemFilter(null);
    try {
      const brands = scopeOverride?.brands ?? filterBrands;
      const items = scopeOverride?.items ?? filterItems;
      const params = new URLSearchParams({
        invoicesPage: String(page),
        invoicesPageSize: "25",
      });
      appendInsightFilterList(params, "brand", brands);
      appendInsightFilterList(params, "item", items);
      const viewAs = canExportFilteredCsv
        ? (viewAsOverride !== undefined
            ? (viewAsOverride ?? "").trim()
            : filterAssignedMerchant.trim())
        : "";
      if (viewAs) params.set("viewAsMerchant", viewAs);
      const res = await fetch(
        `/api/admin/customer-insight/contact/${encodeURIComponent(contactId)}?${params}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(data.error ?? "Failed to load customer insight.");
        setInsight(null);
        return;
      }
      const next = data as CustomerInsightDto;
      setInsight(next);
      setInvoicePage(page);
      if (next.visibility === "owner" && next.contact) {
        setProfileForm({
          ...splitContactName(next.contact.name),
          email: next.contact.email ?? "",
          addPhoneNumber: "",
          gender: next.contact.gender ?? "",
          language: next.contact.language ?? "",
          address: next.contact.address ?? "",
          city: next.contact.city ?? "",
          ...birthPartsToForm(
            next.contact.birthYear,
            next.contact.birthMonth,
            next.contact.birthDay
          ),
        });
        try {
          const historyParams = new URLSearchParams();
          if (viewAs) historyParams.set("viewAsMerchant", viewAs);
          const historyQs = historyParams.toString();
          const hRes = await fetch(
            `/api/admin/customer-insight/contact/${encodeURIComponent(contactId)}/contact-history${
              historyQs ? `?${historyQs}` : ""
            }`
          );
          const hData = await hRes.json().catch(() => ({}));
          if (hRes.ok && Array.isArray(hData.items)) {
            setContactHistory(hData.items);
          } else {
            setContactHistory([]);
          }
        } catch {
          setContactHistory([]);
        }
      } else {
        setProfileForm(null);
        setContactHistory([]);
      }
      if (page === 1) {
        requestAnimationFrame(() => {
          detailsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    } catch {
      notify.error("Failed to load customer insight.");
      setInsight(null);
    } finally {
      setBusyKey(null);
    }
  }

  useEffect(() => {
    if (!initialContactId) return;
    void (async () => {
      await loadInsight(initialContactId, 1);
      if (initialEdit) setEditing(true);
    })();
    // Open linked contact from merchant dashboard once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialContactId]);

  async function saveProfile() {
    if (!selectedContactId || !profileForm) return;
    const firstName = profileForm.firstName.trim();
    const lastName = profileForm.lastName.trim();
    const firstError = contactFirstNameError(firstName);
    if (firstError) {
      notify.error(firstError);
      return;
    }
    setBusyKey("profile");
    try {
      const dob = formBirthPartsToDb(profileForm);
      const addPhone = profileForm.addPhoneNumber.trim();
      const body: Record<string, unknown> = {
        firstName,
        lastName,
        email: profileForm.email.trim() || null,
        gender: profileForm.gender || null,
        language: profileForm.language || null,
        address: profileForm.address.trim() || null,
        city: profileForm.city.trim() || null,
        birthYear: dob.birthYear,
        birthMonth: dob.birthMonth,
        birthDay: dob.birthDay,
      };
      if (addPhone) {
        if (!canAddContactPhone) {
          notify.error("You do not have permission to add phone numbers.");
          setBusyKey(null);
          return;
        }
        body.addPhoneNumber = addPhone;
      }
      const res = await fetch(
        `/api/admin/customer-insight/contact/${encodeURIComponent(selectedContactId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(data.error ?? "Failed to save profile.");
        return;
      }
      notify.success(
        addPhone
          ? "Profile updated. New phone is primary; old number kept for search and purchase history."
          : "Profile updated."
      );
      setEditing(false);
      await loadInsight(selectedContactId, invoicePage);
      void loadMyCallQueue();
    } catch {
      notify.error("Failed to save profile.");
    } finally {
      setBusyKey(null);
    }
  }

  async function markContacted() {
    if (!selectedContactId) return;
    if (
      !callOutcome.trim() ||
      callOutcome === CALL_CENTER_UNCONTACTED_CATEGORY
    ) {
      notify.error("Select a call outcome.");
      return;
    }
    setBusyKey("contacted");
    try {
      const res = await fetch(
        `/api/admin/customer-insight/contact/${encodeURIComponent(selectedContactId)}/contacted`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            category: callOutcome,
            remark: contactRemark.trim() || null,
            outcome: "general",
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(data.error ?? "Failed to save call outcome.");
        return;
      }
      notify.success(`Saved outcome: ${data.category ?? callOutcome}`);
      setContactRemark("");
      setInsight((prev) =>
        prev
          ? {
              ...prev,
              lastContactedAt: data.lastContactedAt ?? new Date().toISOString(),
              contact: prev.contact
                ? {
                    ...prev.contact,
                    category: data.category ?? callOutcome,
                  }
                : prev.contact,
            }
          : prev
      );
      if (selectedContactId) {
        void loadInsight(selectedContactId, invoicePage);
      }
      void loadMyCallQueue();
    } catch {
      notify.error("Failed to save call outcome.");
    } finally {
      setBusyKey(null);
    }
  }

  async function postLoyaltyOutreach(
    action: "loyalty_informed" | "responded" | "not_responded" | "not_interested",
    remark?: string | null
  ) {
    const contact = insight?.contact;
    if (!contact) return;
    if (action === "responded") {
      const missing = getLoyaltyProfileMissingFields({
        name: contact.name,
        email: contact.email,
        phoneNumber: contact.phoneNumber,
        phones: contact.phones,
        gender: contact.gender,
        language: contact.language,
        birthMonth: contact.birthMonth,
        birthDay: contact.birthDay,
        city: contact.city,
        address: contact.address,
      });
      if (missing.length > 0) {
        notify.error(loyaltyProfileIncompleteMessage(missing));
        setEditing(true);
        return;
      }
    }
    setBusyKey("loyalty");
    try {
      const res = await fetch("/api/admin/merchant-dashboard/loyalty-outreach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contactId: contact.id,
          action,
          remark: remark?.trim() || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(json.error ?? "Update failed");
        return;
      }
      notify.success(
        action === "responded"
          ? "Loyalty request sent to assignment queue"
          : action === "not_responded"
            ? "Marked not responded"
            : action === "not_interested"
              ? "Marked not interested"
              : "Marked contacted"
      );
      if (action === "not_interested") {
        setNotInterestedOpen(false);
        setNotInterestedReason("");
      }
      await loadInsight(contact.id, invoicePage);
    } catch {
      notify.error("Update failed");
    } finally {
      setBusyKey(null);
    }
  }

  async function runFilters(page = 1) {
    setBusyKey("filter");
    setFilterPage(page);
    try {
      const params = buildFilterParams(page);
      const res = await fetch(`/api/admin/customer-insight/filter?${params}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFilterResults(null);
        setFilterTotal(0);
        notify.error(data.error ?? "Filter failed.");
        return;
      }
      setFilterResults((data.items ?? []) as AllocatedFilterItemDto[]);
      setFilterTotal(data.pagination?.total ?? 0);
    } catch {
      setFilterResults(null);
      setFilterTotal(0);
      notify.error("Filter failed.");
    } finally {
      setBusyKey(null);
    }
  }

  function buildFilterParams(page = 1) {
    const params = new URLSearchParams();
    appendInsightFilterList(params, "brand", filterBrands);
    appendInsightFilterList(params, "item", filterItems);
    appendInsightFilterList(params, "itemStatusCategory", filterItemStatuses);
    if (filterCity.trim()) params.set("city", filterCity.trim());
    if (canExportFilteredCsv && filterAssignedMerchant.trim()) {
      params.set("assignedMerchant", filterAssignedMerchant.trim());
    }
    if (canExportFilteredCsv && filterPurchaseLocationId.trim()) {
      params.set("purchaseLocationId", filterPurchaseLocationId.trim());
    }
    if (canExportFilteredCsv && filterOsRegLocation.trim()) {
      params.set("osRegLocation", filterOsRegLocation.trim());
    }
    if (filterBirthdayFrom.trim() && filterBirthdayTo.trim()) {
      params.set("birthdayFrom", filterBirthdayFrom.trim());
      params.set("birthdayTo", filterBirthdayTo.trim());
    }
    if (filterLastFrom.trim()) params.set("lastContactedFrom", filterLastFrom.trim());
    if (filterLastTo.trim()) params.set("lastContactedTo", filterLastTo.trim());
    if (filterAllocatedFrom.trim()) {
      params.set("allocatedFrom", filterAllocatedFrom.trim());
    }
    if (filterAllocatedTo.trim()) {
      params.set("allocatedTo", filterAllocatedTo.trim());
    }
    if (filterLoyaltyRegFrom.trim()) {
      params.set("loyaltyRegisteredFrom", filterLoyaltyRegFrom.trim());
    }
    if (filterLoyaltyRegTo.trim()) {
      params.set("loyaltyRegisteredTo", filterLoyaltyRegTo.trim());
    }
    if (filterNotInterestedInLoyalty) {
      params.set("notInterestedInLoyalty", "true");
    }
    if (filterNoPurchaseFrom.trim() && filterNoPurchaseTo.trim()) {
      params.set("noPurchaseFrom", filterNoPurchaseFrom.trim());
      params.set("noPurchaseTo", filterNoPurchaseTo.trim());
    }
    if (filterPurchasedFrom.trim()) {
      params.set("purchasedFrom", filterPurchasedFrom.trim());
    }
    if (filterPurchasedTo.trim()) {
      params.set("purchasedTo", filterPurchasedTo.trim());
    }
    if (filterCallUpdateStatus.trim()) {
      params.set("callUpdateStatus", filterCallUpdateStatus.trim());
    }
    if (filterCustomerType) params.set("customerType", filterCustomerType);
    if (filterMin.trim()) params.set("minTotal", filterMin.trim());
    if (filterMax.trim()) params.set("maxTotal", filterMax.trim());
    params.set("page", String(page));
    params.set("pageSize", String(filterPageSize));
    return params;
  }

  async function exportFilteredCsv() {
    if (!canExportFilteredCsv) return;
    setBusyKey("export-filter");
    try {
      const params = buildFilterParams(1);
      params.delete("page");
      params.delete("pageSize");
      const res = await fetch(
        `/api/admin/customer-insight/filter/export?${params.toString()}`
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify.error(
          typeof data.error === "string" ? data.error : "Export failed."
        );
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "customer-insight-filter-export.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify.success("Filter export downloaded.");
    } catch {
      notify.error("Export failed.");
    } finally {
      setBusyKey(null);
    }
  }

  function buildOsRegFilterParams(forExport = false) {
    const params = new URLSearchParams();
    if (filterOsRegLocation.trim()) {
      params.set("osRegLocation", filterOsRegLocation.trim());
    }
    if (osRegAssignedMerchant.trim()) {
      params.set("assignedMerchant", osRegAssignedMerchant.trim());
    }
    if (forExport) {
      params.set("osRegCreated", "true");
    } else if (osRegIncludeNew || osRegIncludeAlready) {
      if (osRegIncludeNew) params.set("osRegCreated", "true");
      if (osRegIncludeAlready) params.set("osRegAlready", "true");
    } else {
      params.set("osRegCreated", "true");
      params.set("osRegAlready", "true");
    }
    params.set("page", "1");
    params.set("pageSize", "50");
    return params;
  }

  async function loadOsRegFilter() {
    if (!canExportFilteredCsv) return;
    setBusyKey("os-reg-filter");
    try {
      const res = await fetch(
        `/api/admin/customer-insight/filter?${buildOsRegFilterParams(false)}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(typeof data.error === "string" ? data.error : "Filter failed.");
        return;
      }
      setOsRegResults((data.items ?? []) as AllocatedFilterItemDto[]);
      setOsRegTotal(data.pagination?.total ?? 0);
    } catch {
      notify.error("Filter failed.");
    } finally {
      setBusyKey(null);
    }
  }

  async function exportOsRegFilter() {
    if (!canExportFilteredCsv) return;
    setBusyKey("os-reg-export");
    try {
      const params = buildOsRegFilterParams(true);
      params.delete("page");
      params.delete("pageSize");
      const res = await fetch(
        `/api/admin/customer-insight/filter/export?${params.toString()}`
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify.error(
          typeof data.error === "string" ? data.error : "Export failed."
        );
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "new-register-users.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify.success("New register users export downloaded.");
    } catch {
      notify.error("Export failed.");
    } finally {
      setBusyKey(null);
    }
  }

  function focusInvoicesForItem(itemName: string) {
    setItemFilter(itemName);
    invoicesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const totalPages = insight
    ? Math.max(
        1,
        Math.ceil(insight.invoicePagination.total / insight.invoicePagination.pageSize)
      )
    : 1;

  const filterTotalPages = Math.max(1, Math.ceil(filterTotal / filterPageSize));

  const hasActiveFilters =
    Boolean(
      filterBrands.length > 0 ||
        filterItems.length > 0 ||
        filterItemStatuses.length > 0 ||
        filterCity.trim() ||
        filterAssignedMerchant.trim() ||
        filterPurchaseLocationId.trim() ||
        filterBirthdayFrom.trim() ||
        filterBirthdayTo.trim() ||
        filterLastFrom.trim() ||
        filterLastTo.trim() ||
        filterAllocatedFrom.trim() ||
        filterAllocatedTo.trim() ||
        filterLoyaltyRegFrom.trim() ||
        filterLoyaltyRegTo.trim() ||
        filterNotInterestedInLoyalty ||
        filterNoPurchaseFrom.trim() ||
        filterNoPurchaseTo.trim() ||
        filterPurchasedFrom.trim() ||
        filterPurchasedTo.trim() ||
        filterCallUpdateStatus.trim() ||
        filterCustomerType ||
        filterMin.trim() ||
        filterMax.trim() ||
        filterResults
    );

  function clearFilters() {
    setFilterBrands([]);
    setFilterItems([]);
    setFilterItemStatuses([]);
    setItemSearch("");
    setItemSearchDebounced("");
    setFilterCity("");
    setFilterAssignedMerchant("");
    setFilterPurchaseLocationId("");
    setFilterBirthdayFrom("");
    setFilterBirthdayTo("");
    setFilterLastFrom("");
    setFilterLastTo("");
    setFilterAllocatedFrom("");
    setFilterAllocatedTo("");
    setFilterLoyaltyRegFrom("");
    setFilterLoyaltyRegTo("");
    setFilterNotInterestedInLoyalty(false);
    setFilterNoPurchaseFrom("");
    setFilterNoPurchaseTo("");
    setFilterPurchasedFrom("");
    setFilterPurchasedTo("");
    setFilterCallUpdateStatus("");
    setFilterCustomerType("");
    setFilterMin("");
    setFilterMax("");
    setFilterResults(null);
    setFilterTotal(0);
    setFilterPage(1);
  }

  const visibleInvoices =
    insight && itemFilter && showPurchaseLines
      ? insight.invoices.filter((inv) =>
          inv.lineItems.some((li) => invoiceLineDisplayName(li) === itemFilter)
        )
      : insight?.invoices ?? [];

  const monthlySpendChart = useMemo(() => {
    const series = insight?.series ?? [];
    return [...series]
      .sort((a, b) => a.month.localeCompare(b.month))
      .slice(-12)
      .map((point: SeriesPointDto) => ({
        month: point.month,
        label: formatMonthLabel(point.month),
        spend: point.spend,
        orderCount: point.orderCount,
      }));
  }, [insight?.series]);

  const topItemsChart = useMemo(() => {
    const items = insight?.topItems ?? [];
    return items.slice(0, 10).map((item: TopItemDto) => ({
      name: item.name,
      label: truncateLabel(item.name, 22),
      spend: item.spend,
      quantity: item.quantity,
    }));
  }, [insight?.topItems]);

  const contactIdForPaging = selectedContactId ?? insight?.contact?.id ?? null;
  const progressPct = insight?.progressBar
    ? Math.round(progressBarFillRatio(insight.progressBar.currentTotal) * 100)
    : 0;
  const nextTierLabel =
    insight?.progressBar?.tier === "platinum"
      ? "Platinum"
      : insight?.progressBar?.tier === "gold"
        ? "Platinum"
        : "Gold";
  const viewAsMerchantLabel = useMemo(() => {
    const value = filterAssignedMerchant.trim();
    if (!value) return null;
    return (
      merchantOptions.find((o) => o.value === value)?.label ?? value
    );
  }, [filterAssignedMerchant, merchantOptions]);

  return (
    <div className="flex w-full flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Customer Insight</h1>
        <p className="text-sm text-muted-foreground">
          View customer profile, purchase history, and loyalty details. Allocated merchants and
          admins can edit profile fields.{" "}
          {canExportFilteredCsv
            ? "Merchant optional for company-wide brand filters and export. Pick a merchant to preview as they see the contact."
            : canFilterAllContacts
              ? "Filters search all company contacts."
              : "Filters search your allocated customers."}
        </p>
      </div>

      {canExportFilteredCsv && viewAsMerchantLabel ? (
        <div
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-950 dark:text-amber-100"
          role="status"
        >
          Viewing as <span className="font-medium">{viewAsMerchantLabel}</span>
          {" — "}
          filters and contact detail match that merchant&apos;s session (owner vs limited).
        </div>
      ) : null}

      <Tabs
        value={insightTab}
        onValueChange={setInsightTab}
        className="gap-4"
      >
        <TabsList className="h-auto w-full justify-start gap-1 sm:w-fit">
          <TabsTrigger value="filters">
            {canFilterAllContacts ? "Customer filters" : "Allocated filters"}
          </TabsTrigger>
          {(canManageLoyalty || myCallQueue.length > 0 || !canExportFilteredCsv) ? (
            <TabsTrigger value="queues">Queues</TabsTrigger>
          ) : null}
          {canExportFilteredCsv ? (
            <TabsTrigger value="admin">Admin tools</TabsTrigger>
          ) : null}
        </TabsList>

        <TabsContent value="filters" className="flex flex-col gap-6">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            {canFilterAllContacts ? "Customer filters" : "Allocated customer filters"}
          </CardTitle>
          <CardDescription>
          {canExportFilteredCsv
            ? "Merchant optional. Leave Any for whole company contact base (brand and other filters apply). Pick a merchant to scope to their allocated contacts; opening a contact then uses that merchant's owner/limited visibility."
            : canFilterAllContacts
                ? "Results include all company contacts matching your filters (allocated and unallocated)."
                : "Results are limited to your allocated customers."}{" "}
            Min/max total uses lifetime spend (completed Cosmo orders + Adapt history) across that
            full set. Without brands, highest lifetime totals first. Multiple brands = any of them
            (even one matching item). Ranked by combined spend on those brands. Multiple items =
            any selected item, ranked by combined item spend.
            {canExportFilteredCsv
              ? " Last purchase location keeps contacts whose newest Cosmo/Adapt purchase was at that outlet."
              : null}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <fieldset className="space-y-3 rounded-lg border border-border/60 p-3">
            <legend className="px-1 text-xs font-medium text-muted-foreground">
              Phone search
            </legend>
            <p className="text-muted-foreground text-xs">
              Up to 10 numbers. Spaces ignored. Paste +94, 077, or 77 — same
              number. Separate with a new line or comma.
            </p>
            <form
              className="flex flex-col gap-3 sm:flex-row"
              onSubmit={(e) => {
                e.preventDefault();
                void runSearch();
              }}
            >
              <Textarea
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void runSearch();
                  }
                }}
                placeholder={"0771234567\n+94771234567\n77 123 4567"}
                disabled={isBusy}
                inputMode="tel"
                autoComplete="tel"
                rows={3}
                className="sm:max-w-sm"
              />
              <Button type="submit" disabled={isBusy}>
                {busyKey === "search" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden />
                    Searching...
                  </>
                ) : (
                  <>
                    <Search aria-hidden />
                    Search
                  </>
                )}
              </Button>
            </form>
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Brand</span>
              <InsightSearchableMultiSelect
                values={filterBrands}
                options={brandOptions}
                placeholder="Any"
                searchPlaceholder="Search brands…"
                disabled={isBusy}
                onChange={(next) => {
                  setFilterBrands(next);
                  setFilterItems([]);
                }}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Item</span>
              <InsightSearchableMultiSelect
                values={filterItems}
                options={itemOptions}
                placeholder="Any"
                searchPlaceholder="Search items or SKU…"
                disabled={isBusy}
                disableLocalFilter
                onChange={setFilterItems}
                onQueryChange={setItemSearch}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Item status</span>
              <InsightSearchableMultiSelect
                values={filterItemStatuses}
                options={itemStatusOptions}
                placeholder="Any"
                searchPlaceholder="Search status…"
                disabled={isBusy}
                onChange={setFilterItemStatuses}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">City</span>
              <InsightSearchableSelect
                value={filterCity}
                options={cityOptions}
                placeholder="Any"
                searchPlaceholder="Search cities…"
                disabled={isBusy}
                onChange={setFilterCity}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Call update status</span>
              <select
                className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
                value={filterCallUpdateStatus}
                disabled={isBusy}
                onChange={(e) => setFilterCallUpdateStatus(e.target.value)}
              >
                <option value="">Any</option>
                {CALL_CENTER_CATEGORY_VALUES.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </label>
            {canExportFilteredCsv ? (
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">View as merchant</span>
                <InsightSearchableSelect
                  value={filterAssignedMerchant}
                  options={merchantOptions}
                  placeholder="Any merchant"
                  allLabel="Any merchant"
                  searchPlaceholder="Search merchants…"
                  disabled={isBusy}
                  onChange={(next) => {
                    setFilterAssignedMerchant(next);
                    setFilterResults(null);
                    setFilterTotal(0);
                    if (selectedContactId) {
                      void loadInsight(selectedContactId, 1, undefined, next);
                    }
                  }}
                />
              </label>
            ) : null}
            {canExportFilteredCsv ? (
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">Last purchase location</span>
                <InsightSearchableSelect
                  value={filterPurchaseLocationId}
                  options={locationOptions}
                  placeholder="Any"
                  searchPlaceholder="Search locations…"
                  disabled={isBusy}
                  onChange={setFilterPurchaseLocationId}
                />
              </label>
            ) : null}
            {canExportFilteredCsv ? (
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">New register location</span>
                <InsightSearchableSelect
                  value={filterOsRegLocation}
                  options={osRegLocationOptions}
                  placeholder="Any"
                  searchPlaceholder="Search new-user locations…"
                  disabled={isBusy}
                  onChange={setFilterOsRegLocation}
                />
              </label>
            ) : null}
            <label className="space-y-1 text-sm">
              <span className="text-muted-foreground">Customer type</span>
              <select
                className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
                value={filterCustomerType}
                disabled={isBusy}
                onChange={(e) => setFilterCustomerType(e.target.value)}
              >
                <option value="">Any</option>
                <option value="gold">Gold</option>
                <option value="platinum">Platinum</option>
                <option value="standard">Standard</option>
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2 sm:col-span-2">
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">Min total</span>
                <Input
                  value={filterMin}
                  onChange={(e) => setFilterMin(e.target.value)}
                  inputMode="numeric"
                  disabled={isBusy}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">Max total</span>
                <Input
                  value={filterMax}
                  onChange={(e) => setFilterMax(e.target.value)}
                  inputMode="numeric"
                  disabled={isBusy}
                />
              </label>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <fieldset className="space-y-2 rounded-lg border border-border/60 p-3">
              <legend className="px-1 text-xs font-medium text-muted-foreground">
                Birthday (MM-DD)
              </legend>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-sm">
                  <span className="text-muted-foreground">From</span>
                  <Input
                    value={filterBirthdayFrom}
                    onChange={(e) => setFilterBirthdayFrom(e.target.value)}
                    placeholder="08-01"
                    disabled={isBusy}
                  />
                </label>
                <label className="space-y-1 text-sm">
                  <span className="text-muted-foreground">To</span>
                  <Input
                    value={filterBirthdayTo}
                    onChange={(e) => setFilterBirthdayTo(e.target.value)}
                    placeholder="08-31"
                    disabled={isBusy}
                  />
                </label>
              </div>
            </fieldset>

            <fieldset className="space-y-2 rounded-lg border border-border/60 p-3">
              <legend className="px-1 text-xs font-medium text-muted-foreground">
                Last contacted
              </legend>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-sm">
                  <span className="text-muted-foreground">From</span>
                  <Input
                    type="date"
                    value={filterLastFrom}
                    onChange={(e) => setFilterLastFrom(e.target.value)}
                    disabled={isBusy}
                  />
                </label>
                <label className="space-y-1 text-sm">
                  <span className="text-muted-foreground">To</span>
                  <Input
                    type="date"
                    value={filterLastTo}
                    onChange={(e) => setFilterLastTo(e.target.value)}
                    disabled={isBusy}
                  />
                </label>
              </div>
            </fieldset>

            <fieldset className="space-y-2 rounded-lg border border-border/60 p-3">
              <legend className="px-1 text-xs font-medium text-muted-foreground">
                Allocated
              </legend>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-sm">
                  <span className="text-muted-foreground">From</span>
                  <Input
                    type="date"
                    value={filterAllocatedFrom}
                    onChange={(e) => setFilterAllocatedFrom(e.target.value)}
                    disabled={isBusy}
                  />
                </label>
                <label className="space-y-1 text-sm">
                  <span className="text-muted-foreground">To</span>
                  <Input
                    type="date"
                    value={filterAllocatedTo}
                    onChange={(e) => setFilterAllocatedTo(e.target.value)}
                    disabled={isBusy}
                  />
                </label>
              </div>
            </fieldset>

            <fieldset className="space-y-2 rounded-lg border border-border/60 p-3">
              <legend className="px-1 text-xs font-medium text-muted-foreground">
                Loyalty registered
              </legend>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-sm">
                  <span className="text-muted-foreground">From</span>
                  <Input
                    type="date"
                    value={filterLoyaltyRegFrom}
                    onChange={(e) => setFilterLoyaltyRegFrom(e.target.value)}
                    disabled={isBusy}
                  />
                </label>
                <label className="space-y-1 text-sm">
                  <span className="text-muted-foreground">To</span>
                  <Input
                    type="date"
                    value={filterLoyaltyRegTo}
                    onChange={(e) => setFilterLoyaltyRegTo(e.target.value)}
                    disabled={isBusy}
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={filterNotInterestedInLoyalty}
                  disabled={isBusy}
                  onChange={(e) =>
                    setFilterNotInterestedInLoyalty(e.target.checked)
                  }
                />
                Not interested in loyalty
              </label>
            </fieldset>

            <fieldset className="space-y-2 rounded-lg border border-border/60 p-3">
              <legend className="px-1 text-xs font-medium text-muted-foreground">
                Purchased from
              </legend>
              <p className="text-muted-foreground text-xs">
                Contacts whose last completed invoice date falls here (Cosmo
                created / Adapt invoice). Brand selected → that brand&apos;s
                last buy, not overall. Same day in both fields = that date
                only.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-sm">
                  <span className="text-muted-foreground">From</span>
                  <Input
                    type="date"
                    value={filterPurchasedFrom}
                    onChange={(e) => setFilterPurchasedFrom(e.target.value)}
                    disabled={isBusy}
                  />
                </label>
                <label className="space-y-1 text-sm">
                  <span className="text-muted-foreground">To</span>
                  <Input
                    type="date"
                    value={filterPurchasedTo}
                    onChange={(e) => setFilterPurchasedTo(e.target.value)}
                    disabled={isBusy}
                  />
                </label>
              </div>
            </fieldset>

            <fieldset className="space-y-2 rounded-lg border border-border/60 p-3">
              <legend className="px-1 text-xs font-medium text-muted-foreground">
                No purchase
              </legend>
              <p className="text-muted-foreground text-xs">
                Last completed invoice date not in this range. Never bought
                counts. Brand selected → that brand&apos;s last buy, not
                overall. Same day in both fields = that date only.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-sm">
                  <span className="text-muted-foreground">From</span>
                  <Input
                    type="date"
                    value={filterNoPurchaseFrom}
                    onChange={(e) => setFilterNoPurchaseFrom(e.target.value)}
                    disabled={isBusy}
                  />
                </label>
                <label className="space-y-1 text-sm">
                  <span className="text-muted-foreground">To</span>
                  <Input
                    type="date"
                    value={filterNoPurchaseTo}
                    onChange={(e) => setFilterNoPurchaseTo(e.target.value)}
                    disabled={isBusy}
                  />
                </label>
              </div>
            </fieldset>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" disabled={isBusy} onClick={() => void runFilters(1)}>
              {busyKey === "filter" ? (
                <>
                  <Loader2 className="animate-spin" aria-hidden />
                  Filtering...
                </>
              ) : (
                "Apply filters"
              )}
            </Button>
            {canExportFilteredCsv ? (
              <Button
                type="button"
                variant="outline"
                disabled={isBusy || !filterResults || filterTotal === 0}
                onClick={() => void exportFilteredCsv()}
              >
                {busyKey === "export-filter" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden />
                    Exporting...
                  </>
                ) : (
                  <>
                    <Download className="size-4" aria-hidden />
                    Export CSV
                  </>
                )}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              disabled={isBusy || !hasActiveFilters}
              onClick={clearFilters}
            >
              <X className="size-4" aria-hidden />
              Clear filters
            </Button>
          </div>
          {filterResults && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {filterTotal === 0
                    ? canFilterAllContacts
                      ? "No contacts match these filters."
                      : "No allocated customers match these filters."
                    : `${filterTotal} match(es), showing ${filterResults.length}.`}
                </p>
                {filterTotal > filterPageSize ? (
                  <p className="text-xs text-muted-foreground">
                    Page {filterPage} of {filterTotalPages}
                  </p>
                ) : null}
              </div>
              <ul className="divide-y rounded-md border">
                {filterResults.map((row) => (
                  <li key={row.contactId}>
                    <button
                      type="button"
                      className={`flex w-full flex-col gap-3 px-3 py-3 text-left transition-colors sm:flex-row sm:items-center sm:justify-between sm:gap-4 ${
                        selectedContactId === row.contactId
                          ? "border-l-2 border-l-primary bg-primary/15 hover:bg-primary/20"
                          : "hover:bg-muted/50"
                      }`}
                      disabled={isBusy}
                      onClick={() => void loadInsight(row.contactId, 1)}
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="truncate text-sm font-semibold text-foreground">
                          {row.name}
                        </p>
                        <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
                          <Phone className="size-3 shrink-0" aria-hidden />
                          <span className="truncate">{row.phoneNumber ?? "No phone"}</span>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                        <span
                          className={`inline-flex whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-semibold ${tierBadgeClass(row.loyalty.key)}`}
                        >
                          {row.loyalty.label}
                        </span>
                        {row.loyaltyEligibility ? (
                          <span
                            className={`inline-flex whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-semibold ${tierBadgeClass(row.loyaltyEligibility.suggestedTier)}`}
                            title={
                              row.loyaltyEligibility.kind === "upgrade"
                                ? "Spend qualifies for Platinum upgrade"
                                : "Spend qualifies for new Gold/Platinum registration"
                            }
                          >
                            Eligible{" "}
                            {row.loyaltyEligibility.suggestedTier === "platinum"
                              ? "Platinum"
                              : "Gold"}
                            {row.loyaltyEligibility.kind === "upgrade"
                              ? " ↑"
                              : ""}
                          </span>
                        ) : null}
                        {row.loyaltyStage ? (
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                              row.loyaltyOutreachStatus === "not_interested"
                                ? "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200"
                                : "border-border/70 bg-muted/60 text-muted-foreground"
                            }`}
                          >
                            {row.loyaltyStage}
                          </span>
                        ) : null}
                        {row.brandSpend != null ? (
                          <span className="rounded-md bg-muted/60 px-2 py-1 text-[11px] tabular-nums text-muted-foreground">
                            Brand{" "}
                            <span className="font-medium text-foreground">
                              {formatMoney(row.brandSpend)}
                            </span>
                          </span>
                        ) : null}
                        {row.itemSpend != null ? (
                          <span className="rounded-md bg-muted/60 px-2 py-1 text-[11px] tabular-nums text-muted-foreground">
                            {filterItemStatuses.length > 0 && filterItems.length === 0
                              ? "Status"
                              : "Item"}{" "}
                            <span className="font-medium text-foreground">
                              {formatMoney(row.itemSpend)}
                            </span>
                          </span>
                        ) : null}
                        <span className="rounded-md bg-muted/60 px-2 py-1 text-[11px] tabular-nums text-muted-foreground">
                          Lifetime{" "}
                          <span className="font-medium text-foreground">
                            {formatMoney(row.lifetimeTotal)}
                          </span>
                        </span>
                        <span className="rounded-md bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground">
                          Last purchased{" "}
                          <span className="font-medium text-foreground">
                            {row.lastPurchaseAt
                              ? formatAppDate(row.lastPurchaseAt, "—")
                              : "never"}
                          </span>
                        </span>
                        <span className="rounded-md bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground">
                          First purchased{" "}
                          <span className="font-medium text-foreground">
                            {row.firstPurchaseAt
                              ? formatAppDate(row.firstPurchaseAt, "—")
                              : "never"}
                          </span>
                        </span>
                        <span className="rounded-md bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground">
                          Call status{" "}
                          <span className="font-medium text-foreground">
                            {row.callUpdateStatus}
                          </span>
                        </span>
                        <span className="rounded-md bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground">
                          Last contacted{" "}
                          <span className="font-medium text-foreground">
                            {row.lastContactedAt
                              ? formatAppDate(row.lastContactedAt, "—")
                              : "never"}
                          </span>
                        </span>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
              {filterTotal > filterPageSize ? (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isBusy || filterPage <= 1}
                    onClick={() => void runFilters(filterPage - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isBusy || filterPage >= filterTotalPages}
                    onClick={() => void runFilters(filterPage + 1)}
                  >
                    Next
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </CardContent>
      </Card>

      {searched && matches && matches.length === 0 && !insight && (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            No customer found for that phone number.
          </CardContent>
        </Card>
      )}

      {matches && matches.length > 1 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Matches</CardTitle>
            <CardDescription>
              Select a customer to open insight.
              {truncated ? " More matches exist — refine the phone number." : null}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {matches.map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={isBusy}
                onClick={() =>
                  void loadInsight(
                    m.id,
                    1,
                    parseInsightPhoneSearchInput(phone).every((query) =>
                      isCompletePhoneSearch(query)
                    )
                      ? { brands: [], items: [] }
                      : undefined
                  )
                }
                className="flex w-full flex-col rounded-md border px-3 py-2 text-left text-sm transition hover:bg-muted/50 disabled:opacity-50 sm:flex-row sm:items-center sm:justify-between"
              >
                <span className="font-medium">
                  {m.name}
                  {m.osRegBadge?.location ? (
                    <span className="ml-2 inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-200">
                      <MapPin className="size-3" aria-hidden />
                      {m.osRegBadge.location}
                    </span>
                  ) : null}
                </span>
                <span className="text-muted-foreground">
                  {m.phoneNumber ?? "—"}
                  {m.email ? ` · ${m.email}` : ""}
                  {m.suggestedTier
                    ? ` · ${loyaltyEligibleCopy({
                        suggestedTier: m.suggestedTier,
                        kind: m.suggestionKind === "upgrade" ? "upgrade" : "new",
                      })}`
                    : m.loyaltyAssignedTier === "platinum"
                      ? " · Platinum"
                      : m.loyaltyAssignedTier === "gold"
                        ? " · Gold"
                        : ""}
                </span>
              </button>
            ))}
          </CardContent>
        </Card>
      )}

      {insight && (
        <div ref={detailsRef} className="scroll-mt-4 space-y-6">
          {insight.historyScope ? (
            <div className="rounded-lg border border-primary/30 bg-primary/5 px-4 py-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="font-medium">Filtered purchase history</p>
                  <p className="text-muted-foreground text-xs">
                    {insight.historyScope.brands.length
                      ? `Brands: ${insight.historyScope.brands.join(", ")}`
                      : null}
                    {insight.historyScope.brands.length &&
                    insight.historyScope.items.length
                      ? " · "
                      : null}
                    {insight.historyScope.items.length
                      ? `Items: ${insight.historyScope.items.join(", ")}`
                      : null}
                    {" · "}
                    Scoped spend{" "}
                    <span className="font-medium tabular-nums text-foreground">
                      {formatMoney(
                        insight.historyScope.scopedSpend,
                        insight.loyalty.currency
                      )}
                    </span>
                    . Lifetime loyalty total above is still all completed orders.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isBusy || !selectedContactId}
                  onClick={() => {
                    setFilterBrands([]);
                    setFilterItems([]);
                    setFilterItemStatuses([]);
                    if (selectedContactId) {
                      void loadInsight(selectedContactId, 1, { brands: [], items: [] });
                    }
                  }}
                >
                  <X className="size-4" aria-hidden />
                  Show all history
                </Button>
              </div>
            </div>
          ) : null}

          {/* Limited summary */}
          {!isOwner && (
            <Card>
              <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-start gap-3">
                  <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-lg font-semibold text-primary-foreground">
                    {initialFromName(insight.contact?.name ?? insight.assignedMerchant ?? "C")}
                  </div>
                  <div className="space-y-1">
                    <CardTitle className="text-xl">
                      {insight.contact?.name?.trim() || "Customer (limited view)"}
                      {insight.contact?.osRegBadge?.location ? (
                        <span className="ml-2 inline-flex align-middle items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-200">
                          <MapPin className="size-3" aria-hidden />
                          {insight.contact.osRegBadge.location}
                        </span>
                      ) : null}
                    </CardTitle>
                    <CardDescription>
                      Allocated merchant:{" "}
                      <span className="font-medium text-foreground">
                        {insight.assignedMerchant ?? "Unallocated"}
                      </span>
                    </CardDescription>
                    {insight.contact ? (
                      <div className="flex flex-col gap-1 pt-1 text-sm text-muted-foreground">
                        {contactPhoneList(insight.contact).length > 0 ? (
                          contactPhoneList(insight.contact).map((p, idx) => (
                            <span
                              key={`${p}-${idx}`}
                              className="inline-flex items-center gap-1.5"
                            >
                              <Phone className="size-3.5 shrink-0" aria-hidden />
                              <span className="text-foreground">{p}</span>
                            </span>
                          ))
                        ) : (
                          <span className="inline-flex items-center gap-1.5">
                            <Phone className="size-3.5 shrink-0" aria-hidden />
                            No phone
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1.5">
                          <Mail className="size-3.5 shrink-0" aria-hidden />
                          <span className="truncate text-foreground">
                            {insight.contact.email?.trim() || "-"}
                          </span>
                        </span>
                      </div>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-col items-start gap-2 sm:items-end">
                  <div className="space-y-1 text-left sm:text-right">
                    <p className="text-xs text-muted-foreground">Loyalty Tier</p>
                    <span
                      className={`inline-flex whitespace-nowrap rounded-md border px-2 py-1 text-xs font-semibold ${tierBadgeClass(insight.loyalty.key)}`}
                    >
                      {insight.loyalty.label}
                      {insight.loyalty.code ? ` (${insight.loyalty.code})` : ""}
                    </span>
                  </div>
                  <div className="space-y-1 text-left sm:text-right">
                    <p className="text-xs text-muted-foreground">Lifetime Total Spend</p>
                    <p className="text-lg font-semibold tabular-nums">
                      {formatMoney(insight.loyalty.lifetimeTotal, insight.loyalty.currency)}
                    </p>
                    {cancellationLabel ? (
                      <p className="text-xs font-medium text-rose-700 dark:text-rose-400">
                        {cancellationLabel}
                      </p>
                    ) : null}
                    {insight.loyaltyEligibility ? (
                      <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                        {loyaltyEligibleCopy(insight.loyaltyEligibility)}
                      </p>
                    ) : null}
                    {insight.loyaltyOutreachStatus === "not_interested" ||
                    insight.loyaltyNotInterestedReason ? (
                      <p className="text-xs font-medium text-rose-700 dark:text-rose-400">
                        {insight.loyaltyOutreachStatus === "not_interested"
                          ? loyaltyNotInterestedCopy(
                              insight.loyaltyNotInterestedReason
                            )
                          : insight.loyaltyNotInterestedReason
                            ? `Previously not interested · ${insight.loyaltyNotInterestedReason}`
                            : "Previously not interested"}
                      </p>
                    ) : null}
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted-foreground">
                  {viewAsMerchantLabel
                    ? `${viewAsMerchantLabel} is not the allocated merchant. Name, phone, and email are visible. Full profile, progress bar, contacted, and spend chart stay hidden.`
                    : "You are not the allocated merchant. Name, phone, and email are visible. Full profile, progress bar, contacted, and spend chart stay hidden."}
                </p>
              </CardContent>
            </Card>
          )}

          {/* Owner contact details + progress */}
          {isOwner && insight.contact && (
            <Card className="overflow-hidden">
              <CardContent className="space-y-5 p-5 sm:p-6">
                <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                  <div className="flex min-w-0 flex-1 items-start gap-4">
                    <div className="flex size-14 shrink-0 items-center justify-center rounded-full bg-primary text-xl font-semibold text-primary-foreground">
                      {initialFromName(insight.contact.name)}
                    </div>
                    <div className="min-w-0 flex-1 space-y-3">
                      <div className="space-y-1.5">
                        <h2 className="text-xl font-semibold tracking-tight">
                          {insight.contact.name}
                          {insight.contact.osRegBadge?.location ? (
                            <span className="ml-2 inline-flex align-middle items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-200">
                              <MapPin className="size-3" aria-hidden />
                              {insight.contact.osRegBadge.location}
                            </span>
                          ) : null}
                        </h2>
                        <div className="flex flex-col gap-1.5 text-sm text-muted-foreground">
                          {contactPhoneList(insight.contact).length > 0 ? (
                            contactPhoneList(insight.contact).map((p, idx) => (
                              <span
                                key={`${p}-${idx}`}
                                className="inline-flex flex-wrap items-center gap-1.5"
                              >
                                <Phone className="size-3.5 shrink-0" aria-hidden />
                                <span className="text-foreground">{p}</span>
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide">
                                  {idx === 0 ? "Primary" : "Previous"}
                                </span>
                              </span>
                            ))
                          ) : (
                            <span className="inline-flex items-center gap-1.5">
                              <Phone className="size-3.5 shrink-0" aria-hidden />
                              No phone
                            </span>
                          )}
                          {insight.contact.email?.trim() ? (
                            <span className="inline-flex items-center gap-1.5">
                              <Mail className="size-3.5 shrink-0" aria-hidden />
                              <span className="truncate text-foreground">
                                {insight.contact.email}
                              </span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5">
                              <Mail className="size-3.5 shrink-0" aria-hidden />
                              <span className="text-foreground">-</span>
                            </span>
                          )}
                          {canExportFilteredCsv &&
                          insight.contact.removedEmails &&
                          insight.contact.removedEmails.length > 0
                            ? insight.contact.removedEmails.map((row) => (
                                <span
                                  key={`${row.reason}-${row.email}-${row.removedAt}`}
                                  className="inline-flex items-center gap-1.5 text-muted-foreground"
                                >
                                  <Mail className="size-3.5 shrink-0" aria-hidden />
                                  <span className="truncate">
                                    {formatRemovedEmailLabel(row.reason, row.email)}
                                  </span>
                                </span>
                              ))
                            : null}
                          <span className="inline-flex items-center gap-1.5">
                            <MapPin className="size-3.5 shrink-0" aria-hidden />
                            <span className="text-foreground">
                              {insight.contact.city?.trim() ? insight.contact.city : "-"}
                            </span>
                          </span>
                          {formatMemberSince(insight.frequency?.firstOrderAt) ? (
                            <span className="inline-flex items-center gap-1.5">
                              <Calendar className="size-3.5 shrink-0" aria-hidden />
                              Member since{" "}
                              {formatMemberSince(insight.frequency?.firstOrderAt)}
                            </span>
                          ) : null}
                          <span className="inline-flex items-center gap-1.5">
                            <Calendar className="size-3.5 shrink-0" aria-hidden />
                            Last purchased{" "}
                            <span className="text-foreground">
                              {formatLastPurchased(insight.contact.lastPurchaseAt, "never")}
                            </span>
                          </span>
                        </div>
                      </div>

                      <div className="grid gap-3 rounded-lg border border-border/70 bg-muted/25 p-3 sm:grid-cols-2 lg:grid-cols-3">
                        <DetailField
                          label="Allocated to"
                          value={insight.assignedMerchant ?? "—"}
                        />
                        <DetailField
                          label="Last purchased"
                          value={
                            formatLastPurchased(insight.contact.lastPurchaseAt, "Never")
                          }
                        />
                        <DetailField
                          label="Date of birth"
                          value={formatDob(
                            insight.contact.birthYear,
                            insight.contact.birthMonth,
                            insight.contact.birthDay
                          )}
                        />
                        <DetailField
                          label="Gender"
                          value={
                            insight.contact.gender ? (
                              <span className="inline-flex items-center gap-1.5">
                                <UserRound
                                  className="size-3.5 text-muted-foreground"
                                  aria-hidden
                                />
                                {insight.contact.gender}
                              </span>
                            ) : (
                              "—"
                            )
                          }
                        />
                        <DetailField
                          label="Language"
                          value={insight.contact.language ?? "—"}
                        />
                        <DetailField
                          label="City"
                          value={insight.contact.city ?? "—"}
                        />
                        <DetailField
                          label="Address"
                          className="sm:col-span-2"
                          value={
                            insight.contact.address ? (
                              <span className="inline-flex items-start gap-1.5">
                                <MapPin
                                  className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                                  aria-hidden
                                />
                                <span>{insight.contact.address}</span>
                              </span>
                            ) : (
                              "—"
                            )
                          }
                        />
                      </div>

                      {insight.canEditProfile ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="w-fit"
                          disabled={isBusy}
                          onClick={() => setEditing((v) => !v)}
                        >
                          {editing ? "Cancel edit" : "Edit profile"}
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-start gap-6 lg:flex-col lg:items-end lg:gap-4">
                    <div className="space-y-1.5 lg:text-right">
                      <p className="text-xs text-muted-foreground">Loyalty Tier</p>
                      <span
                        className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-semibold ${tierBadgeClass(insight.loyaltyAssignment?.tier ?? insight.loyalty.key)}`}
                      >
                        <ShieldCheck className="size-3.5" aria-hidden />
                        {insight.loyaltyAssignment
                          ? insight.loyaltyAssignment.tier === "platinum"
                            ? "Platinum"
                            : "Gold"
                          : insight.loyalty.label}
                        {insight.loyalty.code && !insight.loyaltyAssignment
                          ? ` (${insight.loyalty.code})`
                          : ""}
                      </span>
                      {insight.loyaltyAssignment ? (
                        <p className="text-xs text-muted-foreground">
                          Assigned by{" "}
                          {insight.loyaltyAssignment.assignedByName ?? "unknown"}
                          {insight.loyaltyAssignment.assignedAt
                            ? ` · ${formatAppDateTime(insight.loyaltyAssignment.assignedAt)}`
                            : ""}
                        </p>
                      ) : null}
                      {insight.loyaltyAssignment?.reason ? (
                        <p className="text-xs text-muted-foreground">
                          Reason: {insight.loyaltyAssignment.reason}
                        </p>
                      ) : null}
                      {canManualLoyaltyOverride &&
                      selectedContactId &&
                      (insight.manualLoyaltyTiers?.length ?? 0) > 0 ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="mt-1"
                          disabled={isBusy}
                          onClick={() => setManualLoyaltyOpen(true)}
                        >
                          Mark loyalty
                        </Button>
                      ) : null}
                      {insight.loyaltyEligibility ? (
                        <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                          {loyaltyEligibleCopy(insight.loyaltyEligibility)}
                        </p>
                      ) : null}
                      {insight.loyaltyOutreachStatus === "not_interested" ||
                      insight.loyaltyNotInterestedReason ? (
                        <p className="text-xs font-medium text-rose-700 dark:text-rose-400">
                          {insight.loyaltyOutreachStatus === "not_interested"
                            ? loyaltyNotInterestedCopy(
                                insight.loyaltyNotInterestedReason
                              )
                            : insight.loyaltyNotInterestedReason
                              ? `Previously not interested · ${insight.loyaltyNotInterestedReason}`
                              : "Previously not interested"}
                        </p>
                      ) : null}
                      {isOwner && insight.loyaltyEligibility ? (
                        <div className="mt-1 flex flex-col items-end gap-1">
                          {insight.contact &&
                          (insight.loyaltyOutreachStatus === "contacted" ||
                            insight.loyaltyOutreachStatus === "not_interested") &&
                          getLoyaltyProfileMissingFields({
                            name: insight.contact.name,
                            email: insight.contact.email,
                            phoneNumber: insight.contact.phoneNumber,
                            phones: insight.contact.phones,
                            gender: insight.contact.gender,
                            language: insight.contact.language,
                            birthMonth: insight.contact.birthMonth,
                            birthDay: insight.contact.birthDay,
                            city: insight.contact.city,
                            address: insight.contact.address,
                          }).length > 0 ? (
                            <p className="text-xs text-amber-700 dark:text-amber-400">
                              Fill missing profile fields, then send the request.
                            </p>
                          ) : null}
                          {insight.loyaltyOutreachStatus === "responded" ? (
                            <p className="text-xs text-muted-foreground">
                              Requested — waiting in assignment queue
                            </p>
                          ) : insight.loyaltyOutreachStatus === "not_interested" ? (
                            <Button
                              type="button"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => void postLoyaltyOutreach("responded")}
                            >
                              {busyKey === "loyalty" ? (
                                <>
                                  <Loader2 className="animate-spin" aria-hidden />
                                  Sending...
                                </>
                              ) : (
                                "Request loyalty"
                              )}
                            </Button>
                          ) : insight.loyaltyOutreachStatus === "contacted" ? (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                disabled={isBusy}
                                onClick={() => void postLoyaltyOutreach("responded")}
                              >
                                {busyKey === "loyalty" ? (
                                  <>
                                    <Loader2 className="animate-spin" aria-hidden />
                                    Sending...
                                  </>
                                ) : (
                                  "Interested"
                                )}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => {
                                  setNotInterestedReason("");
                                  setNotInterestedOpen(true);
                                }}
                              >
                                Not interested
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => void postLoyaltyOutreach("not_responded")}
                              >
                                Not responded
                              </Button>
                            </>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => void postLoyaltyOutreach("loyalty_informed")}
                            >
                              Mark contacted
                            </Button>
                          )}
                        </div>
                      ) : null}
                    </div>
                    <div className="space-y-1 lg:text-right">
                      <p className="text-xs text-muted-foreground">Lifetime Total Spend</p>
                      <p className="text-2xl font-semibold tabular-nums tracking-tight">
                        {formatMoney(
                          insight.loyalty.lifetimeTotal,
                          insight.loyalty.currency
                        )}
                      </p>
                      {insight.frequency ? (
                        <p className="text-xs text-muted-foreground">
                          Across {insight.frequency.orderCount} order
                          {insight.frequency.orderCount === 1 ? "" : "s"}
                        </p>
                      ) : null}
                      {cancellationLabel ? (
                        <p className="text-xs font-medium text-rose-700 dark:text-rose-400">
                          {cancellationLabel}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>

                {editing && profileForm ? (
                  <div className="grid gap-3 border-t border-border/60 pt-4 sm:grid-cols-2">
                    <label className="space-y-1 text-sm">
                      <span className="text-muted-foreground">First name</span>
                      <Input
                        value={profileForm.firstName}
                        onChange={(e) =>
                          setProfileForm((prev) =>
                            prev ? { ...prev, firstName: e.target.value } : prev
                          )
                        }
                        disabled={isBusy}
                        autoComplete="given-name"
                      />
                    </label>
                    <label className="space-y-1 text-sm">
                      <span className="text-muted-foreground">Last name</span>
                      <Input
                        value={profileForm.lastName}
                        onChange={(e) =>
                          setProfileForm((prev) =>
                            prev ? { ...prev, lastName: e.target.value } : prev
                          )
                        }
                        disabled={isBusy}
                        autoComplete="family-name"
                      />
                    </label>
                    <label className="space-y-1 text-sm">
                      <span className="text-muted-foreground">Email</span>
                      <Input
                        type="email"
                        value={profileForm.email}
                        onChange={(e) =>
                          setProfileForm((prev) =>
                            prev ? { ...prev, email: e.target.value } : prev
                          )
                        }
                        disabled={isBusy}
                      />
                    </label>
                    <label className="space-y-1 text-sm">
                      <span className="text-muted-foreground">Gender</span>
                      <select
                        className="border-input bg-background flex h-9 w-full rounded-md border px-3 text-sm"
                        value={profileForm.gender}
                        onChange={(e) =>
                          setProfileForm((prev) =>
                            prev ? { ...prev, gender: e.target.value } : prev
                          )
                        }
                        disabled={isBusy}
                      >
                        <option value="">Select gender</option>
                        {CONTACT_GENDER_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-sm">
                      <span className="text-muted-foreground">Language</span>
                      <select
                        className="border-input bg-background flex h-9 w-full rounded-md border px-3 text-sm"
                        value={profileForm.language}
                        onChange={(e) =>
                          setProfileForm((prev) =>
                            prev ? { ...prev, language: e.target.value } : prev
                          )
                        }
                        disabled={isBusy}
                      >
                        <option value="">Select language</option>
                        {CONTACT_LANGUAGE_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-sm sm:col-span-2">
                      <span className="text-muted-foreground">
                        Birth date (month &amp; day required; year optional)
                      </span>
                      <div className="grid grid-cols-3 gap-2">
                        <select
                          className="border-input bg-background flex h-9 w-full rounded-md border px-3 text-sm"
                          value={profileForm.birthMonth}
                          onChange={(e) =>
                            setProfileForm((prev) =>
                              prev ? { ...prev, birthMonth: e.target.value } : prev
                            )
                          }
                          disabled={isBusy}
                        >
                          <option value="">Month</option>
                          {BIRTH_MONTH_OPTIONS.map((month) => (
                            <option key={month} value={String(month)}>
                              {String(month).padStart(2, "0")}
                            </option>
                          ))}
                        </select>
                        <select
                          className="border-input bg-background flex h-9 w-full rounded-md border px-3 text-sm"
                          value={profileForm.birthDay}
                          onChange={(e) =>
                            setProfileForm((prev) =>
                              prev ? { ...prev, birthDay: e.target.value } : prev
                            )
                          }
                          disabled={isBusy}
                        >
                          <option value="">Day</option>
                          {BIRTH_DAY_OPTIONS.map((day) => (
                            <option key={day} value={String(day)}>
                              {String(day).padStart(2, "0")}
                            </option>
                          ))}
                        </select>
                        <Input
                          type="number"
                          inputMode="numeric"
                          placeholder="Year (optional)"
                          value={profileForm.birthYear}
                          onChange={(e) =>
                            setProfileForm((prev) =>
                              prev ? { ...prev, birthYear: e.target.value } : prev
                            )
                          }
                          disabled={isBusy}
                          min={1900}
                          max={2100}
                        />
                      </div>
                    </label>
                    <label className="space-y-1 text-sm">
                      <span className="text-muted-foreground">City</span>
                      <Input
                        value={profileForm.city}
                        onChange={(e) =>
                          setProfileForm((prev) =>
                            prev ? { ...prev, city: e.target.value } : prev
                          )
                        }
                        disabled={isBusy}
                        maxLength={80}
                        placeholder="e.g. Colombo"
                        list="insight-city-suggestions"
                      />
                      <datalist id="insight-city-suggestions">
                        {cityOptions.map((c) => (
                          <option key={c} value={c} />
                        ))}
                      </datalist>
                    </label>
                    <label className="space-y-1 text-sm sm:col-span-2">
                      <span className="text-muted-foreground">Address</span>
                      <textarea
                        className="border-input bg-background flex min-h-[72px] w-full rounded-md border px-3 py-2 text-sm"
                        value={profileForm.address}
                        onChange={(e) =>
                          setProfileForm((prev) =>
                            prev ? { ...prev, address: e.target.value } : prev
                          )
                        }
                        disabled={isBusy}
                        maxLength={500}
                        placeholder="Customer address"
                      />
                    </label>
                    <div className="space-y-2 rounded-md border border-border/70 p-3 sm:col-span-2">
                      <p className="text-sm font-medium">Phone numbers</p>
                      <p className="text-xs text-muted-foreground">
                        Current numbers stay linked for purchase history and search. Adding a
                        new number makes it primary and keeps the old one.
                      </p>
                      <ul className="space-y-1 text-sm">
                        {(insight.contact.phones?.length
                          ? insight.contact.phones
                          : ([insight.contact.phoneNumber].filter(Boolean) as string[])
                        ).map((p, idx) => (
                          <li key={`${p}-${idx}`} className="flex items-center gap-2">
                            <Phone className="size-3.5 text-muted-foreground" aria-hidden />
                            <span>{p}</span>
                            {idx === 0 ? (
                              <span className="text-xs text-muted-foreground">(primary)</span>
                            ) : (
                              <span className="text-xs text-muted-foreground">(previous)</span>
                            )}
                          </li>
                        ))}
                        {(insight.contact.phones?.length
                          ? insight.contact.phones
                          : [insight.contact.phoneNumber]
                        ).filter(Boolean).length === 0 ? (
                          <li className="text-muted-foreground">No phone on file</li>
                        ) : null}
                      </ul>
                      {canAddContactPhone ? (
                        <label className="mt-2 block space-y-1 text-sm">
                          <span className="text-muted-foreground">Add new phone number</span>
                          <Input
                            value={profileForm.addPhoneNumber}
                            onChange={(e) =>
                              setProfileForm((prev) =>
                                prev ? { ...prev, addPhoneNumber: e.target.value } : prev
                              )
                            }
                            placeholder="e.g. 0771234567"
                            disabled={isBusy}
                            inputMode="tel"
                          />
                        </label>
                      ) : (
                        <p className="mt-2 text-xs text-muted-foreground">
                          Linking a new phone needs contacts.merge permission.
                        </p>
                      )}
                    </div>
                    <div className="sm:col-span-2">
                      <Button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void saveProfile()}
                      >
                        {busyKey === "profile" ? (
                          <>
                            <Loader2 className="animate-spin" aria-hidden />
                            Saving...
                          </>
                        ) : (
                          "Save profile"
                        )}
                      </Button>
                    </div>
                  </div>
                ) : null}

                {insight.progressBar ? (
                  <div className="flex flex-col gap-3 border-t border-border/60 pt-4 sm:flex-row sm:items-center">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400">
                      <Crown className="size-5" aria-hidden />
                    </div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <p className="text-sm font-semibold">
                            {insight.progressBar.tier === "platinum"
                              ? "Platinum spend reached"
                              : `Progress to ${nextTierLabel}`}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {insight.progressBar.amountToNext > 0
                              ? `Spend ${formatMoney(insight.progressBar.amountToNext, insight.loyalty.currency)} more to reach ${nextTierLabel} tier`
                              : "Highest loyalty milestone reached."}
                          </p>
                        </div>
                        <p className="shrink-0 text-sm font-semibold tabular-nums text-muted-foreground sm:pt-0.5">
                          {progressPct}%
                        </p>
                      </div>
                      <div className="space-y-1.5">
                        <div className="relative h-2.5 rounded-full bg-muted">
                          <div
                            className="absolute inset-y-0 left-0 rounded-full bg-primary"
                            style={{ width: `${progressPct}%` }}
                          />
                          {/* Gold @ 100,000 */}
                          <div
                            className="absolute top-1/2 z-[1] h-4 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-400 shadow-[0_0_0_2px_rgba(15,23,42,0.35)]"
                            style={{ left: `${goldMilestoneRatio() * 100}%` }}
                            title={`Gold ${formatMoney(LOYALTY_GOLD_MIN, insight.loyalty.currency)}`}
                          />
                          {/* Platinum @ 250,000 (end of bar) */}
                          <div
                            className="absolute top-1/2 right-0 z-[1] h-4 w-0.5 -translate-y-1/2 rounded-full bg-violet-400 shadow-[0_0_0_2px_rgba(15,23,42,0.35)]"
                            title={`Platinum ${formatMoney(LOYALTY_PLATINUM_MIN, insight.loyalty.currency)}`}
                          />
                        </div>
                        <div className="relative h-4 text-[10px] tabular-nums text-muted-foreground">
                          <span className="absolute left-0">0</span>
                          <span
                            className="absolute -translate-x-1/2 font-medium text-amber-600 dark:text-amber-400"
                            style={{ left: `${goldMilestoneRatio() * 100}%` }}
                          >
                            Gold {formatMoney(LOYALTY_GOLD_MIN, insight.loyalty.currency)}
                          </span>
                          <span className="absolute right-0 font-medium text-violet-600 dark:text-violet-400">
                            Platinum {formatMoney(LOYALTY_PLATINUM_MIN, insight.loyalty.currency)}
                          </span>
                        </div>
                        <p className="text-xs tabular-nums text-muted-foreground">
                          Now:{" "}
                          {formatMoney(
                            insight.progressBar.currentTotal,
                            insight.loyalty.currency
                          )}
                        </p>
                      </div>
                    </div>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          )}

          {/* Invoice history — under customer details */}
          <Card ref={invoicesRef}>
            <CardHeader className="pb-2">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <CardTitle className="text-base">Invoice history</CardTitle>
                  <CardDescription>
                    {insight.invoicePagination.total} order(s).
                    {insight.historyScope
                      ? " Only lines matching your brand/item filter."
                      : null}
                    {!isOwner
                      ? " Line items shown for exact phone lookup; profile actions stay owner-only."
                      : " Cosmo invoices open with View Invoice; Adapt is view-only in the table."}
                  </CardDescription>
                </div>
                {itemFilter && showPurchaseLines ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setItemFilter(null)}
                  >
                    <X className="size-4" aria-hidden />
                    Clear item filter
                  </Button>
                ) : null}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {insight.invoices.length === 0 ? (
                <div className="rounded-md border border-dashed py-10 text-center">
                  <p className="text-sm font-medium">No purchases found</p>
                </div>
              ) : (
                <div className="max-h-[28rem] overflow-auto rounded-xl border border-border/70">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 z-10 bg-card">
                      <tr className="border-b bg-[linear-gradient(180deg,color-mix(in_srgb,var(--secondary)_14%,transparent),transparent)]">
                        <th className="px-4 py-2 text-left font-medium">Order</th>
                        {isVaultOsDeployment() ? (
                          <th className="px-4 py-2 text-left font-medium">Business</th>
                        ) : null}
                        {showPurchaseLines ? (
                          <th className="px-4 py-2 text-left font-medium">Items</th>
                        ) : null}
                        <th className="px-4 py-2 text-left font-medium">Date</th>
                        <th className="px-4 py-2 text-right font-medium">Total</th>
                        <th className="px-4 py-2 text-left font-medium">Status</th>
                        {isOwner ? (
                          <th className="px-4 py-2 text-left font-medium">Invoice</th>
                        ) : null}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleInvoices.map((order) => (
                        <tr
                          key={order.id}
                          className="border-b last:border-0 hover:bg-secondary/10"
                        >
                          <td className="px-4 py-2 align-top">
                            <p className="font-medium">{order.reference}</p>
                            <p className="text-muted-foreground text-xs">
                              {order.secondaryLabel ??
                                (order.source === "adapt" ? "Adapt" : "N/A")}
                            </p>
                            {order.locationName ? (
                              <p className="text-muted-foreground mt-1 text-xs">
                                Shop: {order.locationName}
                              </p>
                            ) : null}
                            {order.merchantName ? (
                              <p className="text-muted-foreground text-xs">
                                Merchant: {order.merchantName}
                              </p>
                            ) : null}
                            {formatInvoiceCouponLabel(order) ? (
                              <p className="text-muted-foreground text-xs">
                                Coupon: {formatInvoiceCouponLabel(order)}
                              </p>
                            ) : null}
                          </td>
                          {isVaultOsDeployment() ? (
                            <td className="px-4 py-2 align-top">{saleBusinessLabel(order.origin)}</td>
                          ) : null}
                          {showPurchaseLines ? (
                            <td className="px-4 py-2 align-top">
                              {order.lineItems.length > 0 ? (
                                <div className="space-y-2">
                                  {order.lineItems.map((item) => (
                                    <div
                                      key={item.id}
                                      className="rounded-md border border-dashed border-border/70 px-3 py-2"
                                    >
                                      <p className="font-medium leading-snug">
                                        {item.productTitle}
                                      </p>
                                      <p className="text-muted-foreground text-xs">
                                        {[
                                          item.variantTitle,
                                          item.sku ? `SKU: ${item.sku}` : null,
                                          item.brand ? `Brand: ${item.brand}` : null,
                                        ]
                                          .filter(Boolean)
                                          .join(" • ") || "Standard item"}
                                      </p>
                                      <LineCatalogBadges
                                        priority={item.priority}
                                        vatStatus={item.vatStatus}
                                      />
                                      <p className="mt-1 text-xs">
                                        Qty {item.quantity}
                                        <span className="text-muted-foreground">
                                          {" "}
                                          • {formatAmount(item.price, order.currency)} each
                                        </span>
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-muted-foreground text-xs">
                                  {order.source === "adapt"
                                    ? "Adapt history (no line items)"
                                    : "No items"}
                                </span>
                              )}
                            </td>
                          ) : null}
                          <td className="px-4 py-2 align-top text-muted-foreground whitespace-nowrap">
                            {formatAppDateTime(order.date, "N/A")}
                          </td>
                          <td className="px-4 py-2 align-top text-right whitespace-nowrap">
                            {formatAmount(order.amount, order.currency)}
                            {!order.includedInLoyaltyTotal ? (
                              <p className="text-muted-foreground text-[10px]">
                                Excluded from loyalty total
                              </p>
                            ) : null}
                          </td>
                          <td className="px-4 py-2 align-top text-xs text-muted-foreground">
                            {order.source === "adapt"
                              ? `${order.financialStatus ?? "Adapt"} / ${order.fulfillmentStatus ?? "—"}`
                              : `${order.financialStatus ?? "N/A"} / ${order.fulfillmentStatus ?? "N/A"}`}
                          </td>
                          {isOwner ? (
                            <td className="px-4 py-2 align-top">
                              {order.source === "adapt" || !order.orderId ? (
                                <span className="text-muted-foreground text-xs">
                                  Adapt (view only)
                                </span>
                              ) : (
                                <a
                                  href={`/api/admin/orders/${order.orderId}/invoice`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-primary underline-offset-4 hover:underline"
                                >
                                  View Invoice
                                </a>
                              )}
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {insight.invoicePagination.total > insight.invoicePagination.pageSize &&
                contactIdForPaging && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      Page {invoicePage} of {totalPages}
                    </p>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isBusy || invoicePage <= 1}
                        onClick={() => void loadInsight(contactIdForPaging, invoicePage - 1)}
                      >
                        Previous
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isBusy || invoicePage >= totalPages}
                        onClick={() => void loadInsight(contactIdForPaging, invoicePage + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
            </CardContent>
          </Card>

          {/* Charts — top items for owner + limited phone lookup; spend chart owner-only */}
          {showTopItemsChart ? (
            <div className={`grid gap-4 ${isOwner ? "lg:grid-cols-2" : ""}`}>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">Top Items Overview</CardTitle>
                  <CardDescription>
                    Highest spend items. Click a bar to filter invoice history to that item.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {topItemsChart.length === 0 ? (
                    <p className="py-10 text-center text-sm text-muted-foreground">
                      No purchased items yet.
                    </p>
                  ) : (
                    <div className="h-[300px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={topItemsChart}
                          margin={{ top: 22, right: 8, left: 0, bottom: 48 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" vertical={false} />
                          <XAxis
                            dataKey="label"
                            tickLine={false}
                            axisLine={false}
                            fontSize={10}
                            interval={0}
                            angle={-28}
                            textAnchor="end"
                            height={60}
                          />
                          <YAxis
                            tickLine={false}
                            axisLine={false}
                            fontSize={11}
                            tickFormatter={formatChartAxis}
                            width={42}
                          />
                          <Tooltip
                            content={<InsightChartTooltip />}
                            cursor={{ fill: "hsl(var(--muted))", fillOpacity: 0.35 }}
                          />
                          <Bar
                            dataKey="spend"
                            fill={CHART_BLUE}
                            radius={[4, 4, 0, 0]}
                            cursor="pointer"
                            onClick={(data) => {
                              const name =
                                data &&
                                typeof data === "object" &&
                                "name" in data &&
                                typeof (data as { name?: unknown }).name === "string"
                                  ? (data as { name: string }).name
                                  : null;
                              if (name) focusInvoicesForItem(name);
                            }}
                          >
                            <LabelList
                              dataKey="quantity"
                              position="top"
                              className="fill-foreground"
                              fontSize={11}
                              formatter={(value: unknown) =>
                                value == null || value === "" ? "" : String(value)
                              }
                            />
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </CardContent>
              </Card>

              {isOwner ? (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">Monthly Spend Overview</CardTitle>
                  <CardDescription>Last 12 months of loyalty-eligible spend.</CardDescription>
                </CardHeader>
                <CardContent>
                  {monthlySpendChart.length === 0 ? (
                    <p className="py-10 text-center text-sm text-muted-foreground">
                      No monthly spend to chart yet.
                    </p>
                  ) : (
                    <div className="h-[280px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={monthlySpendChart}
                          margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" vertical={false} />
                          <XAxis
                            dataKey="label"
                            tickLine={false}
                            axisLine={false}
                            fontSize={11}
                          />
                          <YAxis
                            tickLine={false}
                            axisLine={false}
                            fontSize={11}
                            tickFormatter={formatChartAxis}
                            width={42}
                          />
                          <Tooltip
                            content={<InsightChartTooltip />}
                            cursor={{ fill: "hsl(var(--muted))", fillOpacity: 0.35 }}
                          />
                          <Bar dataKey="spend" fill={CHART_BLUE} radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </CardContent>
              </Card>
              ) : null}
            </div>
          ) : null}


          {/* Contacted footer */}
          {isOwner ? (
            <Card>
              <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="space-y-3 sm:flex-1">
                  <div className="text-sm">
                    <p className="text-muted-foreground">Last Contacted</p>
                    <p className="font-medium">
                      {insight.lastContactedAt
                        ? formatAppDateTime(insight.lastContactedAt)
                        : "N/A"}
                    </p>
                    <p className="text-muted-foreground mt-1 text-xs">
                      Current status:{" "}
                      <span className="text-foreground font-medium">
                        {insight.contact?.category?.trim()
                          ? insight.contact.category
                          : "N/A"}
                      </span>
                    </p>
                  </div>
                  {insight.canMarkContacted ? (
                    <label className="block max-w-sm space-y-1 text-sm">
                      <span className="text-muted-foreground">Call outcome</span>
                      <select
                        className="border-input bg-background flex h-9 w-full rounded-md border px-3 text-sm"
                        value={callOutcome}
                        disabled={isBusy}
                        onChange={(e) => setCallOutcome(e.target.value)}
                      >
                        {callOutcome === CALL_CENTER_UNCONTACTED_CATEGORY ? (
                          <option value={CALL_CENTER_UNCONTACTED_CATEGORY} hidden>
                            {CALL_CENTER_UNCONTACTED_CATEGORY}
                          </option>
                        ) : null}
                        {CALL_CENTER_OUTCOME_VALUES.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  {insight.canMarkContacted ? (
                    <label className="block max-w-sm space-y-1 text-sm">
                      <span className="text-muted-foreground">Remark</span>
                      <Input
                        value={contactRemark}
                        onChange={(e) => setContactRemark(e.target.value)}
                        disabled={isBusy}
                        placeholder="Optional remark"
                      />
                    </label>
                  ) : null}
                </div>
                {insight.canMarkContacted ? (
                  <Button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void markContacted()}
                    className="gap-2"
                  >
                    {busyKey === "contacted" ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    ) : (
                      <Check className="size-4" aria-hidden />
                    )}
                    Save outcome
                  </Button>
                ) : null}
                {contactHistory.length > 0 ? (
                  <div className="space-y-2 border-t pt-3">
                    <p className="text-sm font-medium">Contact history</p>
                    <ul className="max-h-48 space-y-2 overflow-y-auto text-xs">
                      {contactHistory.map((row) => (
                        <li key={row.id} className="rounded border px-2 py-1.5">
                          <div className="font-medium">
                            {new Date(row.createdAt).toLocaleString()}
                            {row.merchantName ? ` · ${row.merchantName}` : ""}
                          </div>
                          <div className="text-muted-foreground">
                            {row.category?.trim() ? row.category : "N/A"}
                            {row.outcome ? ` · ${row.outcome}` : ""}
                          </div>
                          {row.remark ? <div>{row.remark}</div> : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ) : null}
        </div>
      )}
        </TabsContent>

        {(canManageLoyalty || myCallQueue.length > 0 || !canExportFilteredCsv) ? (
          <TabsContent value="queues" className="flex flex-col gap-6">
      {canManageLoyalty ? (
        <Card id="loyalty-queue">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Loyalty assignment queue</CardTitle>
            <CardDescription>
              Only contacts the allocated merchant marked Responded. Assign Gold or
              Platinum from lifetime spend.
              {canAssignLoyalty
                ? " Send creates the ERP customer if missing, then writes ERP customer group and Shopify tag."
                : " Read-only."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loyaltyQueue.length === 0 ? (
              <p className="text-muted-foreground text-sm">Queue empty.</p>
            ) : (
              <ul className="space-y-2">
                {loyaltyQueue.map((row) => (
                  <li
                    key={row.contactId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2 text-sm"
                  >
                    <div>
                      <p className="font-medium">{row.name}</p>
                      <p className="text-muted-foreground text-xs">
                        {row.phoneNumber ? `${row.phoneNumber} · ` : null}
                        {formatMoney(row.lifetimeTotal)}
                      </p>
                      <p className="text-xs">
                        Eligible:{" "}
                        <span className="font-medium">
                          {row.suggestionKind === "upgrade"
                            ? "Platinum (upgrade from Gold)"
                            : (row.eligibleGroup ?? "Standard (not Gold/Platinum yet)")}
                        </span>
                        {row.erpGroup ? ` · ERP ${row.erpGroup}` : null}
                        {row.shopifyTag ? ` · Shopify “${row.shopifyTag}”` : null}
                      </p>
                      {row.missingProfileFields?.length ? (
                        <p className="text-amber-700 dark:text-amber-400 text-xs">
                          Missing details: {row.missingProfileFields.join(", ")}
                        </p>
                      ) : null}
                    </div>
                    {canAssignLoyalty && row.suggestedTier ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => {
                          void (async () => {
                            if (row.missingProfileFields?.length) {
                              notify.error(
                                loyaltyProfileIncompleteMessage(row.missingProfileFields)
                              );
                              return;
                            }
                            setBusyKey("loyalty-assign");
                            try {
                              const res = await fetch(
                                `/api/admin/customer-insight/contact/${encodeURIComponent(row.contactId)}/loyalty-assign`,
                                {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({
                                    tier: row.suggestedTier,
                                  }),
                                }
                              );
                              const data = await res.json().catch(() => ({}));
                              if (!res.ok) {
                                const detail =
                                  typeof data.error === "string"
                                    ? data.error
                                    : "Assign failed";
                                notify.error(detail);
                                return;
                              }
                              const pushErrors = Array.isArray(data.pushErrors)
                                ? (data.pushErrors as string[])
                                : [];
                              const erpUpdated =
                                typeof data.erpUpdated === "number"
                                  ? data.erpUpdated
                                  : 0;
                              const erpCreated =
                                typeof data.erpCreated === "number"
                                  ? data.erpCreated
                                  : 0;
                              const shopifyUpdated =
                                typeof data.shopifyUpdated === "number"
                                  ? data.shopifyUpdated
                                  : 0;
                              const createdBit =
                                erpCreated > 0 ? `, created ${erpCreated}` : "";
                              if (pushErrors.length > 0) {
                                notify.error(
                                  pushErrors[0] ??
                                    `Assigned ${row.eligibleGroup}, but ERP/Shopify updates failed (ERP ${erpUpdated}${createdBit}, Shopify ${shopifyUpdated})`
                                );
                              } else {
                                notify.success(
                                  data.retry
                                    ? `Retry OK: ERP ${erpUpdated}${createdBit}, Shopify ${shopifyUpdated}`
                                    : `Sent to ${row.eligibleGroup} (ERP ${row.erpGroup}${createdBit}, Shopify ${row.shopifyTag})`
                                );
                              }
                              if (pushErrors.length === 0 || erpUpdated > 0 || erpCreated > 0) {
                                setLoyaltyQueue((prev) =>
                                  prev.filter((x) => x.contactId !== row.contactId)
                                );
                              }
                            } catch {
                              notify.error("Assign failed");
                            } finally {
                              setBusyKey(null);
                            }
                          })();
                        }}
                      >
                        Send to {row.eligibleGroup}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : null}

      {myCallQueue.length > 0 || !canExportFilteredCsv ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Call update queue</CardTitle>
            <CardDescription>
              Contacts admin assigned for you to call. Never/oldest contacted first. Update
              writes Contact Master; logging a call outcome also clears the row.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {myCallQueue.length === 0 ? (
              <p className="text-muted-foreground text-sm">No assigned call-update contacts.</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {myCallQueue.map((row) => (
                  <li
                    key={row.contactId}
                    className="flex flex-col gap-2 px-3 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 font-medium">
                        <span className="truncate">{row.name}</span>
                        {row.newlyAllocatedBadge ? (
                          <span className="inline-flex shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                            Newly allocated
                          </span>
                        ) : null}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {row.phoneNumber ?? "No phone"} · tot {formatMoney(row.lifetimeTotal)}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        Last contacted {formatQueueDate(row.lastContactedAt)} · first purchased{" "}
                        {formatQueueDate(row.firstPurchaseAt ?? null)} · last purchased{" "}
                        {formatQueueDate(row.lastPurchaseAt)}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => void openQueueContact(row.contactId)}
                    >
                      Update
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : null}

          </TabsContent>
        ) : null}

        {canExportFilteredCsv ? (
          <TabsContent value="admin" className="flex flex-col gap-6">
      {canExportFilteredCsv ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">New register users</CardTitle>
            <CardDescription>
              Load shows new users and already-registered. Export is new users
              only — already-registered stay out of the file.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <label className="min-w-0 space-y-1 text-sm">
                <span className="text-muted-foreground">Allocated merchant</span>
                <InsightSearchableSelect
                  value={osRegAssignedMerchant}
                  options={merchantOptions}
                  placeholder="Any merchant"
                  allLabel="Any merchant"
                  searchPlaceholder="Search merchants…"
                  disabled={isBusy}
                  onChange={setOsRegAssignedMerchant}
                />
              </label>
              <label className="min-w-0 space-y-1 text-sm">
                <span className="text-muted-foreground">New register location</span>
                <InsightSearchableSelect
                  value={filterOsRegLocation}
                  options={osRegLocationOptions}
                  placeholder="Any location"
                  allLabel="Any location"
                  searchPlaceholder="Search locations…"
                  disabled={isBusy}
                  onChange={setFilterOsRegLocation}
                />
              </label>
              <div className="flex flex-wrap items-end gap-4 text-sm sm:col-span-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={osRegIncludeNew}
                    disabled={isBusy}
                    onChange={(e) => setOsRegIncludeNew(e.target.checked)}
                  />
                  New users
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={osRegIncludeAlready}
                    disabled={isBusy}
                    onChange={(e) => setOsRegIncludeAlready(e.target.checked)}
                  />
                  Already registered
                </label>
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <Button
                type="button"
                disabled={isBusy}
                onClick={() => void loadOsRegFilter()}
              >
                {busyKey === "os-reg-filter" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden />
                    Loading...
                  </>
                ) : (
                  "Load"
                )}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={isBusy}
                onClick={() => void exportOsRegFilter()}
              >
                {busyKey === "os-reg-export" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden />
                    Exporting...
                  </>
                ) : (
                  <>
                    <Download aria-hidden />
                    Export
                  </>
                )}
              </Button>
              {osRegResults ? (
                <p className="text-sm text-muted-foreground">
                  {osRegTotal.toLocaleString()} register user
                  {osRegTotal === 1 ? "" : "s"}
                </p>
              ) : null}
            </div>
            {osRegResults ? (
              <div className="overflow-x-auto rounded-md border text-xs">
                <table className="w-full">
                  <thead>
                    <tr className="bg-muted/30 text-left">
                      <th className="px-2 py-1">Name</th>
                      <th className="px-2 py-1">Phone</th>
                      <th className="px-2 py-1">Type</th>
                      <th className="px-2 py-1">Merchant</th>
                      <th className="px-2 py-1">Last purchased</th>
                    </tr>
                  </thead>
                  <tbody>
                    {osRegResults.length === 0 ? (
                      <tr className="border-t">
                        <td
                          colSpan={5}
                          className="text-muted-foreground px-2 py-2"
                        >
                          No register users for this selection.
                        </td>
                      </tr>
                    ) : (
                      osRegResults.map((row) => (
                        <tr key={row.contactId} className="border-t">
                          <td className="px-2 py-1">{row.name}</td>
                          <td className="px-2 py-1">{row.phoneNumber ?? "—"}</td>
                          <td className="px-2 py-1">
                            {row.osRegKind === "already_registered"
                              ? "Already registered"
                              : "New user"}
                          </td>
                          <td className="px-2 py-1">
                            {row.assignedMerchant ?? "Unallocated"}
                          </td>
                          <td className="px-2 py-1">
                            {row.lastPurchaseAt
                              ? formatAppDate(row.lastPurchaseAt)
                              : "—"}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {canExportFilteredCsv ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Merchant Allocation - Data Collection</CardTitle>
            <CardDescription>
              How many Contact Master rows are allocated to each merchant, split
              by loyalty tier, with the count that have both email and birthday
              on file. Pick a date range to also see calls taken and birthday /
              email collected in that window. Export CSV downloads the table.
              Export contacts downloads the full allocated list (name + phones);
              pick a merchant to scope it to them, or leave All merchants to get
              every allocated contact with its merchant.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">From</span>
                <Input
                  type="date"
                  value={allocationDateFrom}
                  disabled={isBusy}
                  onChange={(e) => setAllocationDateFrom(e.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">To</span>
                <Input
                  type="date"
                  value={allocationDateTo}
                  disabled={isBusy}
                  onChange={(e) => setAllocationDateTo(e.target.value)}
                />
              </label>
              <Button
                type="button"
                size="sm"
                disabled={isBusy}
                onClick={() => void loadAllocationSummary()}
              >
                {busyKey === "allocation-summary" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden />
                    Loading...
                  </>
                ) : (
                  "Apply range"
                )}
              </Button>
              {allocationDateFrom || allocationDateTo ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isBusy}
                  onClick={() => {
                    const today = todayIsoDate();
                    setAllocationDateFrom(today);
                    setAllocationDateTo(today);
                    void loadAllocationSummary();
                  }}
                >
                  Clear range
                </Button>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {allocationSummary
                  ? `${allocationSummary.allocatedTotal.toLocaleString()} allocated · ${allocationSummary.unallocatedCount.toLocaleString()} unallocated · ${allocationSummary.contactTotal.toLocaleString()} total`
                  : "Loading counts…"}
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-[12rem] space-y-1 text-sm">
                  <span className="text-muted-foreground">Export merchant</span>
                  <InsightSearchableSelect
                    value={allocationContactsMerchant}
                    options={merchantOptions}
                    placeholder="All merchants"
                    allLabel="All merchants"
                    searchPlaceholder="Search merchants…"
                    disabled={isBusy}
                    onChange={setAllocationContactsMerchant}
                  />
                </label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isBusy}
                  onClick={() => void loadAllocationSummary()}
                >
                  {busyKey === "allocation-summary" ? (
                    <>
                      <Loader2 className="animate-spin" aria-hidden />
                      Refreshing...
                    </>
                  ) : (
                    "Refresh"
                  )}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={isBusy || !allocationSummary}
                  onClick={() => void exportAllocationSummaryCsv()}
                >
                  {busyKey === "allocation-summary-export" ? (
                    <>
                      <Loader2 className="animate-spin" aria-hidden />
                      Exporting...
                    </>
                  ) : (
                    <>
                      <Download aria-hidden />
                      Export CSV
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isBusy}
                  onClick={() => void exportAllocationContactsCsv()}
                >
                  {busyKey === "allocation-contacts-export" ? (
                    <>
                      <Loader2 className="animate-spin" aria-hidden />
                      Exporting...
                    </>
                  ) : (
                    <>
                      <Download aria-hidden />
                      Export contacts
                    </>
                  )}
                </Button>
              </div>
            </div>
            {allocationSummary && allocationSummary.rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No allocated contacts yet.
              </p>
            ) : null}
            {allocationSummary && allocationSummary.rows.length > 0 ? (
              <div className="max-h-[28rem] overflow-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-background">
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="w-48 px-3 py-2 font-medium" rowSpan={2}>
                        Merchant
                      </th>
                      <th
                        className="border-l px-3 py-2 text-center font-medium"
                        colSpan={4}
                      >
                        Allocation
                      </th>
                      {allocationSummary.rows.some((r) => r.dateRangeStats) ? (
                        <>
                          <th
                            className="border-l px-3 py-2 text-right font-medium"
                            rowSpan={2}
                          >
                            Number of calls taken
                          </th>
                          <th
                            className="border-l px-3 py-2 text-center font-medium"
                            colSpan={2}
                          >
                            Birthday
                          </th>
                          <th
                            className="border-l px-3 py-2 text-center font-medium"
                            colSpan={2}
                          >
                            Email
                          </th>
                        </>
                      ) : null}
                      <th
                        className="border-l px-3 py-2 text-center font-medium"
                        colSpan={2}
                      >
                        Profile complete
                      </th>
                    </tr>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="border-l px-3 py-2 text-right font-medium">Platinum</th>
                      <th className="px-3 py-2 text-right font-medium">Gold</th>
                      <th className="px-3 py-2 text-right font-medium">Other</th>
                      <th className="px-3 py-2 text-right font-medium">Total</th>
                      {allocationSummary.rows.some((r) => r.dateRangeStats) ? (
                        <>
                          <th className="border-l px-3 py-2 text-right font-medium">
                            Count collected
                          </th>
                          <th className="px-3 py-2 text-right font-medium">
                            Percentage
                          </th>
                          <th className="border-l px-3 py-2 text-right font-medium">
                            Count collected
                          </th>
                          <th className="px-3 py-2 text-right font-medium">
                            Percentage
                          </th>
                        </>
                      ) : null}
                      <th className="border-l px-3 py-2 text-right font-medium">
                        Complete count
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Percentage
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {allocationSummary.rows
                      .filter((row) => {
                        const pick = allocationContactsMerchant.trim();
                        if (!pick) return true;
                        return row.merchantValue === pick;
                      })
                      .map((row) => (
                      <tr
                        key={row.merchantValue}
                        className="cursor-pointer hover:bg-muted/40"
                        onClick={() => {
                          setAllocationContactsMerchant(row.merchantValue);
                          setQueueMerchant(row.merchantValue);
                          setQueueCandidates(null);
                          setQueueSelectedIds([]);
                        }}
                      >
                        <td className="px-3 py-2">{row.merchantLabel}</td>
                        <td className="border-l px-3 py-2 text-right tabular-nums">
                          {row.platinum.toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {row.gold.toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {row.other.toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums font-medium">
                          {row.total.toLocaleString()}
                        </td>
                        {allocationSummary.rows.some((r) => r.dateRangeStats) ? (
                          row.dateRangeStats ? (
                            <>
                              <td className="border-l px-3 py-2 text-right tabular-nums">
                                {row.dateRangeStats.callsTaken.toLocaleString()}
                              </td>
                              <td className="border-l px-3 py-2 text-right tabular-nums">
                                {row.dateRangeStats.birthdayCount.toLocaleString()}
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums">
                                {row.dateRangeStats.birthdayPercent}%
                              </td>
                              <td className="border-l px-3 py-2 text-right tabular-nums">
                                {row.dateRangeStats.emailCount.toLocaleString()}
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums">
                                {row.dateRangeStats.emailPercent}%
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="border-l px-3 py-2 text-right text-muted-foreground"></td>
                              <td className="border-l px-3 py-2 text-right text-muted-foreground"></td>
                              <td className="px-3 py-2 text-right text-muted-foreground"></td>
                              <td className="border-l px-3 py-2 text-right text-muted-foreground"></td>
                              <td className="px-3 py-2 text-right text-muted-foreground"></td>
                            </>
                          )
                        ) : null}
                        <td className="border-l px-3 py-2 text-right tabular-nums font-medium">
                          {row.completeCount.toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {row.completePercent}%
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-muted/30">
                      <td className="px-3 py-2 text-muted-foreground">
                        Unallocated
                      </td>
                      <td className="border-l px-3 py-2 text-right text-muted-foreground"></td>
                      <td className="px-3 py-2 text-right text-muted-foreground"></td>
                      <td className="px-3 py-2 text-right text-muted-foreground"></td>
                      <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                        {allocationSummary.unallocatedCount.toLocaleString()}
                      </td>
                      {allocationSummary.rows.some((r) => r.dateRangeStats) ? (
                        <>
                          <td className="border-l px-3 py-2 text-right text-muted-foreground"></td>
                          <td className="border-l px-3 py-2 text-right text-muted-foreground"></td>
                          <td className="px-3 py-2 text-right text-muted-foreground"></td>
                          <td className="border-l px-3 py-2 text-right text-muted-foreground"></td>
                          <td className="px-3 py-2 text-right text-muted-foreground"></td>
                        </>
                      ) : null}
                      <td className="border-l px-3 py-2 text-right text-muted-foreground"></td>
                      <td className="px-3 py-2 text-right text-muted-foreground"></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {canExportFilteredCsv ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Merchant Allocation - Purchase Performance</CardTitle>
            <CardDescription>
              Allocation split by loyalty tier, next to how many of those contacts
              purchased in the selected window. Purchased Via shows what share of those
              purchases went through the allocated merchant vs. any other means. Export
              downloads the same table as CSV.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-[12rem] space-y-1 text-sm">
                <span className="text-muted-foreground">Allocated merchant</span>
                <InsightSearchableSelect
                  value={purchaseAssignedMerchant}
                  options={merchantOptions}
                  placeholder="All merchants"
                  allLabel="All merchants"
                  searchPlaceholder="Search merchants…"
                  disabled={isBusy}
                  onChange={setPurchaseAssignedMerchant}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">Range</span>
                <select
                  className="border-input bg-background flex h-9 w-full min-w-[10rem] rounded-md border px-3 text-sm"
                  value={purchasePreset}
                  disabled={isBusy}
                  onChange={(e) => setPurchasePreset(e.target.value as PurchaseCountPreset)}
                >
                  <option value="today">Today</option>
                  <option value="1-30">1 – 30 days</option>
                  <option value="31-90">31 – 90 days</option>
                  <option value="91-180">91 – 180 days</option>
                  <option value="181-365">181 – 365 days</option>
                  <option value="over-365">Over 365 days</option>
                  <option value="custom">Custom Range</option>
                </select>
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">Sort by</span>
                <select
                  className="border-input bg-background flex h-9 w-full min-w-[12rem] rounded-md border px-3 text-sm"
                  value={purchaseSortBy}
                  onChange={(e) =>
                    setPurchaseSortBy(parsePurchasePerformanceSort(e.target.value))
                  }
                >
                  {PURCHASE_PERFORMANCE_SORTS.map((sort) => (
                    <option key={sort} value={sort}>
                      {PURCHASE_PERFORMANCE_SORT_LABELS[sort]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">Min. purchases</span>
                <Input
                  type="number"
                  min={0}
                  step={1}
                  inputMode="numeric"
                  className="w-28"
                  value={purchaseMinPurchasesInput}
                  onChange={(e) => setPurchaseMinPurchasesInput(e.target.value)}
                  onBlur={() => setPurchaseMinPurchasesInput(String(purchaseMinPurchases))}
                />
              </label>
              {purchasePreset === "custom" ? (
                <>
                  <label className="space-y-1 text-sm">
                    <span className="text-muted-foreground">From</span>
                    <Input
                      type="date"
                      value={purchaseCustomFrom}
                      disabled={isBusy}
                      onChange={(e) => setPurchaseCustomFrom(e.target.value)}
                    />
                  </label>
                  <label className="space-y-1 text-sm">
                    <span className="text-muted-foreground">To</span>
                    <Input
                      type="date"
                      value={purchaseCustomTo}
                      disabled={isBusy}
                      onChange={(e) => setPurchaseCustomTo(e.target.value)}
                    />
                  </label>
                </>
              ) : null}
              <Button
                type="button"
                size="sm"
                disabled={isBusy}
                onClick={() => void loadPurchaseCountSummary()}
              >
                {busyKey === "purchase-count-summary" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden />
                    Loading...
                  </>
                ) : (
                  "Apply range"
                )}
              </Button>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isBusy}
                onClick={() => void loadPurchaseCountSummary()}
              >
                {busyKey === "purchase-count-summary" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden />
                    Refreshing...
                  </>
                ) : (
                  "Refresh"
                )}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={isBusy || !purchaseCountSummary}
                onClick={() => void exportPurchaseCountCsv()}
              >
                {busyKey === "purchase-count-export" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden />
                    Exporting...
                  </>
                ) : (
                  <>
                    <Download aria-hidden />
                    Export CSV
                  </>
                )}
              </Button>
            </div>
            {purchaseCountSummary && purchaseCountSummary.rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No allocated contacts yet.</p>
            ) : null}
            {purchaseCountSummary && purchaseCountSummary.rows.length > 0 ? (
              <div className="max-h-[28rem] overflow-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-background">
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="w-48 px-3 py-2 font-medium" rowSpan={2}>
                        Merchant
                      </th>
                      <th className="border-l px-3 py-2 text-center font-medium" colSpan={4}>
                        Allocation
                      </th>
                      <th className="border-l px-3 py-2 text-center font-medium" colSpan={4}>
                        Purchase Count
                      </th>
                      <th className="border-l px-3 py-2 text-center font-medium" colSpan={2}>
                        Purchased Channel %
                      </th>
                    </tr>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="border-l px-3 py-2 text-right font-medium">Platinum</th>
                      <th className="px-3 py-2 text-right font-medium">Gold</th>
                      <th className="px-3 py-2 text-right font-medium">Other</th>
                      <th className="px-3 py-2 text-right font-medium">Total</th>
                      <th className="border-l px-3 py-2 text-right font-medium">Platinum</th>
                      <th className="px-3 py-2 text-right font-medium">Gold</th>
                      <th className="px-3 py-2 text-right font-medium">Other</th>
                      <th className="px-3 py-2 text-right font-medium">Total</th>
                      <th className="border-l px-3 py-2 text-right font-medium">By Merchant</th>
                      <th className="px-3 py-2 text-right font-medium">Other Channels</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {visiblePurchaseCountRows.length === 0 ? (
                      <tr>
                        <td
                          className="px-3 py-4 text-center text-muted-foreground"
                          colSpan={11}
                        >
                          No merchants match the current filters.
                        </td>
                      </tr>
                    ) : null}
                    {visiblePurchaseCountRows.map((row) => (
                      <tr
                        key={row.merchantValue}
                        className="cursor-pointer hover:bg-muted/40"
                        onClick={() => {
                          setQueueMerchant(row.merchantValue);
                          setQueueCandidates(null);
                          setQueueSelectedIds([]);
                        }}
                      >
                        <td className="px-3 py-2">{row.merchantLabel}</td>
                        <td className="border-l px-3 py-2 text-right tabular-nums">
                          {row.allocation.platinum.toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {row.allocation.gold.toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {row.allocation.other.toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums font-medium">
                          {row.allocation.total.toLocaleString()}
                        </td>
                        <td className="border-l px-3 py-2 text-right tabular-nums">
                          {row.purchaseCount.platinum.toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {row.purchaseCount.gold.toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {row.purchaseCount.other.toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums font-medium">
                          {row.purchaseCount.total.toLocaleString()}
                        </td>
                        <td
                          className="border-l px-3 py-2 text-right tabular-nums"
                          title={`${(row.purchaseChannel?.byMerchant ?? 0).toLocaleString()} purchased via merchant`}
                        >
                          {row.purchaseCount.total > 0
                            ? `${row.purchaseChannel?.byMerchantPercent ?? 0}%`
                            : "—"}
                        </td>
                        <td
                          className="px-3 py-2 text-right tabular-nums"
                          title={`${(row.purchaseChannel?.byOther ?? 0).toLocaleString()} purchased via other means`}
                        >
                          {row.purchaseCount.total > 0
                            ? `${row.purchaseChannel?.byOtherPercent ?? 0}%`
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {canExportFilteredCsv ? <CallConversionCards /> : null}

      {canExportFilteredCsv ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Loyalty eligible</CardTitle>
            <CardDescription>
              Merchant-wise pending loyalty-eligible count and MTD updated count.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-[12rem] space-y-1 text-sm">
                <span className="text-muted-foreground">Allocated merchant</span>
                <InsightSearchableSelect
                  value={loyaltyAssignedMerchant}
                  options={merchantOptions}
                  placeholder="All merchants"
                  allLabel="All merchants"
                  searchPlaceholder="Search merchants…"
                  disabled={isBusy}
                  onChange={setLoyaltyAssignedMerchant}
                />
              </label>
              <Button
                type="button"
                size="sm"
                disabled={isBusy}
                onClick={() => void loadLoyaltyEligibleSummary()}
              >
                {busyKey === "loyalty-eligible-summary" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden />
                    Loading...
                  </>
                ) : (
                  "Load"
                )}
              </Button>
              {loyaltyEligibleSummary ? (
                <p className="text-sm">
                  {loyaltyAssignedMerchant.trim() ? "Pending" : "Company pending"}:{" "}
                  <span className="font-semibold tabular-nums">
                    {loyaltyEligibleSummary.company.pending.toLocaleString()}
                  </span>
                  {" · "}
                  MTD updated:{" "}
                  <span className="font-semibold tabular-nums">
                    {loyaltyEligibleSummary.company.mtdUpdated.toLocaleString()}
                  </span>
                </p>
              ) : null}
            </div>
            {loyaltyEligibleSummary ? (
              <div className="overflow-x-auto rounded-md border text-xs">
                <table className="w-full">
                  <thead>
                    <tr className="bg-muted/30 text-left">
                      <th className="px-2 py-1">Merchant</th>
                      <th className="px-2 py-1 text-right">Pending</th>
                      <th className="px-2 py-1 text-right">MTD updated</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loyaltyEligibleSummary.merchants.length === 0 ? (
                      <tr className="border-t">
                        <td
                          colSpan={3}
                          className="text-muted-foreground px-2 py-2"
                        >
                          No merchant rows.
                        </td>
                      </tr>
                    ) : (
                      loyaltyEligibleSummary.merchants.map((row) => (
                        <tr key={row.merchantLabel} className="border-t">
                          <td className="px-2 py-1">{row.merchantLabel}</td>
                          <td className="px-2 py-1 text-right tabular-nums">
                            {row.pending.toLocaleString()}
                          </td>
                          <td className="px-2 py-1 text-right tabular-nums">
                            {row.mtdUpdated.toLocaleString()}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {canExportFilteredCsv ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Assign merchant call queue</CardTitle>
            <CardDescription>
              Pick a merchant (or leave Any), then use any filter alone or together. Combined
              filters AND (Push to Gold + Push to Platinum = either band). Merchant Any =
              all allocated contacts. Push labels do not show amounts. Hidden logic: contacted
              within 2 months, 7-day Not Responding, Black List / Wrong Number,
              already queued (no allocation cooling). Not allocated = no merchant, with a
              phone. Export Excel downloads that filtered list (same filters as Load).
              Export report is the sales report only.
              Not contacted = no real call yet (allocation does not count). Assigned
              from/to limits to queue rows in that range. Import Excel reallocates
              Contact Master to the merchant, queues them, and shows Newly
              allocated (hidden if contacted within 2 months). Call update
              clears the row and updates last contacted. Assign / Import still need a merchant.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <label className="min-w-0 space-y-1 text-sm">
                <span className="text-muted-foreground">Merchant</span>
                <InsightSearchableSelect
                  value={queueMerchant}
                  options={queueMerchantOptions}
                  placeholder="Any merchant"
                  allLabel="Any merchant"
                  searchPlaceholder="Search merchants…"
                  disabled={isBusy}
                  onChange={(next) => {
                    setQueueMerchant(next);
                    setQueueCandidates(null);
                    setQueueSelectedIds([]);
                  }}
                />
              </label>
              <label className="min-w-0 space-y-1 text-sm">
                <span className="text-muted-foreground">Loyalty</span>
                <select
                  className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
                  value={queueLoyalty}
                  disabled={isBusy}
                  onChange={(e) => setQueueLoyalty(e.target.value)}
                >
                  <option value="">Any</option>
                  <option value="unassigned">Not yet assigned</option>
                  <option value="standard">Standard</option>
                  <option value="gold">Gold</option>
                  <option value="platinum">Platinum</option>
                </select>
              </label>
              <label className="min-w-0 space-y-1 text-sm">
                <span className="text-muted-foreground">Call update status</span>
                <select
                  className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
                  value={queueCallUpdateStatus}
                  disabled={isBusy}
                  onChange={(e) => setQueueCallUpdateStatus(e.target.value)}
                >
                  <option value="">Any</option>
                  {CALL_CENTER_CATEGORY_VALUES.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0 space-y-1 text-sm">
                <span className="text-muted-foreground">Brand</span>
                <InsightSearchableMultiSelect
                  values={queueBrands}
                  options={queueBrandOptions}
                  placeholder="Any brand"
                  searchPlaceholder="Search brands…"
                  allLabel="Any brand"
                  disabled={isBusy}
                  onChange={setQueueBrands}
                />
              </label>
              <label className="min-w-0 space-y-1 text-sm">
                <span className="text-muted-foreground">Hidden logic</span>
                <select
                  className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
                  value={queueHideFilter}
                  disabled={isBusy}
                  onChange={(e) =>
                    setQueueHideFilter(
                      e.target.value as "all" | "eligible" | "hidden"
                    )
                  }
                >
                  <option value="all">All matching</option>
                  <option value="eligible">Eligible only</option>
                  <option value="hidden">Hidden only</option>
                </select>
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">Last purchase from</span>
                <Input
                  type="date"
                  value={queueLastPurchaseFrom}
                  disabled={isBusy}
                  onChange={(e) => setQueueLastPurchaseFrom(e.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">Last purchase to</span>
                <Input
                  type="date"
                  value={queueLastPurchaseTo}
                  disabled={isBusy}
                  onChange={(e) => setQueueLastPurchaseTo(e.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">Allocated from</span>
                <Input
                  type="date"
                  value={queueAllocatedFrom}
                  disabled={isBusy}
                  onChange={(e) => setQueueAllocatedFrom(e.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">Allocated to</span>
                <Input
                  type="date"
                  value={queueAllocatedTo}
                  disabled={isBusy}
                  onChange={(e) => setQueueAllocatedTo(e.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">Assigned from</span>
                <Input
                  type="date"
                  value={queueAssignedFrom}
                  disabled={isBusy}
                  onChange={(e) => setQueueAssignedFrom(e.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-muted-foreground">Assigned to</span>
                <Input
                  type="date"
                  value={queueAssignedTo}
                  disabled={isBusy}
                  onChange={(e) => setQueueAssignedTo(e.target.value)}
                />
              </label>
              <div className="flex flex-wrap items-end gap-3 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={queuePushGold}
                    disabled={isBusy}
                    onChange={(e) => setQueuePushGold(e.target.checked)}
                  />
                  Push to Gold
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={queuePushPlatinum}
                    disabled={isBusy}
                    onChange={(e) => setQueuePushPlatinum(e.target.checked)}
                  />
                  Push to Platinum
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={queueNotContacted}
                    disabled={isBusy}
                    onChange={(e) => setQueueNotContacted(e.target.checked)}
                  />
                  Not contacted
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={queueNotInterestedInLoyalty}
                    disabled={isBusy}
                    onChange={(e) =>
                      setQueueNotInterestedInLoyalty(e.target.checked)
                    }
                  />
                  Not interested in loyalty
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={queueNotAllocated}
                    disabled={isBusy}
                    onChange={(e) => setQueueNotAllocated(e.target.checked)}
                  />
                  Not allocated
                </label>
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <Button
                type="button"
                disabled={isBusy}
                onClick={() => void loadQueueCandidates(1)}
              >
                {busyKey === "queue-candidates" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden />
                    Loading...
                  </>
                ) : (
                  "Load allocated"
                )}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={isBusy}
                onClick={() => void exportQueueAssignments()}
              >
                {busyKey === "queue-export" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden />
                    Exporting...
                  </>
                ) : (
                  <>
                    <Download aria-hidden />
                    Export Excel
                  </>
                )}
              </Button>
              <input
                ref={queueImportInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                disabled={isBusy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void importQueueAssignments(file);
                }}
              />
              <Button
                type="button"
                variant="outline"
                disabled={isBusy || !queueMerchant}
                onClick={() => queueImportInputRef.current?.click()}
              >
                {busyKey === "queue-import" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden />
                    Importing...
                  </>
                ) : (
                  <>
                    <Upload aria-hidden />
                    Import Excel
                  </>
                )}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={isBusy}
                onClick={() => void loadQueueReport()}
              >
                {busyKey === "queue-report" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden />
                    Loading...
                  </>
                ) : (
                  "Sales report"
                )}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={isBusy}
                onClick={() => void exportQueueReport()}
              >
                {busyKey === "queue-report-export" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden />
                    Exporting...
                  </>
                ) : (
                  <>
                    <Download aria-hidden />
                    Export report
                  </>
                )}
              </Button>
            </div>
            {queueCandidates ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">
                    {queueAllocatedTotal > 0
                      ? `${queueAllocatedTotal.toLocaleString()} allocated · `
                      : null}
                    {queueEligibleTotal.toLocaleString()} eligible to assign ·{" "}
                    {queueCandidateTotal.toLocaleString()} shown · phone + last
                    contacted · oldest/never contacted first, then oldest purchase
                    {queueHideFilter === "eligible" &&
                    queueAllocatedTotal > queueEligibleTotal ? (
                      <>
                        {" "}
                        · rest hidden (contacted within 2 months, Not Responding
                        7 days, already queued, Black List / Wrong Number)
                      </>
                    ) : null}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1 text-xs">
                      Count
                      <Input
                        className="h-8 w-20"
                        type="number"
                        min={1}
                        value={queueSelectCount}
                        disabled={isBusy}
                        onChange={(e) => setQueueSelectCount(e.target.value)}
                      />
                    </label>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isBusy || !queueSelectCount}
                      onClick={() => {
                        const n = Number(queueSelectCount);
                        if (!Number.isFinite(n) || n < 1) {
                          notify.error("Enter a positive count.");
                          return;
                        }
                        void selectQueueEligibleCount(n);
                      }}
                    >
                      {busyKey === "queue-eligible" ? (
                        <>
                          <Loader2 className="animate-spin" aria-hidden />
                          Selecting...
                        </>
                      ) : (
                        "Select count"
                      )}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isBusy || queueCandidates.length === 0}
                      onClick={() =>
                        setQueueSelectedIds(
                          queueCandidates
                            .filter((row) => !row.hidden && !row.queued)
                            .map((row) => row.contactId)
                        )
                      }
                    >
                      Select page
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void selectQueueEligibleCount()}
                    >
                      Select all
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isBusy || queueSelectedIds.length === 0}
                      onClick={() => setQueueSelectedIds([])}
                    >
                      Clear
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={isBusy || queueSelectedIds.length === 0}
                      onClick={() => void assignSelectedToQueue()}
                    >
                      {busyKey === "queue-assign" ? (
                        <>
                          <Loader2 className="animate-spin" aria-hidden />
                          Assigning...
                        </>
                      ) : (
                        `Assign ${queueSelectedIds.length || ""}`.trim()
                      )}
                    </Button>
                  </div>
                </div>
                <ul className="max-h-[28rem] divide-y overflow-auto rounded-md border">
                  {queueCandidates.map((row) => {
                    const blocked = Boolean(row.hidden || row.queued);
                    const checked = queueSelectedIds.includes(row.contactId);
                    return (
                      <li key={row.contactId}>
                        <label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm">
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={checked}
                            disabled={blocked}
                            onChange={() => {
                              if (blocked) return;
                              setQueueSelectedIds((prev) =>
                                checked
                                  ? prev.filter((id) => id !== row.contactId)
                                  : [...prev, row.contactId]
                              );
                            }}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium">
                              {row.name}
                              {row.queued ? (
                                <span className="text-muted-foreground ml-2 text-xs font-normal">
                                  already queued
                                </span>
                              ) : row.hideReason ? (
                                <span className="text-muted-foreground ml-2 text-xs font-normal">
                                  {row.hideReason}
                                </span>
                              ) : null}
                            </span>
                            <span className="text-muted-foreground block text-xs">
                              {row.phoneNumber ?? "No phone"} · tot{" "}
                              {formatMoney(row.lifetimeTotal)}
                            </span>
                            <span className="text-muted-foreground block text-xs">
                              Call status {row.callUpdateStatus ?? "N/A"} · Last contacted{" "}
                              {formatQueueDate(row.lastContactedAt)} · first
                              purchased {formatQueueDate(row.firstPurchaseAt ?? null)} · last
                              purchased {formatQueueDate(row.lastPurchaseAt)}
                              {row.loyaltyStage
                                ? ` · ${row.loyaltyStage}`
                                : ""}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
                {queueCandidateTotal > queueCandidatePageSize ? (
                  <div className="flex items-center justify-between gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isBusy || queueCandidatePage <= 1}
                      onClick={() => void loadQueueCandidates(queueCandidatePage - 1)}
                    >
                      Previous
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      Page {queueCandidatePage} of{" "}
                      {Math.max(
                        1,
                        Math.ceil(queueCandidateTotal / queueCandidatePageSize)
                      )}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={
                        isBusy ||
                        queueCandidatePage >=
                          Math.ceil(queueCandidateTotal / queueCandidatePageSize)
                      }
                      onClick={() => void loadQueueCandidates(queueCandidatePage + 1)}
                    >
                      Next
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
            {queueReport ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">Sales after assign</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isBusy}
                    onClick={() => void exportQueueReport()}
                  >
                    {busyKey === "queue-report-export" ? (
                      <>
                        <Loader2 className="animate-spin" aria-hidden />
                        Exporting...
                      </>
                    ) : (
                      <>
                        <Download aria-hidden />
                        Export
                      </>
                    )}
                  </Button>
                </div>
                <div className="overflow-x-auto rounded-md border text-xs">
                  <table className="w-full">
                    <thead>
                      <tr className="bg-muted/30 text-left">
                        <th className="px-2 py-1">Merchant</th>
                        <th className="px-2 py-1 text-right">Assigned</th>
                        <th className="px-2 py-1 text-right">Contacted</th>
                        <th className="px-2 py-1 text-right">After assign</th>
                        <th className="px-2 py-1 text-right">After contact</th>
                      </tr>
                    </thead>
                    <tbody>
                      {queueReport.byMerchant.map((row) => (
                        <tr key={row.merchantLabel} className="border-t">
                          <td className="px-2 py-1">{row.merchantLabel}</td>
                          <td className="px-2 py-1 text-right">{row.assignedCount}</td>
                          <td className="px-2 py-1 text-right">{row.contactedCount}</td>
                          <td className="px-2 py-1 text-right">
                            {formatMoney(row.salesAfterAssignment)}
                          </td>
                          <td className="px-2 py-1 text-right">
                            {formatMoney(row.salesAfterContact)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {queueReport.rows.length > 0 ? (
                  <div className="overflow-x-auto rounded-md border text-xs">
                    <table className="w-full">
                      <thead>
                        <tr className="bg-muted/30 text-left">
                          <th className="px-2 py-1">Assigned date</th>
                          <th className="px-2 py-1">Merchant</th>
                          <th className="px-2 py-1">Name</th>
                          <th className="px-2 py-1">Status</th>
                          <th className="px-2 py-1">Call status</th>
                          <th className="px-2 py-1">Loyalty stage</th>
                          <th className="px-2 py-1 text-right">After assign</th>
                          <th className="px-2 py-1 text-right">After contact</th>
                          <th className="px-2 py-1">Remark</th>
                        </tr>
                      </thead>
                      <tbody>
                        {queueReport.rows.map((row) => (
                          <tr key={row.queueId ?? row.contactId ?? row.name} className="border-t">
                            <td className="px-2 py-1 whitespace-nowrap">
                              {formatQueueDate(row.assignedAt ?? null)}
                            </td>
                            <td className="px-2 py-1">{row.merchantLabel}</td>
                            <td className="px-2 py-1">{row.name}</td>
                            <td className="px-2 py-1">{row.status}</td>
                            <td className="px-2 py-1">{row.category?.trim() || "N/A"}</td>
                            <td className="px-2 py-1">
                              {row.loyaltyStage ?? "—"}
                            </td>
                            <td className="px-2 py-1 text-right">
                              {formatMoney(row.salesAfterAssignment ?? 0)}
                            </td>
                            <td className="px-2 py-1 text-right">
                              {formatMoney(row.salesAfterContact ?? 0)}
                            </td>
                            <td className="px-2 py-1 max-w-xs break-words whitespace-pre-wrap">
                              {row.remark?.trim() || "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-muted-foreground text-xs">No detail rows.</p>
                )}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

          </TabsContent>
        ) : null}
      </Tabs>

      <Dialog
        open={notInterestedOpen}
        onOpenChange={(open) => {
          setNotInterestedOpen(open);
          if (!open) setNotInterestedReason("");
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Not interested in loyalty</DialogTitle>
            <DialogDescription>
              Removes this customer from the merchant eligible list. They can
              request later from this page.
            </DialogDescription>
          </DialogHeader>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Reason (optional)</span>
            <Textarea
              value={notInterestedReason}
              onChange={(e) => setNotInterestedReason(e.target.value)}
              disabled={isBusy}
              maxLength={2000}
              rows={3}
              placeholder="Why they declined"
            />
          </label>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={isBusy}
              onClick={() => {
                setNotInterestedOpen(false);
                setNotInterestedReason("");
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={isBusy}
              onClick={() =>
                void postLoyaltyOutreach("not_interested", notInterestedReason)
              }
            >
              {busyKey === "loyalty" ? (
                <>
                  <Loader2 className="animate-spin" aria-hidden />
                  Saving...
                </>
              ) : (
                "Remove from list"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {canManualLoyaltyOverride && selectedContactId ? (
        <ManualLoyaltyDialog
          open={manualLoyaltyOpen}
          onOpenChange={setManualLoyaltyOpen}
          contactId={selectedContactId}
          tiers={insight?.manualLoyaltyTiers ?? []}
          disabled={isBusy}
          onAssigned={async () => {
            await loadInsight(selectedContactId, invoicePage);
          }}
        />
      ) : null}
    </div>
  );
}
