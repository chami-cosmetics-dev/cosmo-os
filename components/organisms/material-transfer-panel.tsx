"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";

import { MaterialTransferQtyInput } from "@/components/organisms/material-transfer-qty-input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  clearAvailableQty,
  findTransferLine,
  promoteTransferLine,
  removeTransferLine,
  setTransferLineQty,
  upsertTransferLine,
} from "@/lib/material-transfer/lines";
import { loadSendDraft, saveSendDraft } from "@/lib/material-transfer/send-draft";
import { linesBelowMainAvailable } from "@/lib/material-transfer/submit-review";
import type {
  TransferLine,
  TransferLookupItem,
  TransferSlot,
  TransferWarehouse,
} from "@/lib/material-transfer/types";
import {
  companiesForErp2,
  defaultSourceWarehouse,
  defaultTargetWarehouse,
  erp1NonVatTransferWarning,
  erp1RequiresVatItems,
  warehouseOptions,
} from "@/lib/material-transfer/warehouses";
import { MaterialTransferHistory } from "@/components/organisms/material-transfer-history";
import { MaterialTransferRequestQueue } from "@/components/organisms/material-transfer-request-queue";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { findReceiptLine } from "@/lib/material-transfer/receive";
import { notify } from "@/lib/notify";
import { playScanErrorSound, unlockScanSound } from "@/lib/store-stock-count/scan-sound";
import { cn } from "@/lib/utils";

const MIN_SEND_SCAN_LENGTH = 4;
const SEND_SCAN_IDLE_MS = 100;

function isScannerBarcode(code: string): boolean {
  return /^\d{8,}$/.test(code.trim());
}

type SlotPayload = {
  configured: boolean;
  label: string | null;
  warehouses: TransferWarehouse[];
  error: string | null;
};

type PageData = {
  erp1: SlotPayload;
  erp2: SlotPayload;
};

function slotLabel(slot: TransferSlot) {
  return slot === "erp1" ? "ERP1" : "ERP2";
}

export type MaterialTransferPageTab = "send" | "requests" | "returns";

export function MaterialTransferPanel({
  companyId,
  userId,
  initialTab = "send",
}: {
  companyId: string;
  userId: string;
  initialTab?: MaterialTransferPageTab;
}) {
  const [page, setPage] = useState<PageData | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [slot, setSlot] = useState<TransferSlot>("erp1");
  const [company, setCompany] = useState("");
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [lines, setLines] = useState<TransferLine[]>([]);
  const [draftReady, setDraftReady] = useState(false);
  const [scan, setScan] = useState("");
  const [busyKey, setBusyKey] = useState<"page" | "lookup" | "submit" | null>("page");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [highlightedItemCode, setHighlightedItemCode] = useState<string | null>(null);
  const [tab, setTab] = useState<MaterialTransferPageTab>(initialTab);
  const submitting = useRef(false);
  const scanRef = useRef<HTMLInputElement>(null);
  const scanValueRef = useRef("");
  const sendScanTimerRef = useRef<number | null>(null);
  const linesRef = useRef<TransferLine[]>([]);
  const queueRef = useRef<
    Array<{ code: string; slot: TransferSlot; source: string; target: string; company: string }>
  >([]);
  const drainingRef = useRef(false);
  linesRef.current = lines;
  const isBusy = busyKey !== null;
  const scanLocked = busyKey === "page" || busyKey === "submit";

  const current = slot === "erp1" ? page?.erp1 : page?.erp2;
  const companies = useMemo(
    () => companiesForErp2(page?.erp2.warehouses ?? []),
    [page?.erp2.warehouses],
  );
  const options = useMemo(
    () => warehouseOptions(slot, current?.warehouses ?? [], slot === "erp2" ? company : null),
    [slot, current?.warehouses, company],
  );

  useEffect(() => {
    let cancelled = false;
    const saved = loadSendDraft(companyId, userId);
    if (saved) {
      setSlot(saved.slot);
      setCompany(saved.company);
      setSource(saved.source);
      setTarget(saved.target);
      setLines(saved.lines);
      notify.success(`Restored ${saved.lines.length} unsaved items`);
    }
    void (async () => {
      try {
        const res = await fetch("/api/admin/store/material-transfer/page-data");
        const json = (await res.json()) as PageData & { error?: string };
        if (!res.ok) throw new Error(json.error || "Could not load warehouses");
        if (cancelled) return;
        setPage(json);
        if (!saved) setSlot(json.erp1.configured ? "erp1" : "erp2");
      } catch (error) {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : "Could not load warehouses";
          setPageError(message);
          notify.error(message);
        }
      } finally {
        if (!cancelled) {
          setBusyKey(null);
          setDraftReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId, userId]);

  useEffect(() => {
    if (!draftReady) return;
    saveSendDraft({
      version: 1,
      companyId,
      userId,
      updatedAt: new Date().toISOString(),
      slot,
      company,
      source,
      target,
      lines,
    });
  }, [draftReady, companyId, userId, slot, company, source, target, lines]);

  const focusScan = useCallback(() => {
    scanRef.current?.focus();
  }, []);

  useEffect(() => {
    return () => {
      if (sendScanTimerRef.current != null) window.clearTimeout(sendScanTimerRef.current);
    };
  }, []);

  function switchSlot(next: TransferSlot) {
    if (next === slot || isBusy) return;
    if (
      lines.length > 0 &&
      !window.confirm("Switch ERP and drop the unsaved items? This list is only kept for the current ERP.")
    ) {
      return;
    }
    setSlot(next);
    setCompany("");
    setSource("");
    setTarget("");
    setLines([]);
    setScan("");
  }

  function chooseCompany(next: string) {
    const nextOptions = warehouseOptions("erp2", page?.erp2.warehouses ?? [], next);
    setCompany(next);
    setSource(defaultSourceWarehouse(nextOptions));
    setTarget(defaultTargetWarehouse(nextOptions));
    setLines((prev) => clearAvailableQty(prev));
  }

  function chooseSource(next: string) {
    setSource(next);
    setLines((prev) => clearAvailableQty(prev));
  }

  const applyLookup = useCallback(
    (item: TransferLookupItem) => {
      const isNew = !findTransferLine(linesRef.current, item.itemCode);
      const result = upsertTransferLine(linesRef.current, item);
      if (result.rejected) {
        playScanErrorSound();
        notify.error("Cannot send more than available");
        return;
      }
      const next = promoteTransferLine(result.lines, item.itemCode);
      linesRef.current = next;
      setLines(next);
      setHighlightedItemCode(item.itemCode);
      if (!isNew) return;
      const warning = erp1NonVatTransferWarning(slot, source, target, item.taxStatus, item.itemCode);
      if (!warning) return;
      playScanErrorSound();
      notify.error(warning, `vat-warn-${item.itemCode}`);
    },
    [slot, source, target],
  );

  const drainQueue = useCallback(async () => {
    if (drainingRef.current) return;
    drainingRef.current = true;
    setBusyKey("lookup");
    try {
      while (queueRef.current.length > 0) {
        const job = queueRef.current.shift();
        if (!job) break;
        const existing = findTransferLine(linesRef.current, job.code);
        if (existing) {
          applyLookup({
            itemCode: existing.itemCode,
            itemName: existing.itemName,
            barcode: existing.barcode,
            uom: existing.uom,
            taxStatus: existing.taxStatus ?? null,
            availableQty: existing.availableQty,
          });
          continue;
        }
        try {
          const res = await fetch("/api/admin/store/material-transfer/lookup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              slot: job.slot,
              code: job.code,
              sourceWarehouse: job.source,
              targetWarehouse: job.target || undefined,
              company: job.slot === "erp2" ? job.company : undefined,
            }),
          });
          const json = (await res.json()) as { item?: TransferLookupItem; error?: string };
          if (!res.ok || !json.item) throw new Error(json.error || "Item not found");
          applyLookup(json.item);
        } catch (error) {
          playScanErrorSound();
          notify.error(error instanceof Error ? error.message : "Item not found");
        }
      }
    } finally {
      drainingRef.current = false;
      setBusyKey((current) => (current === "lookup" ? null : current));
      focusScan();
    }
  }, [applyLookup, focusScan]);

  function addCode(raw: string) {
    const code = raw.trim();
    if (!code || scanLocked) return;
    if (slot === "erp2" && !company) {
      notify.error("Select a company first");
      playScanErrorSound();
      return;
    }
    if (!source) {
      notify.error("Select a source warehouse first");
      playScanErrorSound();
      return;
    }
    scanValueRef.current = "";
    setScan("");
    queueRef.current.push({ code, slot, source, target, company });
    void drainQueue();
    focusScan();
  }

  async function submit() {
    if (submitting.current) return; // state is async; a fast double click would pass busyKey
    submitting.current = true;
    setBusyKey("submit");
    const payload = {
      slot,
      company: slot === "erp2" ? company : undefined,
      sourceWarehouse: source,
      targetWarehouse: target,
      lines: lines.map((line) => ({
        itemCode: line.itemCode,
        itemName: line.itemName,
        barcode: line.barcode,
        qty: line.qty,
        uom: line.uom,
      })),
    };
    try {
      const res = await fetch("/api/admin/store/material-transfer/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { name?: string; error?: string; receiptError?: string | null };
      if (!res.ok || !json.name) throw new Error(json.error || "ERP rejected the transfer");
      notify.success(`Submitted ${json.name}`);
      if (json.receiptError) notify.error(json.receiptError);
      window.dispatchEvent(new Event("material-transfer-saved"));
      setLines([]);
      setScan("");
      setConfirmOpen(false);
      focusScan();
    } catch (error) {
      const message = error instanceof Error ? error.message : "ERP rejected the transfer";
      // Dropped ERP response / timeout: STE may already exist — attach to Cosmo without re-posting.
      const maybeDropped =
        /ERP connection closed|Check ERP|did not return a Stock Entry|Failed to fetch|network|timeout/i.test(
          message,
        );
      if (maybeDropped) {
        try {
          const recoverRes = await fetch("/api/admin/store/material-transfer/recover", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const recovered = (await recoverRes.json()) as {
            name?: string;
            alreadyHad?: boolean;
            error?: string;
          };
          if (recoverRes.ok && recovered.name) {
            notify.success(
              recovered.alreadyHad
                ? `${recovered.name} was already in Cosmo History`
                : `Recovered ${recovered.name} into Cosmo History`,
            );
            window.dispatchEvent(new Event("material-transfer-saved"));
            setLines([]);
            setScan("");
            setConfirmOpen(false);
            focusScan();
            return;
          }
        } catch {
          // Fall through to original error.
        }
      }
      notify.error(message);
    } finally {
      submitting.current = false;
      setBusyKey(null);
    }
  }

  const totalQty = lines.reduce((sum, line) => sum + line.qty, 0);
  const canSend =
    !isBusy &&
    Boolean(source) &&
    Boolean(target) &&
    source !== target &&
    lines.length > 0 &&
    (slot === "erp1" || Boolean(company));

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4" onPointerDown={unlockScanSound}>
      <div>
        <h1 className="text-xl font-semibold">Material transfer</h1>
        <p className="text-muted-foreground text-sm">
          Stock Entry type Material Transfer. Scan a barcode or type a SKU. A repeat scan adds 1
          to the qty. Matching barcodes count up without Add. Sending submits the entry in ERP and
          moves stock.
        </p>
      </div>

      <Tabs
        value={tab}
        onValueChange={(value) => {
          const next = value as MaterialTransferPageTab;
          setTab(next);
          const url = new URL(window.location.href);
          if (next === "send") url.searchParams.delete("tab");
          else url.searchParams.set("tab", next);
          window.history.replaceState(null, "", url);
        }}
      >
        <TabsList className="h-auto w-full justify-start gap-1 sm:w-fit">
          <TabsTrigger value="send">Send</TabsTrigger>
          <TabsTrigger value="requests">Shop requests</TabsTrigger>
          <TabsTrigger value="returns">Shop returns</TabsTrigger>
        </TabsList>
        <TabsContent value="send" className="flex flex-col gap-4">
      {busyKey === "page" ? (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <Loader2 className="animate-spin" aria-hidden />
          Loading warehouses...
        </p>
      ) : null}
      {pageError ? <p className="text-sm text-red-600">{pageError}</p> : null}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={slot === "erp1" ? "default" : "outline"}
          disabled={isBusy || !page?.erp1.configured}
          onClick={() => switchSlot("erp1")}
        >
          ERP1 Vat items
        </Button>
        <Button
          type="button"
          variant={slot === "erp2" ? "default" : "outline"}
          disabled={isBusy || !page?.erp2.configured}
          onClick={() => switchSlot("erp2")}
        >
          ERP2 all items
        </Button>
      </div>

      {current?.error ? <p className="text-sm text-red-600">{current.error}</p> : null}
      {page && current && !current.configured ? (
        <p className="text-sm text-red-600">{slotLabel(slot)} is not configured.</p>
      ) : null}

      <div className="grid gap-3 md:grid-cols-2">
        {slot === "erp2" ? (
          <label className="flex flex-col gap-1 text-sm md:col-span-2">
            Company
            <Select value={company || undefined} onValueChange={chooseCompany} disabled={isBusy}>
              <SelectTrigger>
                <SelectValue placeholder="Select company" />
              </SelectTrigger>
              <SelectContent>
                {companies.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        ) : null}

        <label className="flex flex-col gap-1 text-sm">
          Source warehouse
          <Select
            value={source || undefined}
            onValueChange={chooseSource}
            disabled={isBusy || options.length === 0}
          >
            <SelectTrigger>
              <SelectValue placeholder="Select source" />
            </SelectTrigger>
            <SelectContent>
              {options.map((row) => (
                <SelectItem key={row.name} value={row.name}>
                  {row.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-muted-foreground text-xs">
            {slot === "erp1"
              ? erp1RequiresVatItems(source, target)
                ? "Every ERP1 warehouse. Vat and Vat / Non Vat only."
                : "OGF moves every item. VAT and non-VAT."
              : "Defaults to the main warehouse. Main and shop warehouses are listed."}
          </span>
        </label>

        <label className="flex flex-col gap-1 text-sm">
          Target warehouse
          <Select
            value={target || undefined}
            onValueChange={setTarget}
            disabled={isBusy || options.length === 0}
          >
            <SelectTrigger>
              <SelectValue placeholder="Select target" />
            </SelectTrigger>
            <SelectContent>
              {options.map((row) => (
                <SelectItem key={row.name} value={row.name}>
                  {row.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-muted-foreground text-xs">
            {slot === "erp1"
              ? "Every ERP1 warehouse."
              : "Defaults to the shop warehouse. Change it any time."}
          </span>
        </label>
      </div>

      {source && target && source === target ? (
        <p className="text-sm text-red-600">Source and target warehouse must be different.</p>
      ) : null}

      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (sendScanTimerRef.current != null) {
            window.clearTimeout(sendScanTimerRef.current);
            sendScanTimerRef.current = null;
          }
          void addCode(scanRef.current?.value || scanValueRef.current || scan);
        }}
      >
        <Input
          ref={scanRef}
          value={scan}
          disabled={scanLocked}
          placeholder="Scan barcode or type SKU"
          autoComplete="off"
          onFocus={unlockScanSound}
          onChange={(event) => {
            const value = event.target.value;
            scanValueRef.current = value;
            setScan(value);
            if (sendScanTimerRef.current != null) {
              window.clearTimeout(sendScanTimerRef.current);
              sendScanTimerRef.current = null;
            }
            if (scanLocked) return;
            const code = value.trim();
            if (code.length >= MIN_SEND_SCAN_LENGTH && findTransferLine(linesRef.current, code)) {
              addCode(code);
              return;
            }
            if (!isScannerBarcode(code)) return;
            sendScanTimerRef.current = window.setTimeout(() => {
              sendScanTimerRef.current = null;
              addCode(code);
            }, SEND_SCAN_IDLE_MS);
          }}
        />
        <Button type="submit" disabled={scanLocked || !scan.trim()}>
          {busyKey === "lookup" ? (
            <>
              <Loader2 className="animate-spin" aria-hidden />
              Adding...
            </>
          ) : (
            "Add"
          )}
        </Button>
      </form>

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className="px-3 py-2 font-medium">SKU</th>
              <th className="px-3 py-2 font-medium">Item</th>
              <th className="px-3 py-2 font-medium">Tax status</th>
              <th className="px-3 py-2 font-medium">Barcode</th>
              <th className="px-3 py-2 font-medium">Available</th>
              <th className="px-3 py-2 font-medium">Qty</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 ? (
              <tr>
                <td className="text-muted-foreground px-3 py-6" colSpan={7}>
                  No items yet.
                </td>
              </tr>
            ) : (
              lines.map((line) => (
                <tr
                  key={line.itemCode}
                  className={cn(
                    "border-t",
                    highlightedItemCode === line.itemCode &&
                      "bg-amber-100 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100",
                    line.availableQty != null &&
                      line.qty === line.availableQty &&
                      "ring-2 ring-inset ring-green-500",
                  )}
                >
                  <td className="px-3 py-2 font-medium">{line.itemCode}</td>
                  <td className="px-3 py-2">{line.itemName}</td>
                  <td className="px-3 py-2">{line.taxStatus || "—"}</td>
                  <td className="px-3 py-2">{line.barcode || "—"}</td>
                  <td className="px-3 py-2">{line.availableQty ?? "—"}</td>
                  <td className="px-3 py-2">
                    <MaterialTransferQtyInput
                      itemCode={line.itemCode}
                      qty={line.qty}
                      availableQty={line.availableQty}
                      disabled={isBusy}
                      onQty={(qty) =>
                        setLines((prev) => setTransferLineQty(prev, line.itemCode, qty).lines)
                      }
                    />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={isBusy}
                      aria-label={`Remove ${line.itemCode}`}
                      onClick={() => setLines((prev) => removeTransferLine(prev, line.itemCode))}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="text-muted-foreground text-sm">
          {lines.length} items, {totalQty} units
          {lines.length > 0 ? ". Kept in this browser until ERP accepts the transfer." : ""}
        </p>
        <Button type="button" disabled={!canSend} onClick={() => setConfirmOpen(true)}>
          Send to ERP
        </Button>
      </div>

      <Dialog open={confirmOpen} onOpenChange={(open) => !isBusy && setConfirmOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Submit material transfer?</DialogTitle>
            <DialogDescription>
              {totalQty} units across {lines.length} items move from {source} to {target}. ERP
              submits the Stock Entry.
            </DialogDescription>
          </DialogHeader>
          <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto text-sm">
            {lines.map((line) => {
              const low = linesBelowMainAvailable(source, lines).some(
                (marked) => marked.itemCode === line.itemCode,
              );
              return (
                <li
                  key={line.itemCode}
                  className={cn(
                    "flex justify-between gap-3 rounded-md px-2 py-1",
                    low && "bg-amber-100 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100",
                  )}
                >
                  <span>
                    {line.itemCode}
                    {line.taxStatus ? (
                      <span className="text-muted-foreground"> · {line.taxStatus}</span>
                    ) : null}
                    {line.barcode ? <span className="text-muted-foreground"> · {line.barcode}</span> : null}
                    {low ? <span className="ml-2 font-medium text-amber-800 dark:text-amber-200">Below available</span> : null}
                  </span>
                  <span>
                    {line.qty}
                    {line.availableQty != null ? ` / ${line.availableQty}` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={isBusy}
              onClick={() => setConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button type="button" disabled={isBusy} onClick={() => void submit()}>
              {busyKey === "submit" ? (
                <>
                  <Loader2 className="animate-spin" aria-hidden />
                  Sending...
                </>
              ) : (
                "Send to ERP"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <MaterialTransferHistory scope="all" title="History" direction="store_to_shop" />
        </TabsContent>
        <TabsContent value="requests">
          <MaterialTransferRequestQueue />
        </TabsContent>
        <TabsContent value="returns" className="flex flex-col gap-4">
          <ShopReturnQueue />
          <MaterialTransferHistory scope="all" title="History" direction="shop_to_main" />
        </TabsContent>
      </Tabs>
    </div>
  );
}

type QueueRow = {
  id: string;
  sourceWarehouse: string;
  targetWarehouse: string;
  sourceWarehouse2?: string | null;
  targetWarehouse2?: string | null;
  status?: string;
  createdAt: string;
  sentQty: number;
  direction: string;
};

type QueueLine = {
  id: string;
  itemCode: string;
  itemName: string;
  barcode: string;
  postSlot?: string;
  sentQty: number;
  receivedQty: number;
};

type QueueTransfer = QueueRow & { lines: QueueLine[] };

function ShopReturnQueue() {
  const [rows, setRows] = useState<QueueRow[]>([]);
  const [open, setOpen] = useState<QueueTransfer | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<"load" | "count" | "confirm" | null>(null);
  const [scan, setScan] = useState("");
  const scanRef = useRef<HTMLInputElement>(null);
  const openRef = useRef(open);
  const busyKeyRef = useRef(busyKey);
  const scanQueueRef = useRef<string[]>([]);
  const scanRunningRef = useRef(false);
  const countPromise = useRef<Promise<void>>(Promise.resolve());
  openRef.current = open;
  busyKeyRef.current = busyKey;

  const load = useCallback(async () => {
    setBusyKey("load");
    try {
      const res = await fetch("/api/admin/store/material-transfer/history?scope=all&status=requested");
      const json = (await res.json()) as { transfers?: QueueRow[]; error?: string };
      if (!res.ok) throw new Error(json.error || "Could not load shop returns");
      setRows((json.transfers ?? []).filter((row) => row.direction === "shop_to_main"));
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Could not load shop returns");
    } finally {
      setBusyKey(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function openRow(id: string) {
    setBusyKey("load");
    try {
      const res = await fetch(`/api/admin/store/material-transfer/${id}`);
      const json = (await res.json()) as { transfer?: QueueTransfer; error?: string };
      if (!res.ok || !json.transfer) throw new Error(json.error || "Could not open the request");
      setOpen(json.transfer);
      openRef.current = json.transfer;
      setHighlightId(null);
      setScan("");
      queueMicrotask(() => scanRef.current?.focus());
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Could not open the request");
    } finally {
      setBusyKey(null);
    }
  }

  async function count(body: { code?: string; itemCode?: string; qty?: number }, highlight?: string) {
    const current = openRef.current;
    if (!current) return;
    setBusyKey("count");
    const run = (async () => {
      try {
        const res = await fetch(`/api/admin/store/material-transfer/${current.id}/count`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = (await res.json()) as { transfer?: QueueTransfer; error?: string };
        if (!res.ok || !json.transfer) throw new Error(json.error || "Could not update the count");
        const hitId =
          highlight ??
          (body.itemCode
            ? json.transfer.lines.find((line) => line.itemCode === body.itemCode)?.id
            : undefined);
        const lines = hitId
          ? [
              ...json.transfer.lines.filter((line) => line.id === hitId),
              ...json.transfer.lines.filter((line) => line.id !== hitId),
            ]
          : json.transfer.lines;
        const next = { ...json.transfer, lines };
        openRef.current = next;
        setOpen(next);
        if (hitId) setHighlightId(hitId);
      } catch (error) {
        playScanErrorSound();
        notify.error(error instanceof Error ? error.message : "Could not update the count");
      } finally {
        setBusyKey(null);
        scanRef.current?.focus();
      }
    })();
    countPromise.current = run;
    await run;
  }

  function enqueueCountScan(code: string) {
    const trimmed = code.trim();
    if (trimmed) scanQueueRef.current.push(trimmed);
    if (!openRef.current || busyKeyRef.current === "confirm") return;
    if (scanRunningRef.current || scanQueueRef.current.length === 0) return;
    scanRunningRef.current = true;
    void (async () => {
      try {
        while (scanQueueRef.current.length) {
          const next = scanQueueRef.current.shift();
          if (!next) continue;
          await countPromise.current;
          const current = openRef.current;
          if (!current) continue;
          const hit = findReceiptLine(current.lines, next);
          await count({ code: next }, hit?.id);
        }
      } finally {
        scanRunningRef.current = false;
        if (scanQueueRef.current.length) enqueueCountScan("");
      }
    })();
  }

  async function confirm() {
    if (!open) return;
    setBusyKey("confirm");
    try {
      const res = await fetch(`/api/admin/store/material-transfer/${open.id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lines: open.lines.map((line) => ({ itemCode: line.itemCode, qty: line.receivedQty })),
        }),
      });
      const json = (await res.json()) as {
        transfer?: { erpName?: string | null; erp2Name?: string | null };
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Could not confirm the shop return");
      const names = [json.transfer?.erpName, json.transfer?.erp2Name].filter(Boolean);
      notify.success(names.length > 0 ? `Submitted ${names.join(" and ")}` : "Shop return confirmed");
      setOpen(null);
      window.dispatchEvent(new Event("material-transfer-saved"));
      await load();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Could not confirm the shop return");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Shop returns</h2>
        <Button type="button" variant="outline" disabled={busyKey !== null} onClick={() => void load()}>
          {busyKey === "load" ? (
            <>
              <Loader2 className="animate-spin" aria-hidden />
              Loading...
            </>
          ) : (
            "Refresh"
          )}
        </Button>
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No shop returns waiting.</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" className="underline" onClick={() => void openRow(row.id)}>
                {row.sourceWarehouse}
                {row.sourceWarehouse2 ? ` · ${row.sourceWarehouse2}` : ""} → {row.targetWarehouse}
                {row.targetWarehouse2 ? ` · ${row.targetWarehouse2}` : ""} · {row.sentQty} sent
              </button>
            </li>
          ))}
        </ul>
      )}
      {open ? (
        <div className="flex flex-col gap-3 rounded-md border p-3">
          <p className="text-sm">
            Scan a barcode. Matching line count goes up by 1. No Add press. Confirm posts VAT items
            to ERP1
            {open.targetWarehouse ? ` (${open.targetWarehouse})` : ""} and other items to ERP2
            {open.targetWarehouse2 ? ` (${open.targetWarehouse2})` : ""}.
          </p>
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const code = (scanRef.current?.value || scan).trim();
              if (!code) return;
              setScan("");
              enqueueCountScan(code);
            }}
          >
            <Input
              ref={scanRef}
              value={scan}
              disabled={busyKey === "confirm"}
              onChange={(event) => {
                const value = event.target.value;
                setScan(value);
                const code = value.trim();
                const current = openRef.current;
                if (!current || code.length < 4) return;
                if (!findReceiptLine(current.lines, code)) return;
                setScan("");
                enqueueCountScan(code);
              }}
              placeholder="Scan barcode or type SKU"
              autoComplete="off"
              onFocus={unlockScanSound}
            />
            <Button type="submit" disabled={busyKey === "confirm" || !scan.trim()}>
              Add
            </Button>
          </form>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-1 pr-3">SKU</th>
                <th className="py-1 pr-3">ERP</th>
                <th className="py-1 pr-3">Barcode</th>
                <th className="py-1 pr-3">Sent</th>
                <th className="py-1">Received</th>
              </tr>
            </thead>
            <tbody>
              {open.lines.map((line) => (
                <tr
                  key={line.id}
                  className={cn(
                    "border-t",
                    highlightId === line.id &&
                      "bg-amber-100 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100",
                  )}
                >
                  <td className="py-1 pr-3">{line.itemCode}</td>
                  <td className="py-1 pr-3">
                    {line.postSlot === "erp1" ? "ERP1 Vat" : line.postSlot === "erp2" ? "ERP2" : "—"}
                  </td>
                  <td className="py-1 pr-3">{line.barcode || "—"}</td>
                  <td className="py-1 pr-3">{line.sentQty}</td>
                  <td className="py-1">
                    <Input
                      className="w-24"
                      inputMode="numeric"
                      value={String(line.receivedQty)}
                      aria-label={`Received qty for ${line.itemCode}`}
                      disabled={busyKey !== null}
                      onChange={(event) => {
                        const digits = event.target.value.replace(/\D/g, "");
                        if (!digits) return;
                        const qty = Number(digits);
                        setOpen((current) =>
                          current
                            ? {
                                ...current,
                                lines: current.lines.map((item) =>
                                  item.id === line.id ? { ...item, receivedQty: qty } : item,
                                ),
                              }
                            : current,
                        );
                      }}
                      onBlur={(event) => {
                        const qty = Number(event.target.value.replace(/\D/g, ""));
                        if (!Number.isInteger(qty)) return;
                        void count({ itemCode: line.itemCode, qty });
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(null)}>
              Close
            </Button>
            <Button type="button" disabled={busyKey !== null} onClick={() => void confirm()}>
              {busyKey === "confirm" ? (
                <>
                  <Loader2 className="animate-spin" aria-hidden />
                  Confirming...
                </>
              ) : (
                "Confirm for ERP"
              )}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
