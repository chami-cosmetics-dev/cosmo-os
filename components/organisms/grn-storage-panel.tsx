"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Download, File, Folder, FolderPlus, RefreshCw, Search, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type FolderRow = { id: string; companyId: string; name: string; type: string; erpInvoiceId: string | null;
  sourceErp: string | null; sourceErpLabel: string | null; invoiceCreatedAt: string | null; createdAt: string; scheduledDeleteAt: string | null;
  fileCount: number; childCount: number; piFolderCount: number; totalFileCount: number; totalBytes: string };
type FileRow = { id: string; displayName: string; extension: string; mimeType: string; sizeBytes: string;
  uploadedById: string; createdAt: string; updatedAt: string; status: string };
type PiDetails = { name: string; supplier: string; supplierName: string | null; postingDate: string | null;
  items: Array<{ id: string; itemCode: string; itemName: string | null; qty: number; rate: number }> };
type Listing = { parent: FolderRow | null; breadcrumbs: Array<{ id: string; name: string; type: string }>;
  folders: FolderRow[]; files: FileRow[]; total: number; page: number; limit: number; canManage: boolean };
type Confirmation = { companyId: string; purchaseReceiptName: string; purchaseInvoiceName: string; error: string | null };
type ListingWithPi = Listing & { pi: PiDetails | null; confirmation: Confirmation | null };
type UploadState = { name: string; progress: number; status: "uploading" | "failed" | "done"; file: File };

const endpoint = "/api/admin/purchasing/grn-storage";
function todayMonth() {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Colombo", year: "numeric", month: "numeric" }).formatToParts(new Date());
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value) - 1;
  return { from: `${year}-${String(month + 1).padStart(2, "0")}-01`,
    to: `${year}-${String(month + 1).padStart(2, "0")}-${String(new Date(year, month + 1, 0).getDate()).padStart(2, "0")}` };
}
function formatSize(bytes: string | number) {
  const size = Number(bytes);
  if (!Number.isFinite(size)) return "—";
  return size < 1024 ? `${size} B` : size < 1048576 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1048576).toFixed(1)} MB`;
}
function date(value: string | null) { return value ? new Date(value).toLocaleDateString() : "—"; }
function PiSummary({ pi }: { pi: PiDetails | null }) {
  if (!pi) return <p className="text-sm text-muted-foreground">Purchase invoice details are unavailable.</p>;
  return <div className="space-y-4 text-sm"><div><p className="text-xs text-muted-foreground">Purchase invoice</p><p className="font-semibold">{pi.name}</p></div><div><p className="text-xs text-muted-foreground">Supplier</p><p className="font-medium">{pi.supplierName || pi.supplier}</p></div><div><p className="text-xs text-muted-foreground">Posting date</p><p>{date(pi.postingDate)}</p></div><div className="overflow-auto rounded-md border"><table className="w-full text-xs"><thead className="bg-muted/60 text-left"><tr><th className="p-2">Item</th><th className="p-2 text-right">Qty</th><th className="p-2 text-right">Rate</th><th className="p-2 text-right">Total</th></tr></thead><tbody>{pi.items.map((item) => <tr key={item.id} className="border-t"><td className="p-2"><div className="font-medium">{item.itemCode}</div>{item.itemName && <div className="text-muted-foreground">{item.itemName}</div>}</td><td className="p-2 text-right">{item.qty}</td><td className="p-2 text-right">{item.rate.toFixed(2)}</td><td className="p-2 text-right">{(item.qty * item.rate).toFixed(2)}</td></tr>)}{pi.items.length === 0 && <tr><td colSpan={4} className="p-3 text-center text-muted-foreground">No items available.</td></tr>}</tbody><tfoot><tr className="border-t font-semibold"><td colSpan={3} className="p-2">Total</td><td className="p-2 text-right">{pi.items.reduce((sum, item) => sum + item.qty * item.rate, 0).toFixed(2)}</td></tr></tfoot></table></div></div>;
}

export function GrnStoragePanel() {
  const router = useRouter();
  const params = useSearchParams();
  const folderId = params.get("folderId") || "";
  const defaults = useMemo(() => todayMonth(), []);
  const [from, setFrom] = useState(params.get("from") || defaults.from);
  const [to, setTo] = useState(params.get("to") || defaults.to);
  const [searchText, setSearchText] = useState(params.get("search") || "");
  const [search, setSearch] = useState(params.get("search") || "");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListingWithPi | null>(null);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [uploads, setUploads] = useState<UploadState[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [viewFile, setViewFile] = useState<FileRow | null>(null);
  const [confirming, setConfirming] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => { const timer = setTimeout(() => setSearch(searchText.trim()), 300); return () => clearTimeout(timer); }, [searchText]);
  useEffect(() => { const timer = setTimeout(() => setPage(1), 0); return () => clearTimeout(timer); }, [folderId, search, from, to]);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ from, to, page: String(page), limit: "50" });
    if (folderId) query.set("folderId", folderId);
    if (search) query.set("search", search);
    queueMicrotask(() => { if (!controller.signal.aborted) setLoading(true); });
    fetch(`${endpoint}?${query}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => { const result = await response.json(); if (!response.ok) throw new Error(result.error || "Could not load storage"); return result as ListingWithPi; })
      .then(setData)
      .catch((cause) => { if (!controller.signal.aborted) toast.error(cause instanceof Error ? cause.message : "Could not load storage"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [folderId, search, from, to, page, refresh]);

  const navigate = useCallback((id?: string) => {
    const query = new URLSearchParams({ from, to });
    if (id) query.set("folderId", id);
    router.push(`/dashboard/purchasing/grn-storage?${query}`);
    setSearch(""); setSearchText("");
  }, [from, to, router]);

  async function changeFolder(method: "POST" | "PATCH" | "DELETE", id?: string) {
    const name = method === "DELETE" ? null : window.prompt(method === "POST" ? "New folder name" : "Rename folder");
    if (method !== "DELETE" && !name) return;
    if (method === "DELETE" && !window.confirm("Delete this folder and all its files?")) return;
    const target = method === "DELETE" ? `${endpoint}?id=${encodeURIComponent(id || "")}` : endpoint;
    const response = await fetch(target, { method, headers: method === "DELETE" ? undefined : { "Content-Type": "application/json" },
      body: method === "DELETE" ? undefined : JSON.stringify(method === "POST" ? { parentId: folderId, name } : { id, name }) });
    const result = await response.json();
    if (!response.ok) return toast.error(result.error || "Folder action failed");
    toast.success("Folder updated"); setRefresh((value) => value + 1);
  }

  async function changeFile(method: "PATCH" | "DELETE", file: FileRow) {
    const name = method === "PATCH" ? window.prompt("Rename file", file.displayName) : null;
    if (method === "PATCH" && !name) return;
    if (method === "DELETE" && !window.confirm(`Delete ${file.displayName}?`)) return;
    const response = await fetch(`${endpoint}/files${method === "DELETE" ? `?id=${encodeURIComponent(file.id)}` : ""}`, {
      method, headers: method === "PATCH" ? { "Content-Type": "application/json" } : undefined,
      body: method === "PATCH" ? JSON.stringify({ id: file.id, name }) : undefined,
    });
    const result = await response.json();
    if (!response.ok) return toast.error(result.error || "File action failed");
    toast.success("File updated"); setRefresh((value) => value + 1);
  }

  async function confirmInvoice(confirmation: Confirmation) {
    setConfirming(true);
    try {
      const response = await fetch(`/api/admin/purchasing/grn/purchase-receipts/${encodeURIComponent(confirmation.purchaseReceiptName)}/mark`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ field: "valuedAt", action: "valuation_confirmed",
          companyId: confirmation.companyId, purchaseInvoiceName: confirmation.purchaseInvoiceName }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not confirm Purchase Invoice");
      toast.success(result.pendingDrafts ? "Invoice submitted; other draft PIs still need confirmation" : "Purchase Invoice confirmed");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not confirm Purchase Invoice");
    } finally {
      setConfirming(false);
      setRefresh((value) => value + 1);
    }
  }

  function uploadOne(file: File, duplicateMode?: string, replaceId?: string) {
    if (!folderId) return;
    setUploads((state) => [...state.filter((row) => row.name !== file.name), { name: file.name, progress: 0, status: "uploading", file }]);
    const form = new FormData(); form.set("folderId", folderId); form.set("file", file);
    if (duplicateMode) form.set("duplicateMode", duplicateMode);
    if (replaceId) form.set("replaceId", replaceId);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${endpoint}/files`);
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) setUploads((state) => state.map((row) =>
      row.name === file.name ? { ...row, progress: Math.round(event.loaded / event.total * 100) } : row)); };
    xhr.onload = () => {
      let result: { error?: string } = {};
      try { result = JSON.parse(xhr.responseText); } catch { /* reported below */ }
      if (xhr.status === 409 && !duplicateMode) {
        const replace = window.confirm(`${file.name} exists. OK replaces it; Cancel offers to keep both.`);
        if (replace) return uploadOne(file, "replace");
        if (window.confirm("Keep both files?")) return uploadOne(file, "keep");
      }
      const ok = xhr.status >= 200 && xhr.status < 300;
      setUploads((state) => state.map((row) => row.name === file.name ? { ...row, progress: ok ? 100 : row.progress, status: ok ? "done" : "failed" } : row));
      if (ok) { toast.success(`${file.name} uploaded`); setRefresh((value) => value + 1); }
      else toast.error(result.error || `${file.name} upload failed`);
    };
    xhr.onerror = () => { setUploads((state) => state.map((row) => row.name === file.name ? { ...row, status: "failed" } : row)); toast.error(`${file.name} upload failed`); };
    xhr.send(form);
  }

  const canUpload = data?.canManage && ["PI", "MANUAL", "SSR"].includes(data.parent?.type || "") &&
    (!data.parent?.scheduledDeleteAt || new Date(data.parent.scheduledDeleteAt) > new Date());
  return <div className="space-y-5 p-4 md:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-semibold">GRN Storage</h1><p className="text-sm text-muted-foreground">Supplier invoices and related documents</p></div>
      <div className="flex gap-2">
        {data?.canManage && (data.parent?.type === "INVOICES" ||
          (data.parent?.type === "SUPPLIER" && !data.folders.some((folder) => folder.type === "INVOICES"))) &&
          <Button onClick={() => void changeFolder("POST")}><FolderPlus className="mr-2 size-4" />New Folder</Button>}
        {canUpload && <Button onClick={() => picker.current?.click()}><Upload className="mr-2 size-4" />Upload Files</Button>}
        {!data?.parent && !search && <Button variant="outline" asChild><a href={`${endpoint}/zip?${new URLSearchParams({ scope: "all", from, to })}`}><Download className="mr-2 size-4" />Export Visible Companies</a></Button>}
        {data?.parent && ["COMPANY", "SUPPLIER"].includes(data.parent.type) &&
          <Button variant="outline" asChild><a href={`${endpoint}/zip?${new URLSearchParams({ folderId: data.parent.id, from, to })}`}><Download className="mr-2 size-4" />Download ZIP</a></Button>}
        <Button variant="outline" onClick={() => setRefresh((value) => value + 1)}><RefreshCw className="mr-2 size-4" />Refresh</Button>
      </div>
    </div>
    <input ref={picker} type="file" className="hidden" multiple accept=".pdf,.xls,.xlsx,.csv,.doc,.docx,.jpg,.jpeg,.png,.webp,.heic,.tif,.tiff" onChange={(event) => {
      for (const file of Array.from(event.target.files || [])) uploadOne(file); event.target.value = "";
    }} />
    <div className="flex flex-wrap items-end gap-3 rounded-lg border p-3">
      <div className="relative min-w-56 flex-1"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input className="pl-9" placeholder="Search Purchase Invoice ID" value={searchText} onChange={(event) => setSearchText(event.target.value)} /></div>
      <label className="text-xs text-muted-foreground">From<Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
      <label className="text-xs text-muted-foreground">To<Input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
      {search && <Button variant="ghost" onClick={() => { setSearch(""); setSearchText(""); }}><X className="size-4" /></Button>}
    </div>
    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-sm">
      <button className="text-primary hover:underline" onClick={() => navigate()}>GRN Storage</button>
      {data?.breadcrumbs.map((crumb) => <span key={crumb.id} className="flex items-center gap-2"><span className="text-muted-foreground">/</span><button className="hover:underline" onClick={() => navigate(crumb.id)}>{crumb.name}</button></span>)}
    </nav>
    {data?.parent?.scheduledDeleteAt && <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Scheduled deletion: {date(data.parent.scheduledDeleteAt)}</p>}
    {canUpload && <div onDragOver={(event) => { event.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={(event) => {
      event.preventDefault(); setDragOver(false); for (const file of Array.from(event.dataTransfer.files)) uploadOne(file);
    }} className={`rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground ${dragOver ? "border-primary bg-primary/5" : ""}`}>Drop files here or use Upload Files</div>}
    {uploads.length > 0 && <div className="space-y-2">{uploads.map((item) => <div key={item.name} className="flex items-center gap-3 text-sm"><span className="w-48 truncate">{item.name}</span><div className="h-2 flex-1 rounded bg-muted"><div className="h-2 rounded bg-primary" style={{ width: `${item.progress}%` }} /></div><span>{item.status}</span>{item.status === "failed" && <Button size="sm" variant="outline" onClick={() => uploadOne(item.file)}>Retry</Button>}</div>)}</div>}
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm"><thead className="bg-muted/50 text-left"><tr><th className="p-3">Name</th><th className="p-3">Type</th><th className="p-3">Created / Uploaded</th><th className="p-3">Files / Size</th><th className="p-3">Actions</th></tr></thead>
        <tbody>{data?.folders.map((folder) => <tr key={folder.id} className="border-t"><td className="p-3"><button onClick={() => navigate(folder.id)} className="flex items-center gap-2 font-medium text-primary hover:underline"><Folder className="size-4" />{folder.name}</button></td><td className="p-3">{folder.type === "PI" ? `Purchase Invoice${folder.sourceErpLabel ? ` · ${folder.sourceErpLabel}` : ""}` : folder.type.toLowerCase()}</td><td className="p-3">{date(folder.invoiceCreatedAt)}</td><td className="p-3">{folder.type === "COMPANY" ? `${folder.childCount} suppliers · ${folder.piFolderCount} PIs · ${folder.totalFileCount} files · ${formatSize(folder.totalBytes)}` : folder.type === "SUPPLIER" ? `${folder.piFolderCount} PIs · ${folder.totalFileCount} files · ${formatSize(folder.totalBytes)}` : folder.fileCount || "—"}</td><td className="p-3">{folder.type === "COMPANY" && !search && <Button size="sm" variant="outline" asChild><a href={`${endpoint}/zip?${new URLSearchParams({ folderId: folder.id, from, to })}`}><Download className="mr-1 size-4" />Export</a></Button>}{data.canManage && ["MANUAL", "PI"].includes(folder.type) && <div className="flex gap-2">{folder.type === "MANUAL" && <Button size="sm" variant="outline" onClick={() => void changeFolder("PATCH", folder.id)}>Rename</Button>}<Button size="sm" variant="destructive" onClick={() => void changeFolder("DELETE", folder.id)}>Delete</Button></div>}</td></tr>)}
          {data?.files.map((file) => <tr key={file.id} className="border-t">
            <td className="p-3"><span className="flex items-center gap-2"><File className="size-4" />{file.displayName}{file.status === "DELETE_FAILED" && <span className="text-destructive">Deletion failed</span>}</span></td>
            <td className="p-3">{file.extension.toUpperCase()}</td>
            <td className="p-3">{date(file.createdAt)}</td>
            <td className="p-3">{formatSize(file.sizeBytes)}</td>
            <td className="p-3"><div className="flex flex-wrap gap-2">
              {file.status === "ACTIVE" && <>
                <button type="button" onClick={() => setViewFile(file)} className="text-primary hover:underline">View</button>
                <a href={`${endpoint}/files?id=${encodeURIComponent(file.id)}`} className="flex items-center gap-1 text-primary hover:underline"><Download className="size-3" />Download</a>
              </>}
              {data.canManage && <>
                {file.status === "ACTIVE" && <><button className="text-primary hover:underline" onClick={() => void changeFile("PATCH", file)}>Rename</button>
                  <label className="cursor-pointer text-primary hover:underline">Replace<input type="file" className="hidden" onChange={(event) => {
                    const replacement = event.target.files?.[0]; if (replacement) uploadOne(replacement, "replace", file.id);
                    event.target.value = "";
                  }} /></label></>}
                <button className="text-destructive hover:underline" onClick={() => void changeFile("DELETE", file)}>{file.status === "DELETE_FAILED" ? "Retry delete" : "Delete"}</button>
              </>}
            </div></td>
          </tr>)}
          {!loading && !data?.folders.length && !data?.files.length && <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">{search ? "No Purchase Invoices match this search." : "This folder is empty."}</td></tr>}
          {loading && <tr><td colSpan={5} className="animate-pulse p-8 text-center text-muted-foreground">Loading folders and files...</td></tr>}</tbody></table>
    </div>
    {data && data.total > data.limit && <div className="flex items-center justify-end gap-3"><Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm">Page {page}</span><Button variant="outline" disabled={page * data.limit >= data.total} onClick={() => setPage(page + 1)}>Next</Button></div>}
    <Dialog open={Boolean(viewFile)} onOpenChange={(open) => { if (!open) setViewFile(null); }}><DialogContent className="left-0 top-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-3 overflow-hidden border-0 p-3 sm:p-5"><DialogHeader className="shrink-0 pr-8"><DialogTitle>{data?.parent?.type === "SSR" ? `${data.parent.name} documents` : `${data?.pi?.name || "Purchase invoice"} comparison`}</DialogTitle><DialogDescription>{data?.parent?.type === "SSR" ? "Supplier stock return documents." : "Compare the purchase invoice details with the uploaded document."}</DialogDescription></DialogHeader>{viewFile && <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row"><aside className="min-h-0 shrink-0 overflow-y-auto border-b pb-3 lg:w-[45%] lg:border-b-0 lg:border-r lg:pb-0 lg:pr-3">{data?.parent?.type === "SSR" ? <p className="text-sm font-medium">{data.parent.name}</p> : <PiSummary pi={data?.pi || null} />}{data?.confirmation && <div className="mt-4 space-y-2"><Button type="button" disabled={confirming} onClick={() => void confirmInvoice(data.confirmation!)}>{confirming ? "Confirming…" : data.confirmation.error ? "Retry PI submission" : "Confirm"}</Button>{data.confirmation.error && <p className="break-words text-sm text-destructive" role="alert">{data.confirmation.error}</p>}</div>}</aside><div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2"><div className="flex items-center justify-between gap-2 text-sm"><select aria-label="Uploaded file" className="min-w-0 flex-1 rounded-md border bg-background p-2" value={viewFile.id} onChange={(event) => setViewFile(data?.files.find((file) => file.id === event.target.value) || null)}>{data?.files.filter((file) => file.status === "ACTIVE").map((file) => <option key={file.id} value={file.id}>{file.displayName}</option>)}</select><a className="shrink-0 text-primary hover:underline" href={`${endpoint}/files?id=${encodeURIComponent(viewFile.id)}`}>Download</a></div><div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-md border bg-muted/30">{viewFile.mimeType.startsWith("image/") && !["heic", "tif", "tiff"].includes(viewFile.extension) ? <Image src={`${endpoint}/files?id=${encodeURIComponent(viewFile.id)}&preview=1`} alt={viewFile.displayName} fill unoptimized className="object-contain" /> : viewFile.mimeType === "application/pdf" ? <iframe title={viewFile.displayName} className="h-full w-full" src={`${endpoint}/files?id=${encodeURIComponent(viewFile.id)}&preview=1`} /> : <p className="p-4 text-center text-sm text-muted-foreground">Preview is unavailable for this file type. Use Download to open it.</p>}</div></div></div>}</DialogContent></Dialog>
  </div>;
}
