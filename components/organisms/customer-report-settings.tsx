"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
export function CustomerReportSettings({ reportMerchants, onSaved }: { reportMerchants: string[]; onSaved: () => void }) {
  const [names, setNames] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      setBusy(true); setError("");
      try {
        const response = await fetch("/api/admin/contacts/error-numbers/settings");
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to load settings");
        if (cancelled) return;
        const all = [...new Set<string>([...data.merchants, ...reportMerchants])].sort((a,b) => a.localeCompare(b));
        setNames(all); setSelected(data.selected ?? all); setCanEdit(data.canEdit); setLoaded(true);
      } catch (e) { if (!cancelled) setError(e instanceof Error ? e.message : "Unable to load settings"); }
      finally { if (!cancelled) setBusy(false); }
    }
    void load(); return () => { cancelled = true; };
  }, [reportMerchants, retry]);
  async function save() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/contacts/error-numbers/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ selected }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save settings");
      toast.success("Online summary settings saved. Generate the report to apply them."); onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to save settings"); }
    finally { setBusy(false); }
  }
  return <div className="space-y-4"><h3 className="font-semibold">Online Summary Settings</h3>
    <p className="text-sm text-muted-foreground">Choose which merchants appear in the online summary and Excel export. Saved for everyone in your company. Totals include selected merchants only.</p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!loaded ? <Button variant="outline" disabled={busy} onClick={() => setRetry(value => value + 1)}>{busy ? "Loading settings…" : "Retry loading"}</Button> : <>
      <div className="flex gap-2"><Button variant="outline" disabled={busy || !canEdit} onClick={() => setSelected(names)}>Select all</Button><Button variant="outline" disabled={busy || !canEdit} onClick={() => setSelected([])}>Clear all</Button><span className="self-center text-sm">{selected.length} selected</span></div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{names.map(name => <label key={name} className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-white/15 bg-white/5 p-4 shadow-sm backdrop-blur-md"><span>{name}</span><Switch aria-label={`Include ${name}`} className="border-white/25 shadow-inner data-[state=checked]:bg-primary/80" checked={selected.some(value => value.toLowerCase() === name.toLowerCase())} disabled={busy || !canEdit} onCheckedChange={checked => setSelected(previous => checked ? [...previous, name] : previous.filter(value => value.toLowerCase() !== name.toLowerCase()))}/></label>)}</div>
      {canEdit ? <Button disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save settings"}</Button> : <p className="text-sm text-muted-foreground">Contact Master manage permission is required to change these settings.</p>}
    </>}
  </div>;
}
