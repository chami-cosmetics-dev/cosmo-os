"use client";
import { useEffect, useState } from "react";

export function GrnInvoiceRemark({ folderId, canEdit }: { folderId: string; canEdit: boolean }) {
  const [value, setValue] = useState("");
  const [saved, setSaved] = useState("");
  const [status, setStatus] = useState("Loading...");
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin/purchasing/grn-storage/remarks?folderId=${encodeURIComponent(folderId)}`, { signal: controller.signal })
      .then(async (response) => { if (!response.ok) throw new Error(); return response.json(); })
      .then((body: { remark: string }) => {
        const text = body.remark || "";
        setValue(text); setSaved(text); setReady(true); setStatus("");
      }).catch(() => { if (!controller.signal.aborted) setStatus("Could not load remarks. Reopen to retry."); });
    return () => controller.abort();
  }, [folderId]);
  async function save() {
    setSaving(true); setStatus("Saving...");
    try {
      const response = await fetch("/api/admin/purchasing/grn-storage/remarks", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folderId, remark: value }) });
      if (!response.ok) throw new Error();
      setSaved(value); setStatus("Saved");
    } catch { setStatus("Save failed. Please retry."); }
    finally { setSaving(false); }
  }
  return <div className="space-y-2"><p className="text-sm font-medium">Invoice remarks</p><textarea aria-label="Invoice remarks" className="w-full rounded border bg-background p-2" rows={4} maxLength={2000} value={value} disabled={!ready || !canEdit || saving} onChange={(event) => setValue(event.target.value)} />
    {canEdit && <button type="button" className="text-primary disabled:opacity-50" disabled={!ready || saving || value === saved} onClick={() => void save()}>Save remark</button>}
    <p role="status" className="text-xs text-muted-foreground">{status}{ready && value !== saved && !saving ? " Unsaved changes" : ""}</p></div>;
}
