"use client";

import { AlertTriangle, ArrowDown, ArrowUp, Check, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { formatAppIsoDateTime } from "@/lib/format-datetime";
import { notify } from "@/lib/notify";
import type { ShopStockLocationType, ShopStockWarehouseRole } from "@/lib/shop-stock-status/config";
import {
  locationInputOf,
  locationInputWithItem,
  SHOP_STOCK_LOCATION_TYPE_LABELS,
  SHOP_STOCK_LOCATIONS_NOTE,
  SHOP_STOCK_WAREHOUSE_ROLE_LABELS,
  SHOP_STOCK_WAREHOUSE_ROLE_TOOLTIPS,
  unmappedCount,
  validateLocationInput,
  type ShopStockLocationInput,
  type ShopStockLocationRecord,
  type ShopStockUnmapped,
  type ShopStockUnmappedItem,
} from "@/lib/shop-stock-status/location-rules";
import { cn } from "@/lib/utils";

const API = "/api/admin/store/shop-stock-status/locations";

type ErpWarehouseOption = { warehouse: string; erpnextInstanceId: string; erpLabel: string };
type RopColumnOption = { key: string; label: string };
type HistoryEntry = { id: string; at: string; by: string | null; action: string; summary: string };
type LocationsData = {
  locations: ShopStockLocationRecord[];
  ropColumns: RopColumnOption[];
  erpWarehouses: ErpWarehouseOption[] | null;
  exclusions: string[];
  history: HistoryEntry[];
};

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const norm = (v: string) => v.trim().toLowerCase();

async function send(url: string, method: string, body: unknown): Promise<unknown> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string; errors?: string[] };
  if (!res.ok) {
    const error = new Error(json.error || "Request failed") as Error & { errors?: string[] };
    error.errors = json.errors;
    throw error;
  }
  return json;
}

/**
 * "Not on any card" warning (people who can edit locations). Shown on the Dashboard and the
 * Locations tab; nothing when everything is mapped.
 */
export function ShopStockUnmappedBanner({
  unmapped,
  onAdd,
  onIgnore,
}: {
  unmapped: ShopStockUnmapped | null | undefined;
  onAdd: (item: ShopStockUnmappedItem) => void;
  /** Exclude a warehouse from the warning (Locations tab only). */
  onIgnore?: (warehouse: string) => void;
}) {
  const count = unmappedCount(unmapped);
  if (!unmapped || count === 0) return null;
  const notOnCard = unmapped.warehouses.length + unmapped.ropColumns.length;
  return (
    <div className="mb-4 rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="font-medium">
            {notOnCard > 0 ? `${notOnCard} ${notOnCard === 1 ? "location isn't" : "locations aren't"} on any card` : null}
            {notOnCard > 0 && unmapped.missing.length > 0 ? " · " : null}
            {unmapped.missing.length > 0
              ? `${unmapped.missing.length} warehouse${unmapped.missing.length === 1 ? "" : "s"} no longer in ERP`
              : null}
          </p>
          <ul className="space-y-1">
            {unmapped.warehouses.map((w) => (
              <li key={`w:${w.warehouse}`} className="flex flex-wrap items-center gap-2">
                <span>
                  {w.warehouse} <span className="text-muted-foreground">({fmt(w.stock)} in stock)</span>
                </span>
                <Button size="sm" variant="outline" className="h-7" onClick={() => onAdd({ kind: "warehouse", warehouse: w.warehouse })}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add to a location
                </Button>
                {onIgnore ? (
                  <Button size="sm" variant="ghost" className="h-7" onClick={() => onIgnore(w.warehouse)}>
                    Ignore
                  </Button>
                ) : null}
              </li>
            ))}
            {unmapped.ropColumns.map((c) => (
              <li key={`r:${c.key}`} className="flex flex-wrap items-center gap-2">
                <span>
                  ROP column {c.key}
                  {c.label ? ` – ${c.label}` : ""} <span className="text-muted-foreground">({fmt(c.rop)} ROP)</span>
                </span>
                <Button size="sm" variant="outline" className="h-7" onClick={() => onAdd({ kind: "rop", key: c.key })}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add to a location
                </Button>
              </li>
            ))}
            {unmapped.missing.map((m) => (
              <li key={`m:${m.location}:${m.warehouse}`}>
                {m.warehouse} <span className="text-muted-foreground">on {m.location} — ERP no longer returns it (renamed?)</span>
              </li>
            ))}
          </ul>
          {!unmapped.erpWarehousesChecked ? (
            <p className="text-xs text-muted-foreground">The ERP warehouse list could not be read, so renamed warehouses were not checked.</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Searchable single pick that adds to a list. */
function Picker<T>({
  label,
  options,
  optionKey,
  render,
  onPick,
  disabled,
  freeText,
}: {
  label: string;
  options: T[];
  optionKey: (o: T) => string;
  render: (o: T) => React.ReactNode;
  onPick: (value: string) => void;
  disabled?: boolean;
  /** Allow a typed value that is not in the list (ERP list unavailable). */
  freeText?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const shown = useMemo(() => {
    const q = norm(search);
    return (q ? options.filter((o) => norm(optionKey(o)).includes(q)) : options).slice(0, 200);
  }, [options, optionKey, search]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled}>
          <Plus className="mr-1 h-3.5 w-3.5" /> {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(520px,calc(100vw-2rem))] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search…" value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>
              {freeText && search.trim() ? (
                <button
                  type="button"
                  className="w-full px-2 py-1 text-left text-sm hover:underline"
                  onClick={() => {
                    onPick(search.trim());
                    setSearch("");
                    setOpen(false);
                  }}
                >
                  Add “{search.trim()}”
                </button>
              ) : (
                "Nothing found."
              )}
            </CommandEmpty>
            <CommandGroup>
              {shown.map((o) => (
                <CommandItem
                  key={optionKey(o)}
                  value={optionKey(o)}
                  onSelect={() => {
                    onPick(optionKey(o));
                    setSearch("");
                    setOpen(false);
                  }}
                >
                  {render(o)}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

type FormState = { id: string | null; input: ShopStockLocationInput };

function LocationForm({
  state,
  data,
  saving,
  serverErrors,
  onChange,
  onCancel,
  onSave,
  companyOnly,
}: {
  companyOnly: boolean;
  state: FormState;
  data: LocationsData;
  saving: boolean;
  serverErrors: string[];
  onChange: (input: ShopStockLocationInput) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const { input } = state;
  const others = data.locations.filter((l) => l.id !== state.id);
  const errors = validateLocationInput(input, others);
  const showErrors = serverErrors.length > 0 ? serverErrors : errors;

  const ownerOf = (warehouse: string) =>
    others.find((o) => o.warehouses.some((w) => w.role === "own" && norm(w.warehouse) === norm(warehouse)))?.name;
  const ropUserOf = (key: string) => others.find((o) => o.ropColumnKeys.some((k) => norm(k) === norm(key)))?.name;
  const erpLabelOf = (warehouse: string) =>
    data.erpWarehouses?.find((w) => norm(w.warehouse) === norm(warehouse))?.erpLabel ?? null;

  const setType = (type: ShopStockLocationType) => {
    const converted = type === "online" && input.warehouses.some((w) => w.role === "online_only");
    if (converted) {
      notify.info(
        `Online locations have no "${SHOP_STOCK_WAREHOUSE_ROLE_LABELS.online_only}" warehouses: they were set to "${SHOP_STOCK_WAREHOUSE_ROLE_LABELS.own}".`,
      );
    }
    onChange({
      ...input,
      type,
      warehouses: type === "online" ? input.warehouses.map((w) => ({ ...w, role: "own" as const })) : input.warehouses,
    });
  };
  const addWarehouse = (warehouse: string) => {
    if (input.warehouses.some((w) => norm(w.warehouse) === norm(warehouse))) return;
    onChange({ ...input, warehouses: [...input.warehouses, { warehouse, role: "own" }] });
  };
  const addRop = (key: string) => {
    if (input.ropColumnKeys.some((k) => norm(k) === norm(key))) return;
    onChange({ ...input, ropColumnKeys: [...input.ropColumnKeys, key] });
  };
  const ropLabel = (key: string) => data.ropColumns.find((c) => c.key === key)?.label;

  return (
    <Dialog open onOpenChange={(open) => (!open ? onCancel() : undefined)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{state.id ? `Edit ${input.name || "location"}` : "Add location"}</DialogTitle>
          <DialogDescription>{SHOP_STOCK_LOCATIONS_NOTE}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <div className={cn("grid gap-3", !companyOnly && "sm:grid-cols-[1fr_auto]")}>
            <label className="space-y-1">
              <span className="text-muted-foreground">Name</span>
              <Input value={input.name} maxLength={60} onChange={(e) => onChange({ ...input, name: e.target.value })} />
            </label>
            <div className={cn("space-y-1", companyOnly && "hidden")}>
              <span className="text-muted-foreground">Type</span>
              <div className="flex gap-1">
                {(["shop", "online"] as const).map((t) => (
                  <Button
                    key={t}
                    type="button"
                    size="sm"
                    variant={input.type === t ? "default" : "outline"}
                    onClick={() => setType(t)}
                  >
                    {SHOP_STOCK_LOCATION_TYPE_LABELS[t]}
                  </Button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Warehouses (live ERP stock)</span>
              <Picker
                label="Add warehouse"
                options={data.erpWarehouses ?? []}
                optionKey={(o) => o.warehouse}
                freeText={data.erpWarehouses === null}
                render={(o) => {
                  const owner = ownerOf(o.warehouse);
                  return (
                    <span className="flex w-full items-center justify-between gap-2">
                      <span>{o.warehouse}</span>
                      <span className="text-xs text-muted-foreground">
                        {o.erpLabel}
                        {owner ? ` · ${SHOP_STOCK_WAREHOUSE_ROLE_LABELS.own} on ${owner}` : ""}
                      </span>
                    </span>
                  );
                }}
                onPick={addWarehouse}
              />
            </div>
            {data.erpWarehouses === null ? (
              <p className="text-xs text-muted-foreground">The ERP warehouse list could not be read: type the exact ERP warehouse name.</p>
            ) : null}
            {input.warehouses.length === 0 ? (
              <p className="text-xs text-muted-foreground">No warehouses yet.</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {input.warehouses.map((w, i) => (
                  <li key={w.warehouse} className="flex flex-wrap items-center gap-2 px-2 py-1.5">
                    <span className="min-w-0 flex-1">
                      {w.warehouse}
                      <span className="ml-2 text-xs text-muted-foreground">{erpLabelOf(w.warehouse) ?? "not in the ERP list"}</span>
                    </span>
                    <TooltipProvider delayDuration={200}>
                      <div className={cn("flex gap-1", companyOnly && "hidden")}>
                        {(["own", "online_only"] as ShopStockWarehouseRole[]).map((role) => (
                          <Tooltip key={role}>
                            {/* The span keeps the tooltip working while the button is disabled. */}
                            <TooltipTrigger asChild>
                              <span tabIndex={-1}>
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-7"
                                  variant={w.role === role ? "default" : "outline"}
                                  disabled={role === "online_only" && input.type === "online"}
                                  aria-label={SHOP_STOCK_WAREHOUSE_ROLE_TOOLTIPS[role]}
                                  onClick={() =>
                                    onChange({
                                      ...input,
                                      warehouses: input.warehouses.map((x, j) => (j === i ? { ...x, role } : x)),
                                    })
                                  }
                                >
                                  {SHOP_STOCK_WAREHOUSE_ROLE_LABELS[role]}
                                </Button>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent className="max-w-xs">{SHOP_STOCK_WAREHOUSE_ROLE_TOOLTIPS[role]}</TooltipContent>
                          </Tooltip>
                        ))}
                      </div>
                    </TooltipProvider>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7"
                      aria-label={`Remove ${w.warehouse}`}
                      onClick={() => onChange({ ...input, warehouses: input.warehouses.filter((_, j) => j !== i) })}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">ROP column(s) (Settings → OSF columns)</span>
              <Picker
                label="Add ROP column"
                options={data.ropColumns}
                optionKey={(o) => o.key}
                render={(o) => {
                  const user = ropUserOf(o.key);
                  return (
                    <span className="flex w-full items-center justify-between gap-2">
                      <span>
                        {o.key} <span className="text-muted-foreground">– {o.label}</span>
                      </span>
                      {user ? <span className="text-xs text-muted-foreground">used by {user}</span> : null}
                    </span>
                  );
                }}
                onPick={addRop}
              />
            </div>
            {input.ropColumnKeys.length === 0 ? (
              <p className="text-xs text-muted-foreground">No ROP columns: the card shows stock but no ROP.</p>
            ) : (
              <div className="flex flex-wrap gap-1">
                {input.ropColumnKeys.map((key) => (
                  <span key={key} className="inline-flex items-center gap-1 rounded border px-2 py-0.5">
                    {key}
                    {ropLabel(key) ? <span className="text-xs text-muted-foreground">– {ropLabel(key)}</span> : null}
                    <button
                      type="button"
                      aria-label={`Remove ${key}`}
                      onClick={() => onChange({ ...input, ropColumnKeys: input.ropColumnKeys.filter((k) => k !== key) })}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {showErrors.length > 0 ? (
            <ul className="space-y-1 rounded-md border border-rose-500/40 bg-rose-500/10 p-2 text-rose-700 dark:text-rose-300">
              {showErrors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={onSave} disabled={saving || errors.length > 0}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** "Add to a location": a new location, or one of the existing ones. */
function AddItemChooser({
  item,
  locations,
  onChoose,
  onCancel,
}: {
  item: ShopStockUnmappedItem;
  locations: ShopStockLocationRecord[];
  onChoose: (location: ShopStockLocationRecord | null) => void;
  onCancel: () => void;
}) {
  const what = item.kind === "warehouse" ? `warehouse ${item.warehouse}` : `ROP column ${item.key}`;
  return (
    <Dialog open onOpenChange={(open) => (!open ? onCancel() : undefined)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add {what}</DialogTitle>
          <DialogDescription>Create a new location with it, or add it to an existing one.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] space-y-1 overflow-y-auto">
          <Button className="w-full justify-start" onClick={() => onChoose(null)}>
            <Plus className="mr-2 h-4 w-4" /> New location
          </Button>
          {locations.map((l) => (
            <Button key={l.id} variant="outline" className="w-full justify-between" onClick={() => onChoose(l)}>
              <span>{l.name}</span>
              <span className="text-xs text-muted-foreground">
                {SHOP_STOCK_LOCATION_TYPE_LABELS[l.type]}
                {l.active ? "" : " · off"}
              </span>
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Shop Stock Status → Locations: the cards (shops / online companies) — add, edit, reorder,
 * switch off — the excluded warehouses and the latest changes.
 */
export function ShopStockLocationsManager({
  unmapped,
  onChanged,
  pendingItem,
  onPendingHandled,
  companyOnly = false,
}: {
  /** Vault OS: every card is a company (stored as an "online" location). */
  companyOnly?: boolean;
  unmapped: ShopStockUnmapped | null | undefined;
  /** After a change: reload the screen's data so the dashboard, tables and warning update. */
  onChanged: () => void;
  /** "Add to a location" clicked on the Dashboard banner. */
  pendingItem: ShopStockUnmappedItem | null;
  onPendingHandled: () => void;
}) {
  const [data, setData] = useState<LocationsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [chooser, setChooser] = useState<ShopStockUnmappedItem | null>(null);
  const [confirmOff, setConfirmOff] = useState<ShopStockLocationRecord | null>(null);
  const [newExclusion, setNewExclusion] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(API);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Failed to load locations");
      setData(body as LocationsData);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Failed to load locations");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (pendingItem) {
      setChooser(pendingItem);
      onPendingHandled();
    }
  }, [pendingItem, onPendingHandled]);

  const afterChange = async (message: string) => {
    notify.success(message);
    await load();
    onChanged();
  };

  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true);
    try {
      await action();
      await afterChange(message);
      return true;
    } catch (error) {
      const errs = (error as { errors?: string[] }).errors;
      if (errs?.length) setServerErrors(errs);
      notify.error(error instanceof Error ? error.message : "Failed");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!form) return;
    setServerErrors([]);
    const ok = await run(
      () => (form.id ? send(`${API}/${form.id}`, "PATCH", form.input) : send(API, "POST", form.input)),
      form.id ? `${form.input.name} saved.` : `${form.input.name} added.`,
    );
    if (ok) setForm(null);
  };

  const sections = useMemo(() => {
    const list = data?.locations ?? [];
    const types: ShopStockLocationType[] = ["shop", "online"];
    return types
      .map((type) => ({ type, rows: list.filter((l) => l.type === type) }))
      // A company-only deployment still shows a leftover shop card, so it can be switched off.
      .filter((s) => !companyOnly || s.type === "online" || s.rows.length > 0);
  }, [data, companyOnly]);

  const move = (type: ShopStockLocationType, index: number, delta: -1 | 1) => {
    const rows = [...sections.find((s) => s.type === type)!.rows];
    const j = index + delta;
    if (j < 0 || j >= rows.length) return;
    [rows[index], rows[j]] = [rows[j], rows[index]];
    const ids = sections.flatMap((s) => (s.type === type ? rows : s.rows)).map((l) => l.id);
    void run(() => send(`${API}/reorder`, "POST", { ids }), "Order saved.");
  };

  const setActive = (location: ShopStockLocationRecord, active: boolean) =>
    run(
      () => send(`${API}/${location.id}`, "PATCH", { active }),
      `${location.name} switched ${active ? "on" : "off"}.`,
    );

  const ignoreWarehouse = (warehouse: string) =>
    void run(() => send(`${API}/exclusions`, "POST", { pattern: warehouse }), `${warehouse} excluded from the warning.`);

  if (!data) {
    return (
      <div className="flex h-48 items-center justify-center">
        {loading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : <span className="text-sm text-muted-foreground">No data.</span>}
      </div>
    );
  }

  return (
    <div className={cn("space-y-6", (loading || busy) && "opacity-70")}>
      <ShopStockUnmappedBanner unmapped={unmapped} onAdd={setChooser} onIgnore={ignoreWarehouse} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{SHOP_STOCK_LOCATIONS_NOTE}</p>
        <Button
          size="sm"
          onClick={() => {
            setServerErrors([]);
            const input = locationInputOf();
            setForm({ id: null, input: companyOnly ? { ...input, type: "online" } : input });
          }}
          disabled={busy}
        >
          <Plus className="mr-2 h-4 w-4" /> Add location
        </Button>
      </div>

      {sections.map(({ type, rows }) => (
        <div key={type} className="space-y-2">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            {type === "shop" ? "Shops" : companyOnly ? "Companies" : "Online"} — card order
          </h3>
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[84px]">Order</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Warehouses</TableHead>
                  <TableHead>ROP column(s)</TableHead>
                  <TableHead className="w-[90px]">Active</TableHead>
                  <TableHead className="w-[60px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-sm text-muted-foreground">
                      None.
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((l, i) => (
                    <TableRow key={l.id} className={cn(!l.active && "opacity-60")}>
                      <TableCell>
                        <div className="flex gap-1">
                          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Move up" disabled={busy || i === 0} onClick={() => move(type, i, -1)}>
                            <ArrowUp className="h-4 w-4" />
                          </Button>
                          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Move down" disabled={busy || i === rows.length - 1} onClick={() => move(type, i, 1)}>
                            <ArrowDown className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                      <TableCell className="font-medium">{l.name}</TableCell>
                      <TableCell>
                        {companyOnly && l.type === "online" ? "Company" : SHOP_STOCK_LOCATION_TYPE_LABELS[l.type]}
                      </TableCell>
                      <TableCell className="text-xs">
                        {l.warehouses.map((w) => (
                          <div key={w.warehouse}>
                            {w.warehouse}
                            {w.role === "online_only" ? (
                              <span className="ml-1 text-muted-foreground" title={SHOP_STOCK_WAREHOUSE_ROLE_TOOLTIPS.online_only}>
                                ({SHOP_STOCK_WAREHOUSE_ROLE_LABELS.online_only})
                              </span>
                            ) : null}
                          </div>
                        ))}
                      </TableCell>
                      <TableCell className="text-xs">{l.ropColumnKeys.join(", ") || "—"}</TableCell>
                      <TableCell>
                        <Switch
                          checked={l.active}
                          disabled={busy}
                          onCheckedChange={(on) => (on ? void setActive(l, true) : setConfirmOff(l))}
                          aria-label={`${l.name} active`}
                        />
                      </TableCell>
                      <TableCell>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          aria-label={`Edit ${l.name}`}
                          disabled={busy}
                          onClick={() => {
                            setServerErrors([]);
                            setForm({ id: l.id, input: locationInputOf(l) });
                          }}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </div>
      ))}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-2">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Excluded warehouses</h3>
          <p className="text-xs text-muted-foreground">
            Not part of any card and left out of the warning (e.g. Stores). A name, or a prefix ending in * (“Stores - *”).
          </p>
          <ul className="divide-y rounded-md border text-sm">
            {data.exclusions.length === 0 ? <li className="px-2 py-1.5 text-muted-foreground">None.</li> : null}
            {data.exclusions.map((p) => (
              <li key={p} className="flex items-center justify-between gap-2 px-2 py-1">
                <span>{p}</span>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7"
                  aria-label={`Remove ${p}`}
                  disabled={busy}
                  onClick={() => void run(() => send(`${API}/exclusions`, "DELETE", { pattern: p }), `${p} removed.`)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const pattern = newExclusion.trim();
              if (!pattern) return;
              void run(() => send(`${API}/exclusions`, "POST", { pattern }), `${pattern} excluded.`).then((ok) => {
                if (ok) setNewExclusion("");
              });
            }}
          >
            <Input value={newExclusion} onChange={(e) => setNewExclusion(e.target.value)} placeholder="e.g. Stores - *" />
            <Button type="submit" variant="outline" disabled={busy || !newExclusion.trim()}>
              Add
            </Button>
          </form>
        </div>

        <div className="space-y-2">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Recent changes</h3>
          <ul className="max-h-80 divide-y overflow-y-auto rounded-md border text-sm">
            {data.history.length === 0 ? <li className="px-2 py-1.5 text-muted-foreground">No changes yet.</li> : null}
            {data.history.map((h) => (
              <li key={h.id} className="px-2 py-1.5">
                <div className="text-xs text-muted-foreground">
                  {formatAppIsoDateTime(h.at)} · {h.by ?? "System"}
                </div>
                <div>{h.summary}</div>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Full history (with old and new values): Audit → Shop Stock Status locations.</p>
        </div>
      </div>

      {form ? (
        <LocationForm
          companyOnly={companyOnly}
          state={form}
          data={data}
          saving={busy}
          serverErrors={serverErrors}
          onChange={(input) => {
            setServerErrors([]);
            setForm({ ...form, input });
          }}
          onCancel={() => setForm(null)}
          onSave={() => void save()}
        />
      ) : null}

      {chooser ? (
        <AddItemChooser
          item={chooser}
          locations={data.locations}
          onCancel={() => setChooser(null)}
          onChoose={(location) => {
            setServerErrors([]);
            setForm({ id: location?.id ?? null, input: locationInputWithItem(chooser, location ?? undefined) });
            setChooser(null);
          }}
        />
      ) : null}

      <AlertDialog open={!!confirmOff} onOpenChange={(open) => (!open ? setConfirmOff(null) : undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Switch {confirmOff?.name} off?</AlertDialogTitle>
            <AlertDialogDescription>
              It disappears from the dashboard, the tables, the exports and the Stock Health mail. Nothing is deleted:
              switch it back on at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmOff) void setActive(confirmOff, false);
                setConfirmOff(null);
              }}
            >
              Switch off
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
