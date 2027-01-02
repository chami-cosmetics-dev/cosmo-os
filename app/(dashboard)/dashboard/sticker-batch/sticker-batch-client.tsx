"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronsUpDown, Loader2, Printer, Save } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useConfirmationDialog } from "@/components/providers/confirmation-dialog-provider";
import { StickerPreviewCard } from "@/components/organisms/sticker-preview-card";
import { VaultStickerPreviewCard } from "@/components/organisms/vault-sticker-preview-card";
import {
  isNmrApprovedItemCode,
  normalizeNmrItemCode,
} from "@/lib/nmr-approved-items";
import { notify } from "@/lib/notify";
import type { PriceUpdateBatchDraft } from "@/lib/price-updates/types";
import {
  expireFromManufacture,
  formatDateTyping,
  isManufactureDateAllowed,
  MANUFACTURE_DATE_TOO_OLD_MESSAGE,
  parseDDMMYYYY,
} from "@/lib/sticker-dates";
import {
  isBlankStickerBatchRow,
  isCompleteStickerBatchRow,
  stickerBatchRowsAllowSave,
} from "@/lib/sticker-batch-rows";
import { cleanStickerItemName } from "@/lib/sticker-item-name";
import {
  expandItemsByQuantity,
  normalizeQuantity,
  totalStickerCount,
} from "@/lib/sticker-print-quantity";
import {
  isChamiLocation,
  isLwkLocation,
  lookupErpPriceBySku,
  resolveStickerUnitPrice,
  type StickerPriceChannel,
} from "@/lib/sticker-unit-price";

const isVault = process.env.NEXT_PUBLIC_APP_NAME === "Vault OS";

type SupplierOption = {
  id: string;
  name: string;
  code: string;
};

type LocationOption = {
  id: string;
  name: string;
  locationReference: string | null;
  invoicePhone: string | null;
};

function formatLocationShort(location: Pick<LocationOption, "name" | "locationReference">): string {
  const reference = location.locationReference?.trim();
  if (reference) return reference;
  return location.name;
}

function formatLocationFull(location: Pick<LocationOption, "name" | "locationReference">): string {
  const reference = location.locationReference?.trim();
  if (reference) return `${reference} — ${location.name}`;
  return location.name;
}

type ItemCatalogRow = {
  id: string;
  companyLocationId: string;
  sku: string | null;
  barcode: string | null;
  productTitle: string;
  variantTitle: string | null;
  price: string;
  compareAtPrice: string | null;
};

type ItemRow = {
  id: string;
  locationId: string;
  itemCode: string;
  itemName: string;
  unitPrice: string;
  quantity: string;
  manufactureDate: string;
  expireDate: string;
  age: string;
};

type BatchOption = {
  id: string;
  batchName: string;
  mode: "single" | "multiple" | "unassigned";
};

type BatchDetailsResponse = {
  supplierName?: string;
  supplierCode?: string;
  companyName?: string;
  companyAddress?: string;
  printCosmeticsLogo?: boolean;
  printSignatureMark?: boolean;
  priceUpdateManaged?: boolean;
  priceUpdateCanPrint?: boolean;
  items?: Array<{
    itemCode: string;
    itemName: string;
    unitPrice: string;
    quantity: number;
    manufactureDate: string;
    expireDate: string;
    locationId?: string | null;
    locationReference?: string | null;
    locationName?: string | null;
    locationAddress?: string | null;
    locationPhone?: string | null;
  }>;
  error?: string;
};

type BatchPreviewMeta = {
  supplierName: string;
  supplierCode: string;
  companyName: string;
  companyAddress: string;
  locationReference: string;
  locationAddress: string;
  locationPhone: string;
};

type LoadedBatchSnapshot = {
  batchId: string;
  locationId: string;
  mode: "multiple";
  rows: Array<{
    locationId: string;
    itemCode: string;
    itemName: string;
    unitPrice: string;
    quantity: string;
    manufactureDate: string;
    expireDate: string;
  }>;
};

type BatchHistoryRow = {
  id: string;
  batchName: string;
  remark: string | null;
  createdAt: string;
  supplierName: string;
  itemCount: number;
};

interface StickerBatchClientProps {
  initialPriceUpdateDraft?: PriceUpdateBatchDraft;
  managedOnly?: boolean;
  canPrintManaged?: boolean;
  reloadWorkspaceOnChange?: boolean;
  suppliers: SupplierOption[];
  locations: LocationOption[];
  itemCatalog: ItemCatalogRow[];
  /** Cosmo ERP OGF Price List rates keyed by SKU (for USP / LWK OGF shop location). */
  lwkPriceBySku: Record<string, string>;
  /** Cosmo ERP Standard Selling rates keyed by SKU (non-LWK stickers). */
  standardSellingBySku: Record<string, string>;
  /** ERP GCC PRICE LIST rates keyed by SKU (Chami location 005 shop). */
  gccPriceBySku: Record<string, string>;
  companyName: string;
  companyAddress: string;
  initialBatches: BatchOption[];
  today: string;
  initialSelectedBatchId?: string;
  initialTab?: "batch" | "history";
  initialHistoryRows?: BatchHistoryRow[];
  nmrApprovedItemCodes: string[];
}

const selectClassName = "";

const textareaClassName =
  "flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 md:text-sm";
const inlineChangedClass = "";
const ITEMS_DRAFT_STORAGE_KEY = "sticker_batch_items_draft_v1";

function getColomboDateKey(date: Date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function createEmptyRow(id: string): ItemRow {
  return {
    id,
    locationId: "",
    itemCode: "",
    itemName: "",
    unitPrice: "",
    quantity: "",
    manufactureDate: "",
    expireDate: "",
    age: "",
  };
}

function formatToTwoDecimals(value: string) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return "";
  return num.toFixed(2);
}

function computeAge(manufactureDate: string, expireDate: string) {
  const mfg = parseDDMMYYYY(manufactureDate);
  const exp = parseDDMMYYYY(expireDate);
  if (!mfg || !exp || exp < mfg) return "";

  let months =
    (exp.getFullYear() - mfg.getFullYear()) * 12 +
    (exp.getMonth() - mfg.getMonth());
  if (exp.getDate() < mfg.getDate()) months -= 1;
  if (months < 0) return "";

  const yearsPart = Math.floor(months / 12);
  const monthsPart = months % 12;
  return `${yearsPart}Y ${monthsPart}M`;
}

function getInlineChangeClass(value: string) {
  return value.trim() ? inlineChangedClass : "";
}

function formatDateFromApi(value: string | null | undefined) {
  if (value == null || String(value).trim() === "") return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getTime() === 0) return "";
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = String(date.getFullYear());
  return `${day}/${month}/${year}`;
}

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Colombo",
  }).format(date);
}

export function StickerBatchClient({
  initialPriceUpdateDraft,
  managedOnly = false,
  canPrintManaged = false,
  reloadWorkspaceOnChange = false,
  suppliers,
  locations,
  itemCatalog,
  lwkPriceBySku: initialLwkPriceBySku,
  standardSellingBySku: initialStandardSellingBySku,
  gccPriceBySku: initialGccPriceBySku,
  companyName,
  companyAddress,
  initialBatches,
  today,
  initialSelectedBatchId = "",
  initialTab = "batch",
  initialHistoryRows = [],
  nmrApprovedItemCodes,
}: StickerBatchClientProps) {
  const { confirm } = useConfirmationDialog();
  const nmrApprovedItemCodeSet = useMemo(
    () => new Set(nmrApprovedItemCodes.map(normalizeNmrItemCode)),
    [nmrApprovedItemCodes],
  );
  const [saving, setSaving] = useState(false);
  const [priceUpdateDraft, setPriceUpdateDraft] = useState(initialPriceUpdateDraft ?? null);
  const priceUpdateSavePendingRef = useRef(false);
  const [activeTab, setActiveTab] = useState<"batch" | "history">(initialTab);
  const [supplierId, setSupplierId] = useState("");
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [batchName, setBatchName] = useState(initialPriceUpdateDraft?.batchName ?? "");
  const [batchDate, setBatchDate] = useState(today);
  const [remark, setRemark] = useState(initialPriceUpdateDraft?.remark ?? "");
  const [printCosmeticsLogo, setPrintCosmeticsLogo] = useState(initialPriceUpdateDraft?.printCosmeticsLogo ?? true);
  const [printSignatureMark, setPrintSignatureMark] = useState(false);
  const [batches, setBatches] = useState<BatchOption[]>(initialBatches);
  const [selectedBatchId, setSelectedBatchId] = useState(initialPriceUpdateDraft ? "" : initialSelectedBatchId.trim());
  const [loadedBatchAccess, setLoadedBatchAccess] = useState<{
    id: string;
    priceUpdateManaged: boolean;
    priceUpdateCanPrint: boolean;
  } | null>(null);
  // Block stale async price responses immediately, before the next render/effect.
  const batchEditsBlockedRef = useRef(!initialPriceUpdateDraft && Boolean(initialSelectedBatchId.trim()));
  const isBatchLoading = Boolean(selectedBatchId && loadedBatchAccess?.id !== selectedBatchId);
  const priceUpdateManaged = loadedBatchAccess?.id === selectedBatchId &&
    loadedBatchAccess.priceUpdateManaged;
  const batchItemsReadOnly = priceUpdateDraft ? saving : managedOnly || isBatchLoading || priceUpdateManaged;
  const batchHeaderReadOnly = batchItemsReadOnly;
  const autoPricesDisabled = Boolean(priceUpdateDraft) || batchItemsReadOnly;
  const [selectedLocationId, setSelectedLocationId] = useState(initialPriceUpdateDraft?.companyLocationId ?? "");
  const [rowsToAdd, setRowsToAdd] = useState("");
  const [historyRows, setHistoryRows] = useState<BatchHistoryRow[]>(initialHistoryRows);
  const [rows, setRows] = useState<ItemRow[]>([]);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const [isPreviewLifted, setIsPreviewLifted] = useState(false);
  const [savingItems, setSavingItems] = useState(false);
  const [checkingPrint, setCheckingPrint] = useState(false);
  const [lwkPriceBySku, setLwkPriceBySku] = useState(initialLwkPriceBySku);
  const [standardSellingBySku, setStandardSellingBySku] = useState(
    initialStandardSellingBySku
  );
  const [gccPriceBySku, setGccPriceBySku] = useState(initialGccPriceBySku);
  const [chamiChannel, setChamiChannel] = useState<StickerPriceChannel>("online");
  const chamiChannelTouchedRef = useRef(false);
  const [loadedSnapshot, setLoadedSnapshot] = useState<LoadedBatchSnapshot | null>(null);
  const [previewMeta, setPreviewMeta] = useState<BatchPreviewMeta>({
    supplierName: "",
    supplierCode: "",
    companyName,
    companyAddress,
    locationReference: "",
    locationAddress: "",
    locationPhone: "",
  });
  const [itemsResetKey, setItemsResetKey] = useState(0);
  const nextRowIdRef = useRef(1);
  const hasRestoredDraftRef = useRef(false);
  const initialBatchAppliedRef = useRef(false);
  const skipNextDraftPersistRef = useRef(false);
  const restoreDraftBatchIdRef = useRef<string | null>(null);
  const [batchLoadNonce, setBatchLoadNonce] = useState(0);
  const canSaveBatch = supplierId.trim() !== "" && batchName.trim() !== "";
  const canAddRows = (Boolean(priceUpdateDraft) || selectedBatchId.trim() !== "") && !batchItemsReadOnly;
  const canSaveFilledRows = useMemo(
    () => stickerBatchRowsAllowSave(rows),
    [rows]
  );
  const priceUpdateLinkedQuantity = priceUpdateDraft ? rows.reduce((total, row) => {
    const quantity = Number(row.quantity);
    const matchesSource = row.locationId === priceUpdateDraft.companyLocationId &&
      row.itemCode.trim().toUpperCase() === priceUpdateDraft.sku.trim().toUpperCase() &&
      Number(row.unitPrice) === priceUpdateDraft.unitPrice;
    return matchesSource && Number.isInteger(quantity) && quantity > 0 ? total + quantity : total;
  }, 0) : 0;

  const showPrintControls = !priceUpdateDraft && !isBatchLoading &&
    (!priceUpdateManaged || (canPrintManaged && loadedBatchAccess?.priceUpdateCanPrint === true));
  const canPrintRows = showPrintControls && (priceUpdateManaged
    ? rows.some((row) => row.itemCode.trim() && row.itemName.trim() && Number(row.quantity) > 0)
    : canSaveFilledRows);

  const locationItems = useMemo(() => {
    if (!selectedLocationId) return [];
    return itemCatalog.filter((item) => item.companyLocationId === selectedLocationId);
  }, [itemCatalog, selectedLocationId]);

  const allCodeOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of itemCatalog) {
      if (item.sku) set.add(item.sku);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [itemCatalog]);
  const filteredBatches = useMemo(() => batches, [batches]);

  const activeRow = useMemo(
    () => rows.find((row) => row.id === activeRowId) ?? null,
    [rows, activeRowId]
  );

  const locationById = useMemo(
    () => new Map(locations.map((location) => [location.id, location])),
    [locations]
  );

  const selectedLocation = useMemo(
    () => locationById.get(selectedLocationId) ?? null,
    [locationById, selectedLocationId]
  );
  const activeRowLocation = useMemo(() => {
    if (!activeRow?.locationId) return null;
    return locationById.get(activeRow.locationId) ?? null;
  }, [locationById, activeRow]);

  const lwkLocationIds = useMemo(
    () =>
      new Set(
        locations
          .filter((location) =>
            isLwkLocation(location.locationReference, location.name)
          )
          .map((location) => location.id)
      ),
    [locations]
  );
  const chamiLocationIds = useMemo(
    () =>
      new Set(
        locations
          .filter((location) =>
            isChamiLocation(location.locationReference, location.name)
          )
          .map((location) => location.id)
      ),
    [locations]
  );
  const chamiPriceActive =
    isChamiLocation(selectedLocation?.locationReference, selectedLocation?.name) ||
    rows.some((row) => chamiLocationIds.has(row.locationId));
  const lwkPriceFetchAttemptedRef = useRef(new Set<string>());
  const standardSellingFetchAttemptedRef = useRef(new Set<string>());
  const gccPriceFetchAttemptedRef = useRef(new Set<string>());

  useEffect(() => {
    setLwkPriceBySku(initialLwkPriceBySku);
    setStandardSellingBySku(initialStandardSellingBySku);
    setGccPriceBySku(initialGccPriceBySku);
    lwkPriceFetchAttemptedRef.current = new Set();
    standardSellingFetchAttemptedRef.current = new Set();
    gccPriceFetchAttemptedRef.current = new Set();
  }, [initialLwkPriceBySku, initialStandardSellingBySku, initialGccPriceBySku]);

  // On open / after ERP maps refresh: fill blank or zero unit prices from latest sources.
  useEffect(() => {
    if (autoPricesDisabled || batchEditsBlockedRef.current) return;
    setRows((prev) => {
      if (batchEditsBlockedRef.current) return prev;
      let changed = false;
      const next = prev.map((row) => {
        const sku = row.itemCode.trim();
        if (!sku) return row;
        const current = Number(row.unitPrice);
        if (Number.isFinite(current) && current > 0) return row;
        const locationId = row.locationId.trim() || selectedLocationId;
        const item = matchItem(sku, locationId || undefined);
        if (!item) return row;
        const nextPrice = resolveUnitPriceForItem(item, locationId);
        if (!nextPrice || nextPrice === row.unitPrice) return row;
        changed = true;
        return { ...row, unitPrice: nextPrice };
      });
      return changed ? next : prev;
    });
    // matchItem / resolveUnitPriceForItem close over latest maps + catalog
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh when price sources change
  }, [
    autoPricesDisabled,
    lwkPriceBySku,
    standardSellingBySku,
    gccPriceBySku,
    chamiChannel,
    itemCatalog,
    selectedLocationId,
    locations,
  ]);

  useEffect(() => {
    if (autoPricesDisabled || batchEditsBlockedRef.current) return;
    const usingLwk =
      isLwkLocation(
        selectedLocation?.locationReference,
        selectedLocation?.name
      ) || rows.some((row) => lwkLocationIds.has(row.locationId));
    if (!usingLwk) return;

    const missingSkus = [
      ...new Set(
        rows
          .map((row) => row.itemCode.trim())
          .filter(
            (sku) =>
              Boolean(sku) &&
              !lookupErpPriceBySku(lwkPriceBySku, sku) &&
              !lwkPriceFetchAttemptedRef.current.has(sku)
          )
      ),
    ].slice(0, 50);
    if (missingSkus.length === 0) return;

    for (const sku of missingSkus) {
      lwkPriceFetchAttemptedRef.current.add(sku);
    }

    const params = new URLSearchParams();
    for (const sku of missingSkus) params.append("sku", sku);
    let cancelled = false;

    fetch(`/api/admin/stickers/lwk-prices?${params.toString()}`)
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { prices?: Record<string, string> };
      })
      .then((data) => {
        if (cancelled || batchEditsBlockedRef.current || !data?.prices) return;
        const prices = data.prices;
        if (Object.keys(prices).length === 0) return;
        setLwkPriceBySku((prev) => ({ ...prev, ...prices }));
        setRows((prev) =>
          batchEditsBlockedRef.current ? prev : prev.map((row) => {
            const locationId = row.locationId.trim() || selectedLocationId;
            if (!lwkLocationIds.has(locationId)) return row;
            const sku = row.itemCode.trim();
            const nextPrice = lookupErpPriceBySku(prices, sku);
            if (!nextPrice) return row;
            return { ...row, unitPrice: nextPrice };
          })
        );
      })
      .catch(() => {
        /* leave prices empty — never invent */
      });

    return () => {
      cancelled = true;
    };
  }, [
    autoPricesDisabled,
    selectedBatchId,
    rows,
    lwkLocationIds,
    lwkPriceBySku,
    selectedLocation,
    selectedLocationId,
  ]);

  useEffect(() => {
    if (autoPricesDisabled || batchEditsBlockedRef.current) return;
    const usingNonLwk = rows.some((row) => {
      const locationId = row.locationId.trim() || selectedLocationId;
      return !locationId || !lwkLocationIds.has(locationId);
    });
    if (!usingNonLwk) return;

    const missingSkus = [
      ...new Set(
        rows
          .filter((row) => {
            const locationId = row.locationId.trim() || selectedLocationId;
            return (
              !locationId ||
              (!lwkLocationIds.has(locationId) &&
                !(chamiChannel === "shop" && chamiLocationIds.has(locationId)))
            );
          })
          .map((row) => row.itemCode.trim())
          .filter(
            (sku) =>
              Boolean(sku) &&
              !lookupErpPriceBySku(standardSellingBySku, sku) &&
              !standardSellingFetchAttemptedRef.current.has(sku)
          )
      ),
    ].slice(0, 50);
    if (missingSkus.length === 0) return;

    for (const sku of missingSkus) {
      standardSellingFetchAttemptedRef.current.add(sku);
    }

    const params = new URLSearchParams();
    for (const sku of missingSkus) params.append("sku", sku);
    let cancelled = false;

    fetch(`/api/admin/stickers/standard-selling-prices?${params.toString()}`)
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { prices?: Record<string, string> };
      })
      .then((data) => {
        if (cancelled || batchEditsBlockedRef.current || !data?.prices) return;
        const prices = data.prices;
        if (Object.keys(prices).length === 0) return;
        setStandardSellingBySku((prev) => ({ ...prev, ...prices }));
        setRows((prev) =>
          batchEditsBlockedRef.current ? prev : prev.map((row) => {
            const locationId = row.locationId.trim() || selectedLocationId;
            if (locationId && lwkLocationIds.has(locationId)) return row;
            if (
              chamiChannel === "shop" &&
              locationId &&
              chamiLocationIds.has(locationId)
            ) {
              return row;
            }
            const sku = row.itemCode.trim();
            const nextPrice = lookupErpPriceBySku(prices, sku);
            if (!nextPrice) return row;
            return { ...row, unitPrice: nextPrice };
          })
        );
      })
      .catch(() => {
        /* leave prices empty — never invent */
      });

    return () => {
      cancelled = true;
    };
  }, [autoPricesDisabled, selectedBatchId, rows, lwkLocationIds, chamiLocationIds, chamiChannel, standardSellingBySku, selectedLocationId]);

  useEffect(() => {
    if (autoPricesDisabled || batchEditsBlockedRef.current) return;
    if (chamiChannel !== "shop") return;
    const usingChami =
      isChamiLocation(selectedLocation?.locationReference, selectedLocation?.name) ||
      rows.some((row) => chamiLocationIds.has(row.locationId));
    if (!usingChami) return;

    const missingSkus = [
      ...new Set(
        rows
          .map((row) => row.itemCode.trim())
          .filter(
            (sku) =>
              Boolean(sku) &&
              !lookupErpPriceBySku(gccPriceBySku, sku) &&
              !gccPriceFetchAttemptedRef.current.has(sku)
          )
      ),
    ].slice(0, 50);
    if (missingSkus.length === 0) return;

    for (const sku of missingSkus) {
      gccPriceFetchAttemptedRef.current.add(sku);
    }

    const params = new URLSearchParams();
    for (const sku of missingSkus) params.append("sku", sku);
    let cancelled = false;

    fetch(`/api/admin/stickers/gcc-prices?${params.toString()}`)
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { prices?: Record<string, string> };
      })
      .then((data) => {
        if (cancelled || batchEditsBlockedRef.current || !data?.prices) return;
        const prices = data.prices;
        if (Object.keys(prices).length === 0) return;
        setGccPriceBySku((prev) => ({ ...prev, ...prices }));
        if (!chamiChannelTouchedRef.current) return;
        setRows((prev) =>
          batchEditsBlockedRef.current ? prev : prev.map((row) => {
            const locationId = row.locationId.trim() || selectedLocationId;
            if (!chamiLocationIds.has(locationId)) return row;
            const sku = row.itemCode.trim();
            const nextPrice = lookupErpPriceBySku(prices, sku);
            if (!nextPrice) return row;
            return { ...row, unitPrice: nextPrice };
          })
        );
      })
      .catch(() => {
        /* leave prices empty — never invent */
      });

    return () => {
      cancelled = true;
    };
  }, [
    autoPricesDisabled,
    selectedBatchId,
    rows,
    chamiLocationIds,
    chamiChannel,
    gccPriceBySku,
    selectedLocation,
    selectedLocationId,
  ]);

  useEffect(() => {
    if (autoPricesDisabled || batchEditsBlockedRef.current) return;
    if (!chamiChannelTouchedRef.current) return;
    setRows((prev) => {
      if (batchEditsBlockedRef.current) return prev;
      let changed = false;
      const next = prev.map((row) => {
        const locationId = row.locationId.trim() || selectedLocationId;
        if (!chamiLocationIds.has(locationId)) return row;
        const item = matchItem(row.itemCode, locationId || undefined);
        if (!item) return row;
        const nextPrice = resolveUnitPriceForItem(item, locationId);
        if (nextPrice === row.unitPrice) return row;
        changed = true;
        return { ...row, unitPrice: nextPrice };
      });
      return changed ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reprice Chami rows when shop/online changes
  }, [autoPricesDisabled, chamiChannel, gccPriceBySku, standardSellingBySku, chamiLocationIds, selectedLocationId]);

  function resolveLocationPhone(locationId?: string | null): string {
    const fromRow = locationId
      ? locations.find((location) => location.id === locationId)?.invoicePhone?.trim()
      : "";
    if (fromRow) return fromRow;
    const fromSelected = selectedLocation?.invoicePhone?.trim();
    if (fromSelected) return fromSelected;
    return previewMeta.locationPhone.trim();
  }

  const normalizedRowsForCompare = useMemo(
    () =>
      rows.map((row) => ({
        locationId: row.locationId.trim(),
        itemCode: row.itemCode.trim(),
        itemName: row.itemName.trim(),
        unitPrice: row.unitPrice.trim(),
        quantity: row.quantity.trim(),
        manufactureDate: row.manufactureDate.trim(),
        expireDate: row.expireDate.trim(),
      })),
    [rows]
  );

  const loadedDataUnchanged = useMemo(() => {
    if (!loadedSnapshot) return false;
    if (selectedBatchId !== loadedSnapshot.batchId) return false;
    if ((selectedLocationId || "") !== (loadedSnapshot.locationId || "")) return false;
    const currentFilled = normalizedRowsForCompare.filter(
      (row) => !isBlankStickerBatchRow(row)
    );
    if (currentFilled.length !== loadedSnapshot.rows.length) return false;

    for (let i = 0; i < currentFilled.length; i += 1) {
      const current = currentFilled[i];
      const original = loadedSnapshot.rows[i];
      if (
        current.locationId !== original.locationId ||
        current.itemCode !== original.itemCode ||
        current.itemName !== original.itemName ||
        current.unitPrice !== original.unitPrice ||
        current.quantity !== original.quantity ||
        current.manufactureDate !== original.manufactureDate ||
        current.expireDate !== original.expireDate
      ) {
        return false;
      }
    }
    return true;
  }, [loadedSnapshot, normalizedRowsForCompare, selectedBatchId, selectedLocationId]);

  function getValidRowsForSave() {
    return rows.filter(isCompleteStickerBatchRow);
  }

  function persistItemsDraft(batchId: string, currentRows: ItemRow[]) {
    if (priceUpdateDraft || batchItemsReadOnly || batchEditsBlockedRef.current || typeof window === "undefined") return;
    const id = batchId.trim();
    if (!id) return;
    try {
      window.localStorage.setItem(
        ITEMS_DRAFT_STORAGE_KEY,
        JSON.stringify({
          savedDateKey: getColomboDateKey(),
          selectedBatchId: id,
          selectedLocationId,
          rowsToAdd,
          rows: currentRows,
          nextRowId: nextRowIdRef.current,
        })
      );
    } catch {
      // Ignore storage failures.
    }
  }

  function resetStickerItemWorkspace() {
    batchEditsBlockedRef.current = true;
    setLoadedBatchAccess(null);
    restoreDraftBatchIdRef.current = null;
    skipNextDraftPersistRef.current = true;
    nextRowIdRef.current = 1;
    setLoadedSnapshot(null);
    setRows([]);
    setActiveRowId(null);
    setIsPreviewLifted(false);
    setSelectedLocationId("");
    setPreviewMeta({
      supplierName: "",
      supplierCode: "",
      companyName,
      companyAddress,
      locationReference: "",
      locationAddress: "",
      locationPhone: "",
    });
  }

  function handleSelectBatch(nextId: string) {
    if (priceUpdateDraft || checkingPrint) return;
    const id = nextId.trim();
    if (!id) return;
    if (reloadWorkspaceOnChange && id !== selectedBatchId) {
      window.location.assign(`/dashboard/sticker-batch?batchId=${encodeURIComponent(id)}`);
      return;
    }
    if (id === selectedBatchId) {
      batchEditsBlockedRef.current = true;
      setLoadedBatchAccess(null);
      restoreDraftBatchIdRef.current = null;
      setBatchLoadNonce((n) => n + 1);
      return;
    }
    persistItemsDraft(selectedBatchId, rows);
    resetStickerItemWorkspace();
    setSelectedBatchId(id);
  }

  async function handlePrintCosmeticsLogoChange(checked: boolean) {
    if (priceUpdateDraft) {
      if (!saving) setPrintCosmeticsLogo(checked);
      return;
    }
    if (batchItemsReadOnly || batchEditsBlockedRef.current) return;
    setPrintCosmeticsLogo(checked);
    if (!selectedBatchId.trim()) return;
    try {
      const res = await fetch(`/api/admin/sticker-batches/${selectedBatchId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ printCosmeticsLogo: checked }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        notify.error(data.error ?? "Failed to update cosmetics logo setting");
        setPrintCosmeticsLogo(!checked);
      }
    } catch {
      notify.error("Failed to update cosmetics logo setting");
      setPrintCosmeticsLogo(!checked);
    }
  }

  async function handlePrintSignatureMarkChange(checked: boolean) {
    if (priceUpdateDraft) {
      if (!saving) setPrintSignatureMark(checked);
      return;
    }
    if (batchItemsReadOnly || batchEditsBlockedRef.current) return;
    setPrintSignatureMark(checked);
    if (!selectedBatchId.trim()) return;
    try {
      const res = await fetch(`/api/admin/sticker-batches/${selectedBatchId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ printSignatureMark: checked }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        notify.error(data.error ?? "Failed to update signature mark setting");
        setPrintSignatureMark(!checked);
      }
    } catch {
      notify.error("Failed to update signature mark setting");
      setPrintSignatureMark(!checked);
    }
  }

  async function handleCreatePriceUpdateBatch() {
    if (!priceUpdateDraft || priceUpdateSavePendingRef.current) return;
    const trimmedName = batchName.trim();
    if (!suppliers.some((supplier) => supplier.id === supplierId)) {
      notify.error("Select a supplier");
      return;
    }
    if (!trimmedName) {
      notify.error("Batch name is required");
      return;
    }
    if (!parseDDMMYYYY(batchDate)) {
      notify.error("Enter a valid batch date");
      return;
    }
    if (rows.some((row) => !isManufactureDateAllowed(row.manufactureDate))) {
      notify.error(MANUFACTURE_DATE_TOO_OLD_MESSAGE);
      return;
    }
    const validRows = getValidRowsForSave();
    const hasDateOnlyRow = rows.some((row) => isBlankStickerBatchRow(row) &&
      (row.manufactureDate.trim() || row.expireDate.trim()));
    if (!stickerBatchRowsAllowSave(rows) || validRows.length === 0 || hasDateOnlyRow) {
      notify.error("Complete every used row, including location, SKU, item name, price, quantity, and valid dates. Empty rows are skipped.");
      return;
    }
    if (validRows.some((row) => !/^\d+(\.\d{1,2})?$/.test(row.unitPrice.trim()) ||
      !Number.isFinite(Number(row.unitPrice)) || !/^\d+$/.test(row.quantity.trim()) ||
      !Number.isSafeInteger(Number(row.quantity)) || Number(row.quantity) <= 0 || Number(row.quantity) > 100000)) {
      notify.error("Use valid prices with at most two decimals and whole quantities from 1 to 100000.");
      return;
    }
    if (validRows.some((row) => row.locationId !== priceUpdateDraft.companyLocationId)) {
      notify.error("Every row must use the source task location.");
      return;
    }
    const sourceRows = validRows.filter((row) => row.locationId === priceUpdateDraft.companyLocationId &&
      row.itemCode.trim().toUpperCase() === priceUpdateDraft.sku.trim().toUpperCase());
    if (sourceRows.length === 0 || sourceRows.some((row) => Number(row.unitPrice) !== priceUpdateDraft.unitPrice)) {
      notify.error(`Keep at least one ${priceUpdateDraft.sku} row at ${priceUpdateDraft.locationName}. All matching rows must use the approved price ${priceUpdateDraft.unitPrice.toFixed(2)}.`);
      return;
    }
    if (priceUpdateLinkedQuantity > priceUpdateDraft.quantity) {
      notify.error(`Matching rows cannot exceed the ${priceUpdateDraft.quantity} stickers remaining for this price update.`);
      return;
    }
    const items = validRows.map((row) => ({
      locationId: row.locationId.trim(),
      itemCode: row.itemCode.trim(),
      itemName: row.itemName.trim(),
      unitPrice: row.unitPrice.trim(),
      quantity: Number(row.quantity),
      manufactureDate: row.manufactureDate.trim(),
      expireDate: row.expireDate.trim(),
    }));
    let created = false;
    priceUpdateSavePendingRef.current = true;
    batchEditsBlockedRef.current = true;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/purchasing/price-updates/${priceUpdateDraft.requestId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "batch",
          taskId: priceUpdateDraft.taskId,
          batchName: trimmedName,
          supplierId,
          batchDate: batchDate.trim(),
          items,
          remark,
          printCosmeticsLogo,
          printSignatureMark,
          quantity: priceUpdateDraft.quantity,
          allocatedQuantity: priceUpdateDraft.allocatedQuantity,
          note: "",
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        batchId?: string;
        batchName?: string;
        createdAt?: string;
        remark?: string | null;
      };
      if (!res.ok || data.ok === false || !data.batchId || !data.batchName) {
        notify.error(data.error ?? "Failed to create the price-update sticker batch");
        return;
      }
      const createdId = data.batchId;
      const createdName = data.batchName;
      created = true;
      const mode: BatchOption["mode"] = new Set(items.map((item) => item.locationId)).size > 1 ? "multiple" : "single";
      setBatches((prev) => [
        { id: createdId, batchName: createdName, mode },
        ...prev.filter((batch) => batch.id !== createdId),
      ]);
      setHistoryRows((prev) => [{
        id: createdId,
        batchName: createdName,
        remark: data.remark ?? (remark.trim() || null),
        createdAt: data.createdAt ?? new Date().toISOString(),
        supplierName: suppliers.find((supplier) => supplier.id === supplierId)?.name ?? "",
        itemCount: validRows.length,
      }, ...prev.filter((batch) => batch.id !== createdId)]);
      resetStickerItemWorkspace();
      setPriceUpdateDraft(null);
      setSelectedBatchId(createdId);
      setSupplierId("");
      setBatchName("");
      setRemark("");
      window.history.replaceState(
        window.history.state,
        "",
        `/dashboard/sticker-batch?batchId=${encodeURIComponent(createdId)}`,
      );
      notify.success("Price-update sticker batch saved.");
    } catch {
      notify.error("Failed to create the price-update sticker batch");
    } finally {
      if (!created) batchEditsBlockedRef.current = false;
      priceUpdateSavePendingRef.current = false;
      setSaving(false);
    }
  }

  async function handleCreateBatch() {
    if (priceUpdateDraft) {
      await handleCreatePriceUpdateBatch();
      return;
    }
    if (batchItemsReadOnly || batchEditsBlockedRef.current) return;
    const trimmed = batchName.trim();
    if (!supplierId) {
      notify.error("Supplier is required");
      return;
    }
    if (!trimmed) {
      notify.error("Batch name is required");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        supplierId,
        batchName: trimmed,
        batchDate,
        remark,
        printCosmeticsLogo,
        printSignatureMark,
        items: [],
      };

      const res = await fetch("/api/admin/sticker-batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        error?: string;
        id?: string;
        batchName?: string;
        createdAt?: string;
        remark?: string | null;
      };
      if (!res.ok) {
        notify.error(data.error ?? "Failed to save sticker batch");
        return;
      }

      const createdId = data.id;
      const createdBatchName = data.batchName;
      if (typeof createdId === "string" && typeof createdBatchName === "string") {
        setBatches((prev) =>
          prev.some((b) => b.id === createdId)
            ? prev
            : [{ id: createdId, batchName: createdBatchName, mode: "unassigned" }, ...prev]
        );
        setHistoryRows((prev) =>
          prev.some((row) => row.id === createdId)
            ? prev
            : [
                {
                  id: createdId,
                  batchName: createdBatchName,
                  remark: data.remark ?? (remark.trim() || null),
                  createdAt: data.createdAt ?? new Date().toISOString(),
                  supplierName:
                    suppliers.find((supplier) => supplier.id === supplierId)?.name ?? "",
                  itemCount: 0,
                },
                ...prev,
              ]
        );
        handleSelectBatch(createdId);
      }
      setSupplierId("");
      setBatchName("");
      setBatchDate(today);
      setRemark("");
      notify.success("Sticker batch saved.");
    } catch {
      notify.error("Failed to save sticker batch");
    } finally {
      setSaving(false);
    }
  }

  async function saveBatchItems(options?: {
    silentSuccess?: boolean;
  }): Promise<{ ok: boolean; count: number }> {
    if (batchItemsReadOnly || batchEditsBlockedRef.current) return { ok: false, count: 0 };
    if (!selectedBatchId) {
      notify.error("Select batch name");
      return { ok: false, count: 0 };
    }
    if (rows.some((row) => !isManufactureDateAllowed(row.manufactureDate))) {
      notify.error(MANUFACTURE_DATE_TOO_OLD_MESSAGE);
      return { ok: false, count: 0 };
    }
    const validRows = getValidRowsForSave();
    if (validRows.length === 0) {
      notify.error("Add at least one complete item row");
      return { ok: false, count: 0 };
    }

    const hasLocationGap = validRows.some((row) => !row.locationId.trim());
    if (hasLocationGap) {
      notify.error("Select location for each item row");
      return { ok: false, count: 0 };
    }

    setSavingItems(true);
    try {
      const payload = {
        mode: "multiple" as const,
        items: validRows.map((row) => ({
          locationId: row.locationId.trim(),
          itemCode: row.itemCode.trim(),
          itemName: row.itemName.trim(),
          unitPrice: row.unitPrice.trim(),
          quantity: Number.parseInt(row.quantity, 10) || 0,
          manufactureDate: row.manufactureDate.trim(),
          expireDate: row.expireDate.trim(),
        })),
      };
      const res = await fetch(`/api/admin/sticker-batches/${selectedBatchId}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string; count?: number };
      if (!res.ok) {
        notify.error(data.error ?? "Failed to save sticker batch items");
        return { ok: false, count: 0 };
      }
      const savedLocationIds = new Set(
        validRows.map((row) => row.locationId.trim())
      );
      const updatedMode: BatchOption["mode"] =
        savedLocationIds.size > 1 ? "multiple" : "single";
      setBatches((prev) =>
        prev.map((batch) =>
          batch.id === selectedBatchId ? { ...batch, mode: updatedMode } : batch
        )
      );
      setHistoryRows((prev) =>
        prev.map((row) =>
          row.id === selectedBatchId ? { ...row, itemCount: validRows.length } : row
        )
      );
      setLoadedSnapshot({
        batchId: selectedBatchId,
        locationId: selectedLocationId,
        mode: "multiple",
        rows: validRows.map((row) => ({
          locationId: row.locationId.trim(),
          itemCode: row.itemCode.trim(),
          itemName: row.itemName.trim(),
          unitPrice: row.unitPrice.trim(),
          quantity: row.quantity.trim(),
          manufactureDate: row.manufactureDate.trim(),
          expireDate: row.expireDate.trim(),
        })),
      });
      if (!options?.silentSuccess) {
        notify.success(`Saved ${validRows.length} sticker batch items.`);
      }
      // Clear same-day browser draft so the next visit loads from server history.
      if (typeof window !== "undefined") {
        skipNextDraftPersistRef.current = true;
        window.localStorage.removeItem(ITEMS_DRAFT_STORAGE_KEY);
      }
      return { ok: true, count: validRows.length };
    } catch {
      notify.error("Failed to save sticker batch items");
      return { ok: false, count: 0 };
    } finally {
      setSavingItems(false);
    }
  }

  async function handleSaveBatchItems() {
    if (priceUpdateDraft) {
      await handleCreatePriceUpdateBatch();
      return;
    }
    await saveBatchItems();
  }

  function getRowsToAddCount() {
    const parsed = Number.parseInt(rowsToAdd, 10);
    if (!Number.isFinite(parsed)) return 1;
    return Math.max(1, Math.min(100, parsed));
  }

  function handleAddRows() {
    if (!canAddRows || batchEditsBlockedRef.current) return;
    const count = getRowsToAddCount();
    const start = nextRowIdRef.current;
    const newRows = Array.from({ length: count }, (_, index) => ({
      ...createEmptyRow(String(start + index)),
      locationId: priceUpdateDraft?.companyLocationId ?? selectedLocationId,
    }));
    nextRowIdRef.current = start + count;
    setRows((prev) => [...prev, ...newRows]);
  }

  async function handleRemoveAllRows() {
    if (batchItemsReadOnly || batchEditsBlockedRef.current) return;
    const confirmed = await confirm({
      title: "Remove all rows?",
      description: "This will clear all sticker batch item rows currently in the table.",
      confirmLabel: "Remove All",
      variant: "destructive",
    });
    if (!confirmed || batchEditsBlockedRef.current) return;
    nextRowIdRef.current = 1;
    setRows([]);
    setActiveRowId(null);
    setIsPreviewLifted(false);
  }

  function clearLoadedBatchItems() {
    if (priceUpdateDraft || checkingPrint) return;
    if (reloadWorkspaceOnChange) {
      window.location.assign("/dashboard/sticker-batch");
      return;
    }
    resetStickerItemWorkspace();
    setSelectedBatchId("");
    setRowsToAdd("");
    setItemsResetKey((prev) => prev + 1);
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(ITEMS_DRAFT_STORAGE_KEY);
    }
  }

  async function handleRemoveRow(rowId: string) {
    if (batchItemsReadOnly || batchEditsBlockedRef.current) return;
    const confirmed = await confirm({
      title: "Remove row?",
      description: "This sticker batch row will be removed.",
      confirmLabel: "Remove",
      variant: "destructive",
    });
    if (!confirmed || batchEditsBlockedRef.current) return;
    setRows((prev) => {
      const removedIndex = prev.findIndex((row) => row.id === rowId);
      const nextRows = prev.filter((row) => row.id !== rowId);
      if (activeRowId === rowId) {
        const fallback =
          nextRows[removedIndex] ?? nextRows[Math.max(removedIndex - 1, 0)] ?? null;
        setActiveRowId(fallback?.id ?? null);
      }
      return nextRows;
    });
  }

  function handleRowFocus(rowId: string) {
    setActiveRowId(rowId);
  }

  function matchItem(itemCode: string, locationId?: string) {
    const normalized = itemCode.trim().toLowerCase();
    if (!normalized) return null;
    const scopedItems = locationId
      ? itemCatalog.filter((item) => item.companyLocationId === locationId)
      : locationItems;
    const exactLocation = scopedItems.find(
      (item) => item.sku?.trim().toLowerCase() === normalized
    );
    if (exactLocation) return exactLocation;

    const startsWithLocation = scopedItems.filter((item) =>
      item.sku?.trim().toLowerCase().startsWith(normalized)
    );
    if (startsWithLocation.length === 1) return startsWithLocation[0];

    const exactGlobal = itemCatalog.find(
      (item) => item.sku?.trim().toLowerCase() === normalized
    );
    if (exactGlobal) return exactGlobal;

    const startsWithGlobal = itemCatalog.filter((item) =>
      item.sku?.trim().toLowerCase().startsWith(normalized)
    );
    if (startsWithGlobal.length === 1) return startsWithGlobal[0];

    return null;
  }

  function resolveUnitPriceForItem(
    item: ItemCatalogRow | null | undefined,
    locationId: string
  ): string {
    if (!item) return "";
    if (priceUpdateDraft) {
      const source = locationId === priceUpdateDraft.companyLocationId &&
        item.sku?.trim().toUpperCase() === priceUpdateDraft.sku.trim().toUpperCase();
      return source ? String(priceUpdateDraft.unitPrice) : item.price;
    }
    const location = locations.find((entry) => entry.id === locationId);
    const isLwk = isLwkLocation(
      location?.locationReference,
      location?.name
    );
    const isChami = isChamiLocation(
      location?.locationReference,
      location?.name
    );
    const sku = item.sku?.trim() ?? "";

    return resolveStickerUnitPrice({
      lwkErpPrice: lookupErpPriceBySku(lwkPriceBySku, sku),
      standardSellingErpPrice: lookupErpPriceBySku(standardSellingBySku, sku),
      gccErpPrice: lookupErpPriceBySku(gccPriceBySku, sku),
      catalogPrice: item.price,
      isLwk,
      isChami,
      channel: chamiChannel,
    });
  }

  function selectChamiChannel(channel: StickerPriceChannel) {
    if (batchItemsReadOnly || batchEditsBlockedRef.current) return;
    if (channel === chamiChannel) return;
    chamiChannelTouchedRef.current = true;
    setChamiChannel(channel);
  }

  function setRow(rowId: string, patch: Partial<ItemRow>) {
    if (batchItemsReadOnly || batchEditsBlockedRef.current) return;
    setRows((prev) =>
      prev.map((row) => (row.id === rowId ? { ...row, ...patch } : row)),
    );
  }

  function handleItemCodeChange(rowId: string, itemCode: string) {
    const row = rows.find((entry) => entry.id === rowId);
    const rowLocationId = row?.locationId?.trim() || selectedLocationId;
    const item = matchItem(itemCode, rowLocationId || undefined);
    if (!item) {
      setRow(rowId, { itemCode, itemName: "", unitPrice: "" });
      return;
    }
    const rawName = item.variantTitle
      ? `${item.productTitle} (${item.variantTitle})`
      : item.productTitle;
    setRow(rowId, {
      itemCode,
      itemName: cleanStickerItemName(rawName),
      unitPrice: resolveUnitPriceForItem(item, rowLocationId),
    });
  }

  function handleDateChange(
    rowId: string,
    field: "manufactureDate" | "expireDate",
    value: string,
  ) {
    const row = rows.find((r) => r.id === rowId);
    if (!row) return;
    if (field === "manufactureDate") {
      const normalizedMfg = formatDateTyping(value);
      if (!isManufactureDateAllowed(normalizedMfg)) {
        notify.error(MANUFACTURE_DATE_TOO_OLD_MESSAGE);
        return;
      }
      const autoExp = expireFromManufacture(normalizedMfg);
      const nextExp = autoExp ?? row.expireDate;
      setRow(rowId, {
        manufactureDate: normalizedMfg,
        expireDate: nextExp,
        age: computeAge(normalizedMfg, nextExp),
      });
      return;
    }
    const nextExp = formatDateTyping(value);
    setRow(rowId, {
      expireDate: nextExp,
      age: computeAge(row.manufactureDate, nextExp),
    });
  }

  function handleRowLocationChange(rowId: string, locationId: string) {
    if (priceUpdateDraft && locationId !== priceUpdateDraft.companyLocationId) return;
    const row = rows.find((entry) => entry.id === rowId);
    if (!row) return;
    const item = matchItem(row.itemCode, locationId || undefined);
    setRow(rowId, {
      locationId,
      unitPrice: item
        ? resolveUnitPriceForItem(item, locationId)
        : row.unitPrice,
    });
  }

  function handleLocationChange(locationId: string) {
    if (priceUpdateDraft && locationId !== priceUpdateDraft.companyLocationId) return;
    if (batchItemsReadOnly || batchEditsBlockedRef.current) return;
    setSelectedLocationId(locationId);
    const phone =
      locations.find((location) => location.id === locationId)?.invoicePhone?.trim() ??
      "";
    if (phone) {
      setPreviewMeta((prev) => ({ ...prev, locationPhone: phone }));
    }
  }

  function applySelectedLocationToAllRows() {
    if (batchItemsReadOnly || batchEditsBlockedRef.current) return;
    if (!selectedLocationId) {
      notify.error("Select location first");
      return;
    }
    if (rows.length === 0) {
      notify.error("Add rows first");
      return;
    }
    setRows((prev) =>
      prev.map((row) => {
        const item = matchItem(row.itemCode, selectedLocationId);
        return {
          ...row,
          locationId: selectedLocationId,
          unitPrice: item
            ? resolveUnitPriceForItem(item, selectedLocationId)
            : row.unitPrice,
        };
      })
    );
  }

  function readDraftRowsForBatch(batchId: string): ItemRow[] | null {
    if (typeof window === "undefined") return null;
    try {
      const raw = window.localStorage.getItem(ITEMS_DRAFT_STORAGE_KEY);
      if (!raw) return null;
      const draft = JSON.parse(raw) as {
        savedDateKey?: string;
        selectedBatchId?: string;
        rows?: ItemRow[];
        nextRowId?: number;
      };
      if (draft.savedDateKey !== getColomboDateKey()) return null;
      if ((draft.selectedBatchId ?? "").trim() !== batchId) return null;
      const restoredRows = Array.isArray(draft.rows)
        ? draft.rows
            .map((row, index) => {
              const manufactureDate = (row.manufactureDate ?? "").trim();
              const expireDate = (row.expireDate ?? "").trim();
              return {
                ...createEmptyRow(String(index + 1)),
                ...row,
                id: row.id ? String(row.id) : String(index + 1),
                locationId: row.locationId ?? "",
                manufactureDate,
                expireDate,
                age: computeAge(manufactureDate, expireDate),
              };
            })
            .filter(
              (row) =>
                row.itemCode.trim() ||
                row.itemName.trim() ||
                row.quantity.trim() ||
                row.unitPrice.trim()
            )
        : [];
      return restoredRows.length > 0 ? restoredRows : null;
    } catch {
      return null;
    }
  }

  function handleLoadBatchFromHistory(batchId: string) {
    const id = batchId.trim();
    if (!id) return;
    setActiveTab("batch");
    handleSelectBatch(id);
    if (typeof window !== "undefined") {
      window.setTimeout(() => {
        const target = document.getElementById("sticker-batch-items-section");
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 50);
    }
  }

  async function handlePrintStickers() {
    if (!showPrintControls || priceUpdateDraft || isBatchLoading || checkingPrint) return;
    if (!selectedBatchId.trim()) {
      notify.error(
        "Select or create a sticker batch before printing so items are saved to history"
      );
      return;
    }

    if (priceUpdateManaged) {
      setCheckingPrint(true);
      try {
        const res = await fetch(`/api/admin/sticker-batches/${selectedBatchId}?forPrint=1`, { cache: "no-store" });
        const data = (await res.json()) as BatchDetailsResponse;
        if (!res.ok || data.priceUpdateManaged !== true || data.priceUpdateCanPrint !== true) {
          batchEditsBlockedRef.current = true;
          setLoadedBatchAccess(null);
          setRows([]);
          setActiveRowId(null);
          notify.error(data.error ?? "This price-update batch is no longer available for printing");
          return;
        }
      } catch {
        notify.error("Could not verify this price-update batch. Retry before printing.");
        return;
      } finally {
        setCheckingPrint(false);
      }
    }

    const printableRows = rows.filter((row) =>
      Boolean(
        row.itemCode.trim() &&
          row.itemName.trim() &&
          row.quantity.trim() &&
          Number.parseInt(row.quantity, 10) > 0
      )
    );
    if (printableRows.length === 0) {
      notify.error("Add complete sticker rows before printing");
      return;
    }
    if (!priceUpdateManaged) {
      if (rows.some((row) => !isManufactureDateAllowed(row.manufactureDate))) {
        notify.error(MANUFACTURE_DATE_TOO_OLD_MESSAGE);
        return;
      }

      const validForSave = getValidRowsForSave();
      if (!stickerBatchRowsAllowSave(rows) || validForSave.length === 0) {
        notify.error(
          "Fill location, price, and quantity on used rows — empty leftover rows are skipped. Items auto-save to history on print."
        );
        return;
      }

      // Persist before print so history has what was printed even if user forgot Save.
      const saved = await saveBatchItems({ silentSuccess: true });
      if (!saved.ok) return;
      notify.success(
        `Saved ${saved.count} item(s) to batch history — opening print…`
      );
    }

    const previewSheetEl = document.querySelector<HTMLElement>(
      ".sticker-preview-sheet"
    );
    if (!previewSheetEl) {
      notify.error("Print preview is not ready");
      return;
    }

    const printItems = printableRows.map((row) => ({
      id: row.id,
      quantity: normalizeQuantity(Number.parseInt(row.quantity, 10) || 1),
    }));

    const printSheet = document.createElement("div");
    printSheet.className = "sticker-sheet flex flex-wrap gap-2";

    const cardByItemId = new Map<string, HTMLElement>();
    previewSheetEl
      .querySelectorAll<HTMLElement>("[data-sticker-item-id]")
      .forEach((host) => {
        const itemId = host.getAttribute("data-sticker-item-id");
        const card = host.querySelector<HTMLElement>(".sticker-card");
        if (itemId && card) cardByItemId.set(itemId, card);
      });

    for (const { item } of expandItemsByQuantity(printItems)) {
      const card = cardByItemId.get(item.id);
      if (!card) continue;
      printSheet.appendChild(card.cloneNode(true));
    }

    if (printSheet.childElementCount === 0) {
      notify.error("No stickers to print");
      return;
    }

    const allCss = Array.from(document.styleSheets)
      .flatMap((sheet) => {
        try {
          return Array.from(sheet.cssRules).map((r) => r.cssText);
        } catch {
          return [];
        }
      })
      .join("\n");

    const printedBatchId = selectedBatchId;
    if (priceUpdateManaged) {
      void (async () => {
        try {
          const response = await fetch(`/api/admin/sticker-batches/${encodeURIComponent(printedBatchId)}/printed`, { method: "POST" });
          if (!response.ok) throw new Error("Could not save printed status");
          notify.success("Linked price-update batch marked as printed");
        } catch {
          notify.error("Could not save printed status. Use Mark printed in Price Updates to retry.");
        }
      })();
    }
    const printWin = window.open("", "_blank", "width=900,height=600");
    if (!printWin) {
      window.print();
      return;
    }

    printWin.document.write(`<!DOCTYPE html><html><head><style>
      ${allCss}
      *{box-sizing:border-box}
      body{margin:0;padding:0;background:white}
      @page{margin:0}
      .sticker-sheet{gap:0!important}
      .sticker-card{
        -webkit-print-color-adjust:exact!important;
        print-color-adjust:exact!important;
        background:#fde047!important;
        break-inside:avoid!important;
        page-break-inside:avoid!important;
      }
      .sticker-card.sticker-signature-mark{
        border:2px solid #000!important;
      }
      .sticker-signature-sku{
        border-bottom:1px dotted #000!important;
        padding-bottom:1px!important;
      }
      .no-print{display:none!important}
    </style></head><body>${printSheet.outerHTML}</body></html>`);
    printWin.document.close();

    setTimeout(() => {
      printWin.focus();
      printWin.print();
      setTimeout(() => printWin.close(), 500);
    }, 300);
  }

  useEffect(() => {
    if (initialBatchAppliedRef.current) return;
    if (initialPriceUpdateDraft) {
      initialBatchAppliedRef.current = true;
      return;
    }
    const targetBatchId = initialSelectedBatchId.trim();
    if (!targetBatchId) {
      initialBatchAppliedRef.current = true;
      return;
    }
    batchEditsBlockedRef.current = true;
    setLoadedBatchAccess(null);
    setSelectedBatchId(targetBatchId);
    initialBatchAppliedRef.current = true;
  }, [initialSelectedBatchId, initialPriceUpdateDraft, batches]);

  useEffect(() => {
    if (priceUpdateDraft) return;
    if (!selectedBatchId) {
      batchEditsBlockedRef.current = false;
      setLoadedBatchAccess(null);
      setRows([]);
      setActiveRowId(null);
      setIsPreviewLifted(false);
      nextRowIdRef.current = 1;
      setLoadedSnapshot(null);
      setPrintCosmeticsLogo(true);
      setPrintSignatureMark(false);
      setPreviewMeta({
        supplierName: "",
        supplierCode: "",
        companyName,
        companyAddress,
        locationReference: "",
        locationAddress: "",
        locationPhone: "",
      });
      return;
    }
    batchEditsBlockedRef.current = true;
    setLoadedBatchAccess(null);

    // Do not persist leftover rows onto the newly selected batch while it loads.
    skipNextDraftPersistRef.current = true;

    let active = true;
    void (async () => {
      try {
        const res = await fetch(`/api/admin/sticker-batches/${selectedBatchId}`);
        const data = (await res.json()) as BatchDetailsResponse;
        if (!res.ok) {
          if (active) {
            setRows([]);
            setActiveRowId(null);
            notify.error(data.error ?? "Failed to load sticker batch items");
          }
          return;
        }

        if (!active) return;
        const managed = data.priceUpdateManaged === true;
        if (managedOnly && !managed) {
          setRows([]);
          setActiveRowId(null);
          notify.error("This workspace is limited to price-update batches");
          return;
        }
        // Resolve access before installing rows; price effects must never see managed rows as editable.
        batchEditsBlockedRef.current = managed;
        setLoadedBatchAccess({ id: selectedBatchId, priceUpdateManaged: managed, priceUpdateCanPrint: data.priceUpdateCanPrint === true });
        setPrintCosmeticsLogo(data.printCosmeticsLogo !== false);
        setPrintSignatureMark(data.printSignatureMark === true);
        const items = Array.isArray(data.items) ? data.items : [];
        const restoreDraft = restoreDraftBatchIdRef.current === selectedBatchId;
        restoreDraftBatchIdRef.current = null;
        if (!managed && restoreDraft && items.length > 0) {
          // Preserve the normal same-day unsaved workspace, after checking server ownership.
          return;
        }
        if (items.length === 0) {
          const draftRows = managed ? null : readDraftRowsForBatch(selectedBatchId);
          if (draftRows && draftRows.length > 0) {
            setRows(draftRows);
            setActiveRowId(null);
            setIsPreviewLifted(false);
            nextRowIdRef.current = draftRows.length + 1;
            setPreviewMeta({
              supplierName: data.supplierName ?? "",
              supplierCode: data.supplierCode ?? "",
              companyName: data.companyName?.trim() || companyName,
              companyAddress: companyAddress || data.companyAddress || "",
              locationReference: "",
              locationAddress: "",
              locationPhone: "",
            });
            const uniqueLocationIds = new Set(
              draftRows.map((row) => row.locationId.trim()).filter(Boolean)
            );
            setSelectedLocationId(
              uniqueLocationIds.size === 1 ? [...uniqueLocationIds][0] : ""
            );
            setLoadedSnapshot({
              batchId: selectedBatchId,
              locationId: uniqueLocationIds.size === 1 ? [...uniqueLocationIds][0] : "",
              mode: "multiple",
              rows: draftRows.map((row) => ({
                locationId: row.locationId.trim(),
                itemCode: row.itemCode.trim(),
                itemName: row.itemName.trim(),
                unitPrice: row.unitPrice.trim(),
                quantity: row.quantity.trim(),
                manufactureDate: row.manufactureDate.trim(),
                expireDate: row.expireDate.trim(),
              })),
            });
            notify.info(
              "This batch has no saved items on the server. Restored unsaved draft rows — click Save Batch Items to keep them."
            );
            return;
          }

          setRows([]);
          setActiveRowId(null);
          setIsPreviewLifted(false);
          nextRowIdRef.current = 1;
          setPreviewMeta({
            supplierName: data.supplierName ?? "",
            supplierCode: data.supplierCode ?? "",
            companyName: data.companyName?.trim() || companyName,
            companyAddress: companyAddress || data.companyAddress || "",
            locationReference: "",
            locationAddress: "",
            locationPhone: "",
          });
          setLoadedSnapshot({
            batchId: selectedBatchId,
            locationId: "",
            mode: "multiple",
            rows: [],
          });
          notify.info(
            managed ? "This price-update batch has no saved items." : "This batch has no saved items. Add rows, then click Save Batch Items."
          );
          return;
        }

        // Server has items — apply them
        notify.success(`Loaded ${items.length} sticker item(s).`);
        const firstItem = items[0];
        const locationId = firstItem?.locationId?.trim() ?? "";
        const locationReference = firstItem?.locationReference?.trim() ?? "";
        const locationName = firstItem?.locationName?.trim() ?? "";
        const locationAddress = firstItem?.locationAddress?.trim() ?? "";
        const locationPhone =
          firstItem?.locationPhone?.trim() ||
          (locationId
            ? locations.find((location) => location.id === locationId)
                ?.invoicePhone?.trim() ?? ""
            : "") ||
          "";

        const matchedLocationById = locationId
          ? locations.find((location) => location.id === locationId)
          : null;
        const matchedLocationByReference =
          !matchedLocationById && locationReference
            ? locations.find(
                (location) =>
                  (location.locationReference?.trim() ?? "") === locationReference
              )
            : null;
        const matchedLocationByName =
          !matchedLocationById && !matchedLocationByReference && locationName
            ? locations.find((location) => location.name.trim() === locationName)
            : null;

        const resolvedLocationId =
          matchedLocationById?.id ??
          matchedLocationByReference?.id ??
          matchedLocationByName?.id ??
          "";
        const uniqueLocationIds = new Set(items.map((item) => item.locationId?.trim() ?? "").filter(Boolean));
        setSelectedLocationId(uniqueLocationIds.size === 1 ? resolvedLocationId : "");
        setPreviewMeta({
          supplierName: data.supplierName ?? "",
          supplierCode: data.supplierCode ?? "",
          companyName: data.companyName?.trim() || companyName,
          companyAddress: companyAddress || data.companyAddress || "",
          locationReference,
          locationAddress,
          locationPhone,
        });

        const nextRows = items.map((item, index) => {
          const manufactureDate = formatDateFromApi(item.manufactureDate);
          const expireDate = formatDateFromApi(item.expireDate);
          const locationIdForRow = item.locationId ?? "";
          const savedPrice = formatToTwoDecimals(item.unitPrice ?? "");
          // Prefer the price that was saved with the batch so history reloads
          // match what was printed even if ERP/catalog rates changed later.
          const catalogItem = managed ? null : matchItem(
            item.itemCode ?? "",
            locationIdForRow || undefined
          );
          const resolvedPrice =
            savedPrice ||
            (catalogItem
              ? resolveUnitPriceForItem(catalogItem, locationIdForRow)
              : "");
          return {
            id: String(index + 1),
            locationId: locationIdForRow,
            itemCode: item.itemCode ?? "",
            itemName: cleanStickerItemName(item.itemName ?? ""),
            unitPrice: managed ? item.unitPrice : resolvedPrice,
            quantity: String(item.quantity ?? ""),
            manufactureDate,
            expireDate,
            age: computeAge(manufactureDate, expireDate),
          };
        });
        setRows(nextRows);
        setActiveRowId(null);
        setIsPreviewLifted(false);
        nextRowIdRef.current = nextRows.length + 1;
        setLoadedSnapshot({
          batchId: selectedBatchId,
          locationId: uniqueLocationIds.size === 1 ? resolvedLocationId : "",
          mode: "multiple",
          rows: nextRows.map((row) => ({
            locationId: row.locationId.trim(),
            itemCode: row.itemCode.trim(),
            itemName: row.itemName.trim(),
            unitPrice: row.unitPrice.trim(),
            quantity: row.quantity.trim(),
            manufactureDate: row.manufactureDate.trim(),
            expireDate: row.expireDate.trim(),
          })),
        });
      } catch {
        if (active) {
          setRows([]);
          setActiveRowId(null);
          notify.error("Failed to load sticker batch items");
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [selectedBatchId, locations, batchLoadNonce, managedOnly, priceUpdateDraft]);

  // Restore unfinished Sticker Batch Items draft when page is revisited.
  useEffect(() => {
    if (typeof window === "undefined" || hasRestoredDraftRef.current) return;
    hasRestoredDraftRef.current = true;
    if (initialPriceUpdateDraft || managedOnly || initialSelectedBatchId.trim()) return;
    try {
      const raw = window.localStorage.getItem(ITEMS_DRAFT_STORAGE_KEY);
      if (!raw) return;
      const draft = JSON.parse(raw) as {
        savedDateKey?: string;
        selectedBatchId?: string;
        selectedLocationId?: string;
        rowsToAdd?: string;
        rows?: ItemRow[];
        nextRowId?: number;
      };
      const todayKey = getColomboDateKey();
      if (!draft.savedDateKey || draft.savedDateKey !== todayKey) {
        window.localStorage.removeItem(ITEMS_DRAFT_STORAGE_KEY);
        return;
      }
      const restoredRows = Array.isArray(draft.rows)
        ? draft.rows.map((row, index) => {
            const manufactureDate = (row.manufactureDate ?? "").trim();
            const expireDate = (row.expireDate ?? "").trim();
            return {
              ...createEmptyRow(String(index + 1)),
              ...row,
              id: row.id ? String(row.id) : String(index + 1),
              locationId: row.locationId ?? "",
              manufactureDate,
              expireDate,
              age: computeAge(manufactureDate, expireDate),
            };
          })
        : [];

      if (typeof draft.selectedBatchId === "string") {
        batchEditsBlockedRef.current = Boolean(draft.selectedBatchId.trim());
        setLoadedBatchAccess(null);
        setSelectedBatchId(draft.selectedBatchId);
      }
      if (typeof draft.selectedLocationId === "string") {
        setSelectedLocationId(draft.selectedLocationId);
      }
      if (typeof draft.rowsToAdd === "string") {
        setRowsToAdd(draft.rowsToAdd);
      }
      if (restoredRows.length > 0) {
        setRows(restoredRows);
        setActiveRowId(null);
        setIsPreviewLifted(false);
      }

      if (typeof draft.nextRowId === "number" && Number.isFinite(draft.nextRowId)) {
        nextRowIdRef.current = Math.max(1, draft.nextRowId);
      } else if (restoredRows.length > 0) {
        nextRowIdRef.current = restoredRows.length + 1;
      }
      if ((draft.selectedBatchId ?? "").trim() && restoredRows.length > 0) {
        // Verify managed status before trusting a same-day browser draft.
        restoreDraftBatchIdRef.current = draft.selectedBatchId!.trim();
      }
    } catch {
      // Ignore malformed local draft.
    }
  }, [initialSelectedBatchId, initialPriceUpdateDraft, managedOnly]);

  // Persist unfinished Sticker Batch Items draft after each change.
  useEffect(() => {
    if (priceUpdateDraft || batchItemsReadOnly || batchEditsBlockedRef.current) return;
    if (typeof window === "undefined" || !hasRestoredDraftRef.current) return;
    if (skipNextDraftPersistRef.current) {
      skipNextDraftPersistRef.current = false;
      return;
    }
    const payload = {
      savedDateKey: getColomboDateKey(),
      selectedBatchId,
      selectedLocationId,
      rowsToAdd,
      rows,
      nextRowId: nextRowIdRef.current,
    };
    try {
      window.localStorage.setItem(ITEMS_DRAFT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage failures.
    }
  }, [priceUpdateDraft, batchItemsReadOnly, selectedBatchId, selectedLocationId, rowsToAdd, rows]);

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl border border-border/70 bg-[linear-gradient(135deg,var(--dashboard-hero-start),var(--dashboard-hero-middle),var(--dashboard-hero-end))] p-5 shadow-[0_18px_40px_-28px_var(--primary)] sm:p-6">
        <div className="pointer-events-none absolute inset-y-0 right-0 w-1/3 bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.4),transparent_65%)] dark:bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.1),transparent_65%)]" />
        <p className="text-muted-foreground text-xs font-semibold tracking-[0.18em] uppercase">
          Inventory
        </p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold tracking-tight sm:text-3xl">
          Sticker Batch
        </h1>
        <p className="text-muted-foreground mt-2 max-w-3xl text-sm sm:text-base">
          Create sticker batches, manage item rows, preview labels, and print from one workspace.
        </p>
        {initialPriceUpdateDraft ? (
          <a
            className="mt-3 inline-block text-sm text-primary underline"
            href="/dashboard/purchasing/price-updates"
            aria-disabled={saving}
            onClick={(event) => { if (saving) event.preventDefault(); }}
          >
            Back to Price Updates
          </a>
        ) : null}
      </section>

      <div className="inline-flex rounded-xl border border-border/70 bg-background/70 p-1 shadow-xs">
        <Button
          type="button"
          size="sm"
          variant={activeTab === "batch" ? "default" : "ghost"}
          onClick={() => setActiveTab("batch")}
          className={activeTab === "batch" ? "shadow-[0_10px_24px_-18px_var(--primary)]" : "hover:bg-secondary/10"}
        >
          Sticker Batch
        </Button>
        <Button
          type="button"
          size="sm"
          variant={activeTab === "history" ? "default" : "ghost"}
          onClick={() => setActiveTab("history")}
          className={activeTab === "history" ? "shadow-[0_10px_24px_-18px_var(--primary)]" : "hover:bg-secondary/10"}
        >
          Batch History
        </Button>
      </div>

      {activeTab === "batch" ? (
        <div className="space-y-6">
      <Card className="overflow-hidden border-border/70 shadow-xs">
        <CardHeader className="space-y-1 border-b border-border/50 bg-[linear-gradient(180deg,color-mix(in_srgb,var(--background)_92%,white),color-mix(in_srgb,var(--secondary)_12%,transparent),color-mix(in_srgb,var(--primary)_8%,transparent))]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>Sticker Batch & Print</CardTitle>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="border-border/70 bg-background/85 hover:bg-secondary/10"
                onClick={() => void handlePrintStickers()}
                hidden={!showPrintControls}
                disabled={!canPrintRows || savingItems || checkingPrint}
              >
                {checkingPrint ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Printer className="size-4" />}
                {checkingPrint ? "Checking..." : savingItems ? "Saving..." : "Print Stickers"}
              </Button>
            </div>
          </div>
          <p className="text-muted-foreground text-sm">
            Capture batch items, review the sheet, and print labels here.
          </p>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 lg:grid-cols-[1fr_1fr_1fr_auto]">
            <div className="space-y-2">
              <label className="text-sm font-medium">Supplier</label>
              <Popover open={supplierOpen} onOpenChange={setSupplierOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    role="combobox"
                    disabled={batchItemsReadOnly}
                    aria-expanded={supplierOpen}
                    className={`h-9 w-full justify-between border-border/70 bg-background/90 ${getInlineChangeClass(supplierId)}`}
                  >
                    {supplierId
                      ? (() => {
                          const s = suppliers.find((supplier) => supplier.id === supplierId);
                          return s ? `${s.name} (${s.code})` : "Select supplier";
                        })()
                      : "Select supplier"}
                    <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[var(--radix-popover-trigger-width)] border-border/70 p-0">
                  <Command>
                    <CommandInput placeholder="Search supplier..." />
                    <CommandList>
                      <CommandEmpty>No supplier found.</CommandEmpty>
                      <CommandGroup>
                        {suppliers.map((supplier) => (
                          <CommandItem
                            key={supplier.id}
                            value={`${supplier.name} ${supplier.code}`}
                            onSelect={() => {
                              if (batchItemsReadOnly) return;
                              setSupplierId(supplier.id);
                              setSupplierOpen(false);
                            }}
                          >
                            <Check
                              className={`mr-2 size-4 ${supplierId === supplier.id ? "opacity-100" : "opacity-0"}`}
                            />
                            {supplier.name} ({supplier.code})
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Batch Name (Unique)</label>
              <Input
                readOnly={batchHeaderReadOnly || saving}
                value={batchName}
                onChange={(e) => setBatchName(e.target.value)}
                placeholder="Enter unique batch name"
                className={`border-border/70 bg-background/90 ${getInlineChangeClass(batchName)}`}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">{priceUpdateDraft ? "Batch Date" : "Date (Today)"}</label>
              <Input
                readOnly={batchHeaderReadOnly || saving}
                value={batchDate}
                onChange={(e) => setBatchDate(formatDateTyping(e.target.value))}
                placeholder="DD/MM/YYYY"
                maxLength={10}
                className={`border-border/70 bg-background/90 ${getInlineChangeClass(batchDate)}`}
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">Remark</label>
            <Textarea
              className={`${textareaClassName} border-border/70 bg-background/90 ${getInlineChangeClass(remark)}`}
              rows={4}
              readOnly={batchHeaderReadOnly || saving}
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            {!isVault ? (
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={printCosmeticsLogo}
                    onChange={(e) =>
                      void handlePrintCosmeticsLogoChange(e.target.checked)
                    }
                    disabled={saving || batchHeaderReadOnly}
                  />
                  cosmetics logo
                </label>
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={printSignatureMark}
                    onChange={(e) =>
                      void handlePrintSignatureMarkChange(e.target.checked)
                    }
                    disabled={saving || batchHeaderReadOnly}
                  />
                  signature (border + SKU line)
                </label>
              </div>
            ) : (
              <span />
            )}
            <Button type="button" onClick={handleCreateBatch} disabled={saving || batchHeaderReadOnly || !canSaveBatch} className="shadow-[0_10px_24px_-18px_var(--primary)]">
              {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              {saving ? "Saving..." : "Save"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card id="sticker-batch-items-section" className="overflow-hidden border-border/70 shadow-xs">
        <CardHeader className="space-y-1 border-b border-border/50 bg-[linear-gradient(180deg,color-mix(in_srgb,var(--background)_92%,white),color-mix(in_srgb,var(--secondary)_12%,transparent),color-mix(in_srgb,var(--primary)_8%,transparent))]">
          <CardTitle>Sticker Batch Items</CardTitle>
          {priceUpdateDraft ? (
            <p className="text-sm text-muted-foreground">
              Select a supplier and add item rows for this task location, then Save. You can split the remaining quantity across supplier batches.
              Only {priceUpdateDraft.sku} rows at {priceUpdateDraft.locationName} count toward {priceUpdateDraft.outletName};
              those rows must keep the approved price {priceUpdateDraft.unitPrice.toFixed(2)}.
              Linked quantity: {priceUpdateLinkedQuantity} of {priceUpdateDraft.quantity} remaining. Extra rows do not count.
            </p>
          ) : null}
          {priceUpdateManaged ? (
            <p className="text-sm text-muted-foreground">
              Price-update batch: saved prices and quantities are fixed. Stores handles printing and sending.
            </p>
          ) : null}
          <p className="text-muted-foreground text-sm">
            Batch item details based on selected batch number and locations.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-nowrap items-end gap-4 overflow-x-auto">
            <div className="min-w-[240px] flex-1 space-y-2">
              <label className="text-sm font-medium">Batch Name</label>
              <Select
                key={`batch-select-${itemsResetKey}`}
                value={selectedBatchId || undefined}
                disabled={Boolean(priceUpdateDraft) || checkingPrint}
                onValueChange={handleSelectBatch}
              >
                <SelectTrigger
                  className={`border-border/70 bg-background/90 ${selectClassName} ${getInlineChangeClass(
                    selectedBatchId,
                  )}`}
                >
                  <SelectValue placeholder="Select batch number" />
                </SelectTrigger>
                <SelectContent>
                  {filteredBatches.map((batch) => (
                    <SelectItem key={batch.id} value={batch.id}>
                      {batch.batchName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="w-[120px] min-w-[120px] space-y-2">
              <label className="text-sm font-medium">{priceUpdateDraft ? "Task Location" : "Default Location (Optional)"}</label>
              <Select
                key={`default-location-select-${itemsResetKey}`}
                value={selectedLocationId || undefined}
                disabled={batchItemsReadOnly || Boolean(priceUpdateDraft)}
                onValueChange={(value) => handleLocationChange(value)}
              >
                <SelectTrigger
                  className={`border-border/70 bg-background/90 ${selectClassName}`}
                  title={selectedLocation ? formatLocationFull(selectedLocation) : undefined}
                >
                  <SelectValue placeholder="Select default location">
                    {selectedLocation ? formatLocationShort(selectedLocation) : undefined}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {locations.map((location) => (
                    <SelectItem key={location.id} value={location.id}>
                      {formatLocationFull(location)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {chamiPriceActive && !autoPricesDisabled ? (
              <div className="flex items-center gap-3 pb-2">
                <span className="text-sm font-medium">Chami 005</span>
                <label className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={chamiChannel === "shop"}
                    onChange={() => selectChamiChannel("shop")}
                  />
                  Shop
                </label>
                <label className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={chamiChannel === "online"}
                    onChange={() => selectChamiChannel("online")}
                  />
                  Online
                </label>
              </div>
            ) : null}
            <div className="w-[120px] min-w-[120px] space-y-2">
              <label className="text-sm font-medium">Add Rows</label>
              <Input
                type="number"
                min={1}
                disabled={batchItemsReadOnly}
                value={rowsToAdd}
                onChange={(e) => setRowsToAdd(e.target.value)}
                className={`border-border/70 bg-background/90 ${getInlineChangeClass(rowsToAdd)}`}
              />
            </div>
            <div className="shrink-0">
              <Button type="button" onClick={handleAddRows} disabled={!canAddRows} className="shadow-[0_10px_24px_-18px_var(--primary)]">
                Add
              </Button>
            </div>
            <div className="shrink-0">
              <Button
                type="button"
                onClick={() => void handleSaveBatchItems()}
                disabled={
                  savingItems ||
                  (Boolean(priceUpdateDraft) && (saving || !canSaveBatch)) ||
                  !canSaveFilledRows ||
                  !canAddRows ||
                  loadedDataUnchanged
                }
                className="shadow-[0_10px_24px_-18px_var(--primary)]"
              >
                {priceUpdateDraft && saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" />}
                {savingItems || (priceUpdateDraft && saving) ? "Saving..." : "Save Items"}
              </Button>
            </div>
            <div className="shrink-0">
              <Button type="button" variant="outline" onClick={handleRemoveAllRows} disabled={batchItemsReadOnly} className="border-border/70 bg-background/85 hover:bg-secondary/10">
              Remove All
              </Button>
            </div>
            <div className="shrink-0">
              <Button
                type="button"
                variant="outline"
                className="border-border/70 bg-background/85 hover:bg-secondary/10"
                onClick={applySelectedLocationToAllRows}
                disabled={batchItemsReadOnly || !selectedLocationId || rows.length === 0}
              >
                Apply To All
              </Button>
            </div>
            <div className="shrink-0">
              <Button
                type="button"
                variant="outline"
                className="border-border/70 bg-background/85 hover:bg-secondary/10"
                onClick={clearLoadedBatchItems}
                disabled={Boolean(priceUpdateDraft) || checkingPrint || (!selectedBatchId && rows.length === 0)}
              >
                Clear
              </Button>
            </div>
          </div>

          <datalist id="item-code-options">
            {allCodeOptions.map((code) => (
              <option key={code} value={code} />
            ))}
          </datalist>

          <div className="overflow-x-auto rounded-2xl border border-border/70 bg-background/90 shadow-xs">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="border-b border-border/60 bg-[linear-gradient(180deg,color-mix(in_srgb,var(--background)_94%,white),color-mix(in_srgb,var(--secondary)_10%,transparent))] text-left">
                  <th className="w-[88px] p-3 font-medium">Location</th>
                  <th className="min-w-[220px] p-3 font-medium">Item</th>
                  <th className="p-3 font-medium">Unit Price</th>
                  <th className="p-3 font-medium">Quantity</th>
                  <th className="p-3 font-medium">Manufac Date</th>
                  <th className="p-3 font-medium">Exp Date</th>
                  <th className="p-3 font-medium">Age</th>
                  <th className="p-3 font-medium">Remove</th>
                  <th className="p-3 font-medium">Add</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => {
                  const rowLocation = row.locationId ? locationById.get(row.locationId) ?? null : null;

                  return (
                  <tr
                    key={row.id}
                    onClick={() => handleRowFocus(row.id)}
                    className={`border-b border-border/50 last:border-b-0 ${activeRowId === row.id ? "bg-secondary/10" : "hover:bg-secondary/5"}`}
                  >
                    <td className="w-[88px] p-3">
                      <Select
                        disabled={batchItemsReadOnly || Boolean(priceUpdateDraft)}
                        value={row.locationId || undefined}
                        onValueChange={(value) =>
                          handleRowLocationChange(row.id, value)
                        }
                      >
                        <SelectTrigger
                          className={`w-[72px] border-border/70 bg-background/90 ${getInlineChangeClass(row.locationId)}`}
                          title={rowLocation ? formatLocationFull(rowLocation) : undefined}
                        >
                          <SelectValue placeholder="Loc">
                            {rowLocation ? formatLocationShort(rowLocation) : undefined}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {locations.map((location) => (
                            <SelectItem key={location.id} value={location.id}>
                              {formatLocationFull(location)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="min-w-[220px] p-3">
                      <div className="space-y-1">
                        <Input
                          readOnly={batchItemsReadOnly}
                          value={row.itemCode}
                          list="item-code-options"
                          onChange={(e) =>
                            handleItemCodeChange(row.id, e.target.value)
                          }
                          onFocus={() => handleRowFocus(row.id)}
                          placeholder="Type code"
                          className={`border-border/70 bg-background/90 ${getInlineChangeClass(row.itemCode)}`}
                        />
                        {priceUpdateDraft ? (
                          <Input
                            aria-label="Item name"
                            value={row.itemName}
                            readOnly={batchItemsReadOnly}
                            onChange={(event) => setRow(row.id, { itemName: event.target.value })}
                            className="border-border/70 bg-background/90"
                          />
                        ) : row.itemName.trim() ? (
                          <p
                            className="text-muted-foreground text-xs leading-snug break-words"
                            title={row.itemName}
                          >
                            {row.itemName}
                          </p>
                        ) : null}
                      </div>
                    </td>
                    <td className="p-3">
                      <Input
                        value={row.unitPrice}
                        readOnly={!priceUpdateDraft || batchItemsReadOnly}
                        onChange={(event) => setRow(row.id, { unitPrice: event.target.value })}
                        inputMode="decimal"
                        className="border-border/70 bg-background/80"
                      />
                    </td>
                    <td className="p-3">
                      <Input
                        type="number"
                        min={0}
                        step="1"
                        readOnly={batchItemsReadOnly}
                        value={row.quantity}
                        onChange={(e) =>
                          setRow(row.id, { quantity: e.target.value })
                        }
                        onFocus={() => handleRowFocus(row.id)}
                        className={`border-border/70 bg-background/90 ${getInlineChangeClass(row.quantity)}`}
                      />
                    </td>
                    <td className="p-3">
                      <Input
                        readOnly={batchItemsReadOnly}
                        value={row.manufactureDate}
                        onChange={(e) =>
                          handleDateChange(
                            row.id,
                            "manufactureDate",
                            formatDateTyping(e.target.value),
                          )
                        }
                        onFocus={() => handleRowFocus(row.id)}
                        placeholder="DD/MM/YYYY or 20260703"
                        maxLength={10}
                        className={`border-border/70 bg-background/90 ${getInlineChangeClass(row.manufactureDate)}`}
                      />
                    </td>
                    <td className="p-3">
                      <Input
                        readOnly={batchItemsReadOnly}
                        value={row.expireDate}
                        onChange={(e) =>
                          handleDateChange(
                            row.id,
                            "expireDate",
                            formatDateTyping(e.target.value),
                          )
                        }
                        onFocus={() => handleRowFocus(row.id)}
                        placeholder="DD/MM/YYYY or 20260703"
                        maxLength={10}
                        className={`border-border/70 bg-background/90 ${getInlineChangeClass(row.expireDate)}`}
                      />
                    </td>
                    <td className="p-3">
                      <Input value={row.age} readOnly className="border-border/70 bg-background/80" />
                    </td>
                    <td className="p-3">
                      <Button
                        type="button"
                        variant="outline"
                        className="border-border/70 bg-background/85 hover:bg-secondary/10"
                        disabled={batchItemsReadOnly}
                        onClick={() => handleRemoveRow(row.id)}
                      >
                        Remove
                      </Button>
                    </td>
                    <td className="p-3">
                      {index === rows.length - 1 ? (
                        <Button type="button" onClick={handleAddRows} disabled={!canAddRows} className="shadow-[0_10px_24px_-18px_var(--primary)]">
                          Add
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {activeRow ? (
            <div
              onMouseEnter={() => setIsPreviewLifted((prev) => !prev)}
              className={`fixed right-4 z-50 hidden rounded-xl border border-border/70 bg-background/85 p-3 shadow-md backdrop-blur-sm transition-all duration-200 ease-out md:block ${
                isPreviewLifted ? "bottom-35" : "bottom-4"
              }`}
            >
              {isVault ? (
                <VaultStickerPreviewCard
                  sku={activeRow.itemCode}
                  itemName={activeRow.itemName}
                  supplierCode={(priceUpdateManaged ? undefined : suppliers.find((s) => s.id === supplierId)?.code) ?? previewMeta.supplierCode}
                  locationRef={
                    activeRowLocation?.locationReference?.trim() ||
                    selectedLocation?.locationReference?.trim() ||
                    previewMeta.locationReference
                  }
                />
              ) : (
                <StickerPreviewCard
                  manufactureDate={activeRow.manufactureDate}
                  expireDate={activeRow.expireDate}
                  itemCode={activeRow.itemCode}
                  itemName={activeRow.itemName}
                  unitPrice={activeRow.unitPrice}
                  locationReference={
                    activeRowLocation?.locationReference?.trim() ||
                    selectedLocation?.locationReference?.trim() ||
                    previewMeta.locationReference
                  }
                  supplierCode={
                    (priceUpdateManaged ? undefined : suppliers.find((s) => s.id === supplierId)?.code) ??
                    previewMeta.supplierCode
                  }
                  companyName={previewMeta.companyName || companyName}
                  locationAddress={previewMeta.locationAddress}
                  companyAddress={companyAddress || previewMeta.companyAddress}
                  showCompanyName={printCosmeticsLogo}
                  showSignatureMark={printSignatureMark}
                  showNmrApproved={isNmrApprovedItemCode(
                    nmrApprovedItemCodeSet,
                    activeRow.itemCode,
                  )}
                  locationPhone={resolveLocationPhone(
                    activeRow.locationId || selectedLocationId
                  )}
                />
              )}
            </div>
          ) : null}
          {rows.length > 0 ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">
                  Print sheet ({totalStickerCount(
                    rows.map((row) => ({
                      quantity: Number.parseInt(row.quantity, 10) || 0,
                    }))
                  )}{" "}
                  labels)
                </p>
                <Button
                  type="button"
                  onClick={() => void handlePrintStickers()}
                  hidden={!showPrintControls}
                disabled={!canPrintRows || savingItems || checkingPrint}
                  className="shadow-[0_10px_24px_-18px_var(--primary)]"
                >
                  {checkingPrint ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Printer className="size-4" />}
                  {checkingPrint ? "Checking..." : savingItems ? "Saving..." : "Print Stickers"}
                </Button>
              </div>
              <div className="sticker-preview-sheet flex flex-wrap gap-3">
                {rows.map((row) => {
                  const qty = normalizeQuantity(
                    Number.parseInt(row.quantity, 10) || 1
                  );
                  const rowLocation =
                    locations.find((location) => location.id === row.locationId) ??
                    null;
                  const locationRef =
                    rowLocation?.locationReference?.trim() ||
                    selectedLocation?.locationReference?.trim() ||
                    previewMeta.locationReference;
                  return (
                    <div
                      key={row.id}
                      className="relative"
                      data-sticker-item-id={row.id}
                      data-sticker-quantity={qty}
                    >
                      <span
                        className="no-print absolute -right-1 -top-1 z-10 flex h-5 min-w-5 items-center justify-center rounded-full bg-foreground px-1.5 text-[10px] font-semibold text-background shadow-sm"
                        aria-label={`Quantity ${qty}`}
                      >
                        {qty}
                      </span>
                      {isVault ? (
                        <VaultStickerPreviewCard
                          sku={row.itemCode}
                          itemName={row.itemName}
                          supplierCode={
                            (priceUpdateManaged ? undefined : suppliers.find((s) => s.id === supplierId)?.code) ??
                            previewMeta.supplierCode
                          }
                          locationRef={locationRef}
                        />
                      ) : (
                        <StickerPreviewCard
                          manufactureDate={row.manufactureDate}
                          expireDate={row.expireDate}
                          itemCode={row.itemCode}
                          itemName={row.itemName}
                          unitPrice={row.unitPrice}
                          locationReference={locationRef}
                          supplierCode={
                            (priceUpdateManaged ? undefined : suppliers.find((s) => s.id === supplierId)?.code) ??
                            previewMeta.supplierCode
                          }
                          companyName={previewMeta.companyName || companyName}
                          companyAddress={
                            companyAddress || previewMeta.companyAddress
                          }
                          showCompanyName={printCosmeticsLogo}
                          showSignatureMark={printSignatureMark}
                          showNmrApproved={isNmrApprovedItemCode(
                            nmrApprovedItemCodeSet,
                            row.itemCode,
                          )}
                          locationPhone={resolveLocationPhone(row.locationId)}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
        </div>
      ) : (
        <Card className="overflow-hidden border-border/70 shadow-xs">
          <CardHeader className="space-y-3 border-b border-border/50 bg-[linear-gradient(180deg,color-mix(in_srgb,var(--background)_92%,white),color-mix(in_srgb,var(--secondary)_12%,transparent),color-mix(in_srgb,var(--primary)_8%,transparent))]">
            <CardTitle>Sticker Batch History</CardTitle>
            <div
              role="alert"
              aria-live="polite"
              className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" />
              <p className="text-sm font-medium text-amber-900 dark:text-amber-100">
                Unsaved item rows stay in this browser for today only. Use{" "}
                <span className="font-semibold">Save Items</span> or{" "}
                <span className="font-semibold">Print Stickers</span> to store
                them in history so you can load them on another day.
              </p>
            </div>
            <p className="text-sm text-muted-foreground">
              Open a batch in Sticker Batch Items or print from the batch workspace.
              {isVault ? "History is permanently deleted after 3 days." : "History is permanently deleted after 3 days, except batches linked to active price-update requests."}
            </p>
          </CardHeader>
          <CardContent className="space-y-3">
            {historyRows.length === 0 ? (
              <div className="rounded-xl border border-border/70 bg-background/85 p-4 text-sm text-muted-foreground">
                No sticker batches found in the last 3 days.
              </div>
            ) : (
              historyRows.map((row) => (
                <div
                  key={row.id}
                  className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-background/90 p-4 shadow-xs md:flex-row md:items-center md:justify-between"
                >
                  <div className="space-y-1">
                    <p className="font-medium">{row.batchName}</p>
                    <p className="text-xs text-muted-foreground">
                      Created: {formatDateTime(row.createdAt)} | Supplier: {row.supplierName || "-"} | Items:{" "}
                      {row.itemCount}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Remark: {row.remark?.trim() || "-"}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-border/70 bg-background/85 hover:bg-secondary/10"
                      type="button"
                      onClick={() => handleLoadBatchFromHistory(row.id)}
                    >
                      Load to Sticker Batch Items
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      type="button"
                      className="border-border/70 bg-background/85 hover:bg-secondary/10"
                      onClick={() => handleLoadBatchFromHistory(row.id)}
                    >
                      {canPrintManaged ? "Open & Print" : "Open Batch"}
                    </Button>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
