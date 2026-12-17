"use client";
import { priceUpdateId } from "@/lib/price-updates/identifier";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Loader2, Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { canOpenPriceUpdateStickerBatch, priceUpdateRequestsForView, priceUpdateStickerBatchHref, priceUpdateViewTabs, type PriceUpdateTeamView } from "@/lib/price-updates/views";
import { ZodError } from "zod";
import { priceUpdateValidation } from "@/lib/price-updates/validation";
import { PRICE_LISTS, PRICE_LIST_LABELS, setSharedPrice, sharedDraftPrices, allPricesVerified, taskComplete, draftSchema, type PriceUpdateAction, type PriceUpdateDraft, type PriceUpdateErpSlot } from "@/lib/price-updates/shared";
import type { PriceUpdatePageData, PriceUpdateView, PriceUpdateTaskView } from "@/lib/price-updates/types";
import type { previewPriceUpdate } from "@/lib/price-updates/erp";
type Preview = Awaited<ReturnType<typeof previewPriceUpdate>>;
type CatalogItem = { sku: string; productTitle: string | null };
type DraftItemForm = PriceUpdateDraft["items"][number] & { erpSlots: PriceUpdateErpSlot[] };
type DraftForm = Omit<PriceUpdateDraft, "items"> & { items: DraftItemForm[] };
const root = "/api/admin/purchasing/price-updates";
const box = "rounded-xl border border-border bg-card p-4";
const select = "rounded-md border border-input bg-background px-3 py-2 text-sm";
const money = (v: number | string | null) => v === null ? "—" : Number(v).toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
class FormValidationError extends Error {
    constructor(message: string, readonly fieldErrors: Record<string, string>) { super(message); }
}
async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    const r = await fetch(`${root}${path}`, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), cache: "no-store" });
    const data = await r.json();
    if (!r.ok && data.fieldErrors)
        throw new FormValidationError(data.error, data.fieldErrors);
    if (!r.ok)
        throw new Error(data.error || "Request failed");
    return data;
}
function newItem(): DraftItemForm {
    return { sku: "", itemName: "", erpSlots: ["erp1", "erp2"], prices: (["erp1", "erp2"] as const).flatMap(slot => PRICE_LISTS.map(priceList => ({ slot, priceList, rate: 0 }))) };
}
export function PriceUpdatesClient({ initialData }: {
    initialData?: PriceUpdatePageData;
}) {
    const [data, setData] = useState<PriceUpdatePageData | null>(initialData ?? null);
    const [error, setError] = useState("");
    const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState("");
    const [selected, setSelected] = useState("");
    const [view, setView] = useState<PriceUpdateTeamView>("admin");
    const [search, setSearch] = useState("");
    const [status, setStatus] = useState("OPEN");
    const [outlet, setOutlet] = useState("");
    const [from, setFrom] = useState("");
    const [to, setTo] = useState("");
    const [draft, setDraft] = useState<DraftForm | null>(null);
    const [draftId, setDraftId] = useState<string | undefined>();
    const [preview, setPreview] = useState<Preview | null>(null);
    const [catalog, setCatalog] = useState<{ index: number; items: CatalogItem[] } | null>(null);
    const load = useCallback(async () => { const result = await api<PriceUpdatePageData>(""); setData(result); setError(""); return result; }, []);
    useEffect(() => { if (!initialData)
        void load().catch(e => setError(e.message)); }, [load, initialData]);
    async function run(label: string, task: () => Promise<void>) {
        if (busy)
            return;
        setBusy(label);
        setError("");
        try {
            await task();
        }
        catch (e) {
            const validation = e instanceof ZodError ? priceUpdateValidation(e) : e instanceof FormValidationError ? { error: e.message, fieldErrors: e.fieldErrors } : null;
            if (validation) setFieldErrors(validation.fieldErrors);
            const message = validation?.error ?? (e instanceof Error ? e.message : "Operation failed");
            setError(message);
            toast.error(message);
        }
        finally {
            setBusy("");
        }
    }
    async function act(id: string, action: PriceUpdateAction) {
        let result: {
            revisionId?: string;
            cancelledId?: string;
            cancellationActivity?: PriceUpdateView["activities"][number];
        };
        try {
            result = await api<{
                revisionId?: string;
                cancelledId?: string;
                cancellationActivity?: PriceUpdateView["activities"][number];
            }>(`/${id}`, "POST", action);
        }
        catch (error) {
            await load();
            throw error;
        }
        if (result.cancelledId === id && result.cancellationActivity) {
            const activity = result.cancellationActivity;
            setData(previous => previous ? { ...previous, requests: previous.requests.map(request => request.id === id ? {
                ...request, status: "CANCELLED", activities: [...request.activities.filter(entry => entry.id !== activity.id), activity],
            } : request) } : previous);
            toast.success("Request cancelled");
            return;
        }
        const refreshed = await load();
        if (result.revisionId) {
            const revision = refreshed.requests.find(r => r.id === result.revisionId);
            if (revision)
                edit(revision);
        }
    }
    function edit(r: PriceUpdateView) {
        setCatalog(null);
        setFieldErrors({}); setError("");
        setDraftId(r.id);
        setPreview(null);
        setDraft({ title: r.title, reason: r.reason, outletIds: r.outletIds, items: r.items.map(i => ({ sku: i.sku, itemName: i.itemName, erpSlots: [...new Set(i.prices.map(p => p.slot))], prices: sharedDraftPrices(i.prices.map(p => ({ slot: p.slot, priceList: p.priceList, rate: Number(p.rate) }))) })) });
    }
    function changeDraft(next: DraftForm) {
        setDraft(next); setPreview(null);
        if (Object.keys(fieldErrors).length) {
            const parsed = draftSchema.safeParse(next);
            setFieldErrors(parsed.success ? {} : priceUpdateValidation(parsed.error).fieldErrors);
            if (parsed.success) setError("");
        }
    }
    const fieldProps = (path: string) => ({ "aria-invalid": Boolean(fieldErrors[path]), "aria-describedby": fieldErrors[path] ? `price-update-${path}-error` : undefined });
    const fieldError = (path: string) => fieldErrors[path] ? <span id={`price-update-${path}-error`} className="mt-1 block text-sm text-destructive">{fieldErrors[path]}</span> : null;
    function changeItem(index: number, next: DraftItemForm) { if (draft)
        changeDraft({ ...draft, items: draft.items.map((i, n) => n === index ? next : i) }); }
    function selectCatalogItem(index: number, item: CatalogItem) {
        if (!draft) return;
        if (draft.items.some((row, n) => n !== index && row.sku.toLowerCase() === item.sku.toLowerCase()))
            throw new Error(`${item.sku} is already in this request`);
        if (!item.productTitle?.trim()) throw new Error(`No item name is available for ${item.sku}`);
        changeItem(index, { ...draft.items[index], sku: item.sku, itemName: item.productTitle });
        setCatalog(null);
    }
    function lookupItem(index: number) {
        const query = draft?.items[index].sku.trim();
        if (!query) return;
        void run(`Finding item ${index + 1}`, async () => {
            setCatalog(null);
            const result = await api<{ item: CatalogItem | null; items: CatalogItem[] }>(`/items?q=${encodeURIComponent(query)}`);
            if (result.item) selectCatalogItem(index, result.item);
            else if (result.items.length) setCatalog({ index, items: result.items });
            else throw new Error("No item found. Search by SKU, barcode or item name.");
        });
    }
    const tabs = priceUpdateViewTabs(data?.permissions ?? { manage: false, purchasing: false, stores: false, complete: false });
    const activeView = tabs.find(tab => tab.view === view)?.view ?? tabs[0].view;
    const viewRequests = priceUpdateRequestsForView(data?.requests ?? [], activeView, data?.assignedOutletIds ?? [], Boolean(data?.permissions.read || data?.adminMerchantView));
    const viewOutlets = data?.outlets.filter(o => activeView !== "merchant" || data.permissions.read || data.adminMerchantView || data.assignedOutletIds.includes(o.id)) ?? [];
    const current = viewRequests.find(r => r.id === selected);
    const visible = viewRequests.filter(r => (status === "ALL" || status === "OPEN" ? status === "ALL" || ["DRAFT", "ACTIVE"].includes(r.status) : r.status === status) &&
        (!from || r.createdAt.slice(0, 10) >= from) && (!to || r.createdAt.slice(0, 10) <= to) &&
        (!outlet || r.outletIds.includes(outlet)) &&
        `${priceUpdateId(r.requestNumber)} ${r.title} ${r.reason} ${r.items.map(i => `${i.sku} ${i.itemName}`).join(" ")}`.toLowerCase().includes(search.toLowerCase()));
    if (!data)
        return <div className={box}>{error ? <><p role="alert">{error}</p><Button onClick={() => void run("Loading", async () => { await load(); })}>Retry</Button></> : <p className="flex items-center gap-2"><Loader2 className="animate-spin"/> Loading Price Updates…</p>}</div>;
    return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-semibold">Price Updates</h1><p className="text-sm text-muted-foreground">ERP prices, store sticker batches and outlet completion in one request.</p></div><div className="flex gap-2">
      <Button variant="outline" disabled={!!busy} onClick={() => void run("Refreshing", async () => { await load(); })}><RefreshCw /> Refresh</Button>
      {activeView === "admin" && (data.permissions.manage || data.permissions.create) && <Button disabled={!!busy} onClick={() => { setCatalog(null); setFieldErrors({}); setError(""); setDraftId(undefined); setDraft({ title: "", reason: "", outletIds: data.outlets.map(o => o.id), items: [newItem()] }); setPreview(null); }}><Plus /> New price update</Button>}
    </div></div>
    <Tabs value={activeView} onValueChange={value => {
        const next = tabs.find(tab => tab.view === value);
        if (!next || busy) return;
        setView(next.view); setSelected(""); setOutlet(""); setStatus("OPEN");
    }}>
      <TabsList className="h-auto w-full justify-start gap-1" aria-label="Price Updates team views">
        {tabs.map(tab => <TabsTrigger key={tab.view} value={tab.view} disabled={!!busy} className="flex-col items-start px-4 py-3"><span>{tab.label}</span><span className="text-xs font-normal">{tab.description}</span></TabsTrigger>)}
      </TabsList>
      <TabsContent value={activeView} className="space-y-5">
    {busy && <p role="status" className="flex items-center gap-2 text-sm"><Loader2 size={16} className="animate-spin"/>{busy}…</p>}
    {error && <p role="alert" className="rounded-md border border-destructive p-3 text-destructive">{error}</p>}
    {activeView === "admin" && (data.permissions.manage || data.permissions.create) && draft && <section className={`${box} space-y-4`} aria-label="Price update draft">
      <h2 className="text-lg font-semibold">{draftId ? "Edit draft" : "New request"}</h2>{fieldError("form")}{fieldError("items")}
      <fieldset disabled={!!busy} className="space-y-4 disabled:opacity-70">
        <label className="block">Title<Input {...fieldProps("title")} value={draft.title} onChange={e => changeDraft({ ...draft, title: e.target.value })} maxLength={120}/>{fieldError("title")}</label>
        <label className="block">Reason<textarea {...fieldProps("reason")} className={`${select} block w-full`} value={draft.reason} onChange={e => changeDraft({ ...draft, reason: e.target.value })} maxLength={2000}/>{fieldError("reason")}</label>
        <div><div className="mb-2 flex flex-wrap items-center gap-3"><strong>Affected outlets ({draft.outletIds.length})</strong><Button size="sm" variant="outline" onClick={() => changeDraft({ ...draft, outletIds: data.outlets.map(o => o.id) })}>Select all</Button><Button size="sm" variant="ghost" onClick={() => changeDraft({ ...draft, outletIds: [] })}>Clear</Button></div>
          <div className="flex flex-wrap gap-4">{data.outlets.map(o => <label key={o.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.outletIds.includes(o.id)} onChange={e => changeDraft({ ...draft, outletIds: e.target.checked ? [...draft.outletIds, o.id] : draft.outletIds.filter(id => id !== o.id) })}/>{o.name}</label>)}</div>{fieldError("outletIds")}
        </div>
        <p className="text-sm text-muted-foreground">Search each item by SKU, barcode or item name, then select a match to fill in its details.</p>
        {draft.items.map((item, index) => <div className="space-y-3 rounded-lg border p-3" key={index}>
          <div className="grid gap-3 md:grid-cols-2"><div><label htmlFor={`price-update-sku-${index}`}>SKU</label><div className="flex gap-2"><Input id={`price-update-sku-${index}`} {...fieldProps(`items.${index}.sku`)} value={item.sku} placeholder="SKU, barcode or item name" maxLength={120} onChange={e => { setCatalog(null); changeItem(index, { ...item, sku: e.target.value, itemName: "" }); }} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); lookupItem(index); } }}/><Button type="button" variant="outline" disabled={!!busy || !item.sku.trim()} onClick={() => lookupItem(index)}>{busy === `Finding item ${index + 1}` ? <><Loader2 className="animate-spin" aria-hidden/> Finding…</> : "Find item"}</Button></div>{fieldError(`items.${index}.sku`)}</div><label>Item name<Input {...fieldProps(`items.${index}.itemName`)} value={item.itemName} readOnly placeholder="Filled from the selected item"/>{fieldError(`items.${index}.itemName`)}</label></div>{fieldError(`items.${index}.prices`)}
          {catalog?.index === index && <div className="max-h-48 overflow-y-auto rounded border" aria-label="Matching items">{catalog.items.map(match => <button type="button" className="block w-full p-2 text-left text-sm hover:bg-muted focus-visible:bg-muted" key={match.sku} onClick={() => void run("Selecting item", async () => selectCatalogItem(index, match))}>{match.sku} — {match.productTitle}</button>)}</div>}
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`ERP targets for item ${index + 1}`}><span className="text-sm font-medium">Update in</span>{(["erp1", "erp2"] as const).map(slot => <Button key={slot} type="button" size="sm" variant={item.erpSlots.includes(slot) ? "default" : "outline"} aria-pressed={item.erpSlots.includes(slot)} disabled={!!busy || (item.erpSlots.length === 1 && item.erpSlots.includes(slot))} onClick={() => {
            const erpSlots = item.erpSlots.includes(slot) ? item.erpSlots.filter(value => value !== slot) : [...item.erpSlots, slot];
            changeItem(index, { ...item, erpSlots, prices: sharedDraftPrices(item.prices, erpSlots) });
          }}>{slot.toUpperCase()}</Button>)}<span className="text-xs text-muted-foreground">Select one or both ERPs.</span></div>
          <div className="grid gap-3 md:grid-cols-2">{PRICE_LISTS.map(priceList => {
                    const p = item.prices.find(p => p.priceList === priceList);
                    const ratePath = `items.${index}.prices.${item.prices.indexOf(p!)}.rate`;
                    return <div key={priceList} className="rounded border p-2"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!p} onChange={e => changeItem(index, { ...item, prices: setSharedPrice(item.prices, priceList, e.target.checked ? 0 : null, item.erpSlots) })}/>{PRICE_LIST_LABELS[priceList]}</label>{p && <><Input {...fieldProps(ratePath)} aria-label={`${PRICE_LIST_LABELS[priceList]} new price`} className="mt-2" type="number" min="0.01" step="0.01" value={p.rate || ""} onChange={e => changeItem(index, { ...item, prices: setSharedPrice(item.prices, priceList, Number(e.target.value), item.erpSlots) })}/>{fieldError(ratePath)}</>}</div>;
                })}</div>
          <Button variant="ghost" size="sm" disabled={draft.items.length === 1} onClick={() => { setCatalog(null); changeDraft({ ...draft, items: draft.items.filter((_, n) => n !== index) }); }}>Remove item</Button>
        </div>)}
        <Button variant="outline" onClick={() => changeDraft({ ...draft, items: [...draft.items, newItem()] })}><Plus /> Add item</Button>
        <p className="text-sm text-muted-foreground">Prices are in LKR. Each selected price updates only the chosen ERPs for that item. Selected outlets must have their applicable price lists. Preview checks live prices, stock units and warehouse mappings before submission.</p>
        <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => void run("Checking live prices and stock", async () => { const result = await api<{
            items: Preview;
        }>("/preview", "POST", draftSchema.parse(draft)); setPreview(result.items); })}>{busy === "Checking live prices and stock" ? <><Loader2 className="animate-spin"/> Checking…</> : "Preview prices and stock"}</Button>
          <Button onClick={() => void run("Saving draft", async () => { const result = await api<{
            id: string;
        }>(draftId ? `/${draftId}` : "", draftId ? "PATCH" : "POST", draftSchema.parse(draft)); setDraft(null); setSelected(result.id); setStatus("OPEN"); await load(); toast.success("Draft saved"); })}>{busy === "Saving draft" ? <><Loader2 className="animate-spin"/> Saving…</> : "Save draft"}</Button><Button variant="ghost" onClick={() => setDraft(null)}>Close</Button></div>
      </fieldset>
      {preview && <div className="space-y-3">{preview.map(i => <div key={i.sku}><strong>{i.sku}</strong><div className="text-sm">{i.prices.map(p => <p key={`${p.slot}${p.priceList}`} className={p.error ? "text-destructive" : ""}>{p.slot.toUpperCase()} / {p.priceList}: {money(p.oldRate)} → {money(p.rate)} {p.error}</p>)}</div><div className="mt-2 grid gap-2 sm:grid-cols-3">{i.tasks.map(t => <div className="rounded border p-2 text-sm" key={t.outletId}>{t.outletName}: {t.error ? <span className="text-destructive">{t.error}</span> : `${t.stock} in stock · ${t.priceList}`}</div>)}</div></div>)}</div>}
    </section>}
    <div className="flex flex-wrap gap-2"><Input className="max-w-sm" aria-label="Search requests" placeholder="Search title, SKU or item" value={search} onChange={e => setSearch(e.target.value)}/><select className={select} aria-label="Status" value={status} onChange={e => setStatus(e.target.value)}>{["OPEN", "ALL", ...(activeView === "admin" || activeView === "overview" ? ["DRAFT"] : []), "ACTIVE", "COMPLETED", "CANCELLED", "SUPERSEDED"].map(s => <option key={s}>{s}</option>)}</select><select className={select} aria-label="Outlet" value={outlet} onChange={e => setOutlet(e.target.value)}><option value="">All outlets</option>{viewOutlets.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></div>
    <div className="flex gap-3"><label className="text-sm">Created from<Input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label><label className="text-sm">Created to<Input type="date" value={to} onChange={e => setTo(e.target.value)}/></label></div>
    <div className="grid gap-3 md:grid-cols-2">{visible.map(r => <button type="button" key={r.id} className={`${box} text-left ${selected === r.id ? "border-primary" : ""}`} onClick={() => setSelected(r.id)}><span className="text-xs text-muted-foreground">{r.status} · {new Date(r.createdAt).toLocaleDateString()}</span><strong className="mt-1 block">{r.title}</strong><p className="text-sm">{r.items.length} item(s) · {r.items.flatMap(i => i.tasks).filter(t => taskComplete(t.status)).length}/{r.items.flatMap(i => i.tasks).length} outlet tasks complete</p><span className="text-xs text-muted-foreground">Created by {r.createdByName}</span></button>)}</div>
    {!visible.length && <p className={box}>No price updates match these filters.</p>}
    {current && <RequestDetails key={`${activeView}:${current.id}`} request={current} view={activeView} data={data} busy={busy} edit={edit} run={run} act={act}/>}
      </TabsContent>
    </Tabs>
  </div>;
}
function RequestDetails({ request: r, view, data, busy, edit, run, act }: {
    request: PriceUpdateView;
    view: PriceUpdateTeamView;
    data: PriceUpdatePageData;
    busy: string;
    edit: (r: PriceUpdateView) => void;
    run: (label: string, task: () => Promise<void>) => Promise<void>;
    act: (id: string, action: PriceUpdateAction) => Promise<void>;
}) {
    const [note, setNote] = useState("");
    const [chosen, setChosen] = useState<string[]>([]);
    const prices = r.items.flatMap(i => i.prices);
    const active = r.status === "ACTIVE";
    const verified = allPricesVerified(data.requests.find(request => request.id === r.id)?.items ?? []);
    const canAdmin = view === "admin" && (Boolean(data.adminMerchantView) || data.permissions.manage);
    const canCreate = view === "admin" && (data.permissions.create || data.permissions.manage);
    const canPurchase = view === "purchasing" && (Boolean(data.adminMerchantView) || data.permissions.purchasing);
    const perform = (action: PriceUpdateAction) => void run(action.action.replaceAll("_", " "), () => act(r.id, action));
    return <section className={`${box} space-y-4`} aria-label="Request details">
    <div><h2 className="text-xl font-semibold">{r.title} <span className="text-sm text-muted-foreground">{r.status}</span></h2><p>{r.reason}</p><p className="mt-1 text-xs text-muted-foreground">Price Update ID: {priceUpdateId(r.requestNumber)}</p></div>
    <div className="flex flex-wrap gap-2">{canCreate && r.status === "DRAFT" && <><Button disabled={!!busy} variant="outline" onClick={() => edit(r)}>Edit draft</Button><Button disabled={!!busy} onClick={() => perform({ action: "submit", note: "" })}>{busy === "submit" ? <><Loader2 className="animate-spin"/> Submitting…</> : "Submit request and notify recipients"}</Button></>}
      {(canAdmin || canCreate || data.permissions.read) && <><span className="self-center text-sm">Email: {r.emailStatus}</span>{(canAdmin || canCreate) && active && r.emailStatus !== "SENT" && <Button disabled={!!busy} variant="outline" onClick={() => perform({ action: "email", note: "" })}>Retry email</Button>}</>}
    </div>{(canAdmin || data.permissions.read) && r.emailError && <p className="text-destructive">{r.emailError}</p>}
    {(view === "admin" || view === "purchasing" || view === "overview") && <><h3 className="font-semibold">Purchasing · ERP price updates</h3>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b text-muted-foreground"><tr><th className="p-2">SKU</th><th>ERP / Price list</th><th>Old price</th><th>New price</th><th>Status</th><th>Action</th></tr></thead><tbody>{r.items.flatMap(i => i.prices.map(p => <tr key={p.id} className="border-b"><td className="p-2">{active && canPurchase && p.status !== "UPDATED" && <input aria-label={`Select ${i.sku} ${p.slot} ${p.priceList}`} className="mr-2" type="checkbox" disabled={!!busy} checked={chosen.includes(p.id)} onChange={e => setChosen(e.target.checked ? [...chosen, p.id] : chosen.filter(id => id !== p.id))}/>}{i.sku}</td><td>{p.slot.toUpperCase()} / {p.priceList}</td><td>{money(p.oldRate)}</td><td>{money(p.rate)}</td><td className="max-w-xs py-2">{p.status}{p.error && <p className="text-destructive">{p.error}</p>}</td><td>{active && canPurchase && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => perform({ action: "prices", priceId: p.id, note: "" })}>{p.status === "UPDATED" ? "Reapply price" : p.status === "FAILED" ? "Retry" : "Update price"}</Button>}</td></tr>))}</tbody></table></div>
    {active && canPurchase && <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={!!busy} onClick={() => setChosen(prices.filter(p => p.status !== "UPDATED").map(p => p.id))}>Select pending prices</Button><Button disabled={!!busy || !chosen.some(id => prices.some(p => p.id === id && p.status !== "UPDATED"))} onClick={() => void run("Updating selected prices individually", async () => { for (const p of prices.filter(p => chosen.includes(p.id) && p.status !== "UPDATED"))
        await act(r.id, { action: "prices", priceId: p.id, note: "" }); setChosen([]); })}>{busy === "Updating selected prices individually" ? <><Loader2 className="animate-spin"/> Updating…</> : "Update selected prices"}</Button></div>}
    </>}
    {active && <p className="text-sm text-muted-foreground">{verified ? "ERP prices verified. Merchants create supplier-specific sticker batches; Stores prints and sends them." : "Purchasing must verify all requested prices before stickers can be issued."}</p>}
    {view !== "purchasing" && r.items.map(i => <div className="space-y-3" key={i.id}><h3 className="font-semibold">{i.sku} · {i.itemName}</h3>{i.tasks.map(t => <OutletTask key={t.id} task={t} requestId={r.id} view={view} active={active} verified={verified} data={data} busy={busy} perform={perform}/>)}</div>)}
    {canAdmin && ["DRAFT", "ACTIVE"].includes(r.status) && <div className="space-y-2 rounded border p-3"><label className="block text-sm">Reason for cancellation or revision<Input value={note} onChange={e => setNote(e.target.value)} disabled={!!busy}/></label><div className="flex gap-2">{active && <Button variant="outline" disabled={!!busy || !note.trim()} onClick={() => perform({ action: "revise", note })}>Create revision draft</Button>}<Button variant="destructive" disabled={!!busy || !note.trim()} onClick={() => { if (window.confirm("Cancel this request? Already updated ERP prices remain in place. Unused stickers must be discarded."))
        perform({ action: "cancel", note }); }}>Cancel request</Button></div><p className="text-xs text-muted-foreground">A revision replaces the original only when submitted. Cancelling or revising does not undo ERP prices already saved.</p></div>}
    {view !== "merchant" && <details><summary className="cursor-pointer font-semibold">Activity timeline</summary><ol className="mt-3 space-y-3">{r.activities.map(e => <li className="border-l-2 pl-3 text-sm" key={e.id}><strong>{e.action.replaceAll("_", " ")}</strong><p>{e.detail}</p><p className="text-xs text-muted-foreground">{e.actorName} · {new Date(e.createdAt).toLocaleString()}</p></li>)}</ol></details>}
  </section>;
}
function OutletTask({ task: t, requestId, view, active, verified, data, busy, perform }: {
    task: PriceUpdateTaskView;
    requestId: string;
    view: PriceUpdateTeamView;
    active: boolean;
    verified: boolean;
    data: PriceUpdatePageData;
    busy: string;
    perform: (action: PriceUpdateAction) => void;
}) {
    const [quantity, setQuantity] = useState(t.requiredQuantity);
    const [note, setNote] = useState("");
    const [selectedBatches, setSelectedBatches] = useState<string[]>([]);
    const availableBatches = t.dispatches.filter(d => !d.sentAt);
    const selected = availableBatches.filter(d => selectedBatches.includes(d.id));
    const awaitingPrint = selected.filter(d => !d.printedAt);
    const awaitingSend = selected.filter(d => d.printedAt);
    function markSelected(action: "printed" | "sent") {
        const batches = action === "printed" ? awaitingPrint : awaitingSend;
        perform({ action, taskId: t.id, dispatchIds: batches.map(d => d.id), note: "" });
        setSelectedBatches([]);
    }
    const done = taskComplete(t.status);
    const sent = t.dispatches.filter(d => d.sentAt).reduce((s, d) => s + d.quantity, 0);
    const canStore = view === "stores" && (Boolean(data.adminMerchantView) || data.permissions.stores);
    const canCreateBatch = canOpenPriceUpdateStickerBatch(t, verified, busy);
    const canComplete = view === "merchant" && (Boolean(data.adminMerchantView) || (data.permissions.complete && data.assignedOutletIds.includes(t.outletId)));
    return <div className="space-y-3 rounded-lg border p-3"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{t.outletName} <span className="text-sm font-normal">· {t.status}</span></strong>{active && (canStore || canComplete) && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => perform({ action: "refresh_stock", taskId: t.id, note: "" })}>Refresh stock</Button>}</div>
    <div className="grid gap-2 text-sm sm:grid-cols-4"><p>Stock at submission: <strong>{Number(t.stockAtSubmission)}</strong></p><p>Current stock: <strong>{t.currentStock === null ? "Unavailable" : Number(t.currentStock)}</strong></p><p>Stickers required: <strong>{t.requiredQuantity}</strong></p><p>Stickers sent: <strong>{sent}</strong></p></div>
    {t.stockError && <p className="text-destructive">{t.stockError}</p>}<p className="text-xs text-muted-foreground">{t.priceList} · Stock checked: {t.stockCheckedAt ? new Date(t.stockCheckedAt).toLocaleString() : "Not available"}. Refreshing does not change sticker quantities.</p>
    {active && canStore && availableBatches.length > 0 && <div className="flex flex-wrap items-center gap-3 rounded border p-3 text-sm">
      <label className="flex items-center gap-2"><input type="checkbox" aria-label={`Select all batches for ${t.outletName}`} disabled={!!busy || !verified} checked={selected.length === availableBatches.length} ref={element => { if (element) element.indeterminate = selected.length > 0 && selected.length < availableBatches.length; }} onChange={e => setSelectedBatches(e.target.checked ? availableBatches.map(d => d.id) : [])}/>Select all · {t.outletName}</label>
      <span>{selected.length} selected</span>
      <Button size="sm" variant="outline" disabled={!!busy || !verified || !awaitingPrint.length} onClick={() => markSelected("printed")}>Mark selected printed ({awaitingPrint.length})</Button>
      <Button size="sm" variant="outline" disabled={!!busy || !verified || !awaitingSend.length} onClick={() => markSelected("sent")}>Mark selected sent ({awaitingSend.length})</Button>
    </div>}
    {t.dispatches.map(d => <div className="flex flex-wrap items-center gap-3 rounded border p-2 text-sm" key={d.id}>{active && canStore && !d.sentAt && <input type="checkbox" aria-label={`Select batch ${d.batchName}`} disabled={!!busy || !verified} checked={selectedBatches.includes(d.id)} onChange={e => setSelectedBatches(previous => e.target.checked ? [...previous, d.id] : previous.filter(id => id !== d.id))}/>}<span>{d.batchName} · {d.quantity} stickers at {money(d.unitPrice)}</span><span>{d.sentAt ? "Sent" : d.printedAt ? "Printed" : "Awaiting print"}</span>{active && (canStore || canComplete || data.permissions.read) && <>{d.batchId && <Link className="text-primary underline" href={`/dashboard/sticker-batch?batchId=${encodeURIComponent(d.batchId)}`}>Open sticker batch</Link>}{canStore && !d.printedAt && <Button size="sm" variant="outline" disabled={!!busy || !verified} onClick={() => perform({ action: "printed", dispatchId: d.id, note: "" })}>Mark printed</Button>}{canStore && d.printedAt && !d.sentAt && <Button size="sm" variant="outline" disabled={!!busy || !verified} onClick={() => perform({ action: "sent", dispatchId: d.id, note: "" })}>Mark sent</Button>}</>}</div>)}
    {active && !done && canComplete && <div className="flex flex-wrap items-end gap-2"><label className="text-sm">Quantity<Input type="number" className="w-28" min={0} max={100000} value={quantity} disabled={!!busy} onChange={e => setQuantity(Number(e.target.value))}/></label><label className="min-w-52 flex-1 text-sm">Notes / reason<Input value={note} disabled={!!busy} onChange={e => setNote(e.target.value)}/></label>{canComplete && <><Button size="sm" variant="outline" disabled={!!busy || !note.trim()} onClick={() => perform({ action: "prepare", taskId: t.id, quantity, note })}>Adjust required quantity</Button>{canCreateBatch ? <Button size="sm" asChild><Link href={priceUpdateStickerBatchHref(requestId, t.id)}>Create sticker batch</Link></Button> : <Button size="sm" disabled>Create sticker batch</Button>}</>}{canComplete && <><Button size="sm" disabled={!!busy || !verified || sent === 0} onClick={() => perform({ action: "complete", taskId: t.id, quantity, note })}>Mark items updated</Button><Button size="sm" variant="outline" disabled={!!busy || !verified || !note.trim() || t.currentStock === null || Number(t.currentStock) > 0} onClick={() => perform({ action: "no_stock", taskId: t.id, note })}>No stock · complete</Button></>}</div>}
    {done && <p className="text-sm text-muted-foreground">Updated quantity: {t.completedQuantity} · {t.note}</p>}
  </div>;
}



