"use client";
import { useRef, useState } from "react";
import { Calculator } from "lucide-react";
import styles from "./rop.module.css";
import { Button } from "@/components/ui/button";
import { listAssignments, loadAssignment, startAssignment } from "./actions";
import type { Batch, BatchInfo, BatchSource } from "@/lib/rop-preview/assignment";
import { decodeSnapshot, unpackReview, type packReview } from "@/lib/rop-preview/assignment-wire";
export type { Batch } from "@/lib/rop-preview/assignment";
import { RopPreview } from "./preview";
import { onlineAllocationFor } from "@/lib/rop-preview/calculate";
import { OnlineAllocationFields } from "./online-allocation";
import type { PreviewWarehouse as Warehouse } from "@/lib/rop-preview/assemble";
export function RopCalculation({
  warehouses,
  initialHistory,
  initialPercentages,
  latest,
  manage,
  user,
}: {
  warehouses: Warehouse[];
  initialHistory: BatchInfo[];
  initialPercentages: Record<string, number>;
  latest: string;
  manage: boolean;
  user: string;
}) {
  const [end, setEnd] = useState(latest),
    [name, setName] = useState(""),
    [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  const [history, setHistory] = useState(initialHistory);
  const [hasMore, setHasMore] = useState(initialHistory.length === 50);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [openCount, setOpenCount] = useState(0);
  const dirty = useRef(false);
  const [savingReview, setSavingReview] = useState(false);
  const request = useRef({key: "", id: ""});
  function remember(item: BatchInfo) {
    setHistory(old => old.some(b => b.id === item.id) ? old.map(b => b.id === item.id ? item : b) : [item, ...old]);
  }
  function canLeave() {
    return !dirty.current || window.confirm("Discard unsaved ROP edits and open another batch?");
  }
  async function open(id: string) {
    const saved = await loadAssignment(id);
    const [source, packed] = await Promise.all([
      decodeSnapshot<BatchSource & Pick<Batch, "frozen">>(saved.snapshot),
      decodeSnapshot<ReturnType<typeof packReview>>(saved.review),
    ]);
    dirty.current = false;
    setOpenCount(n => n+1);
    setBatch({...source, ...saved.info, review: unpackReview(packed)});
    remember(saved.info);
  }
  async function selectBatch(id: string) {
    if (!id || !canLeave()) return;
    setBusy("Opening saved batch…");
    setError("");
    try { await open(id); } catch { setError("Could not open the saved batch."); }
    finally { setBusy(""); }
  }
  async function more() {
    setBusy("Loading assignment history…");
    try {
      const page = await listAssignments(history[history.length-1].id);
      setHistory(old => [...old, ...page.filter(b => !old.some(p => p.id === b.id))]);
      setHasMore(page.length === 50);
    } catch { setError("Could not load more batches."); }
    finally { setBusy(""); }
  }
  const [choices, setChoices] = useState(warehouses);
  const [onlinePercentages, setOnlinePercentages] = useState<Record<string, number>>(initialPercentages);
  const allocation = onlineAllocationFor(choices, onlinePercentages);
  const selected = choices.filter((w) => w.type !== "Excluded");
  async function load() {
    if (!allocation.valid || !canLeave()) return;
    if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(end) || end > latest) {
      setError("Select a completed month.");
      return;
    }
    setError("");
    setBusy("Reading ERP item masters and reorder levels…");
    try {
      const input = {name: name.trim() || "ROP " + end, end,
        choices: Object.fromEntries(choices.map(w => [w.warehouseId,w.type])), percentages: allocation.percentages};
      const key = JSON.stringify(input);
      if (key !== request.current.key) request.current = {key, id: crypto.randomUUID()};
      const result = await startAssignment({...input, requestId: request.current.id});
      if (!result.ok) throw Error(result.error);
      remember(result.batch);
      await open(result.batch.id);
      request.current.key = "";
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "The ERP snapshot could not be loaded.",
      );
    } finally {
      setBusy("");
    }
  }
  return (
    <main className={styles.page}>
      <header className={styles.pageHeader}>
        <div className={styles.icon}><Calculator size={23} aria-hidden="true" /></div>
        <div><h1>ROP Calculation</h1>
          <p>Calculate warehouse reorder points from ERP items and submitted invoice sales.</p>
        </div>
      </header>
      <section className={styles.setup} aria-label="Calculation setup">
      <div className={styles.form}>
        <label>
          Calculation name{" "}
          <input
            className="rounded border bg-background p-2"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Last completed month{" "}
          <input
            type="month"
            className="rounded border bg-background p-2"
            value={end}
            max={latest}
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
        <Button disabled={!manage || savingReview || !!busy || !selected.length || !allocation.valid} onClick={load}>
          Generate and save batch
        </Button>
      </div>
      <fieldset disabled={!!busy || savingReview}>
        <OnlineAllocationFields warehouses={choices} allocation={allocation}
          onChange={(id, percent) => setOnlinePercentages((old) => ({ ...old, [id]: percent }))} />
      </fieldset>
      {!!warehouses.length && (
        <details className={styles.scope} open={!selected.length}>
          <summary>Warehouse scope ({selected.length} selected)</summary>
          <fieldset disabled={!!busy || savingReview} className={styles.warehouseGrid}>
            {!selected.length && (
              <p>
                Choose Shop or Online for the warehouses in this calculation.
              </p>
            )}
            {choices.map((w) => (
              <div key={w.warehouseId} className={styles.warehouseSetting}>
                <span>
                  {w.instanceName} · {w.warehouse}
                </span>
                <select
                  className="rounded border bg-background p-1"
                  aria-label={w.warehouse + " classification"}
                  value={w.type}
                  onChange={(e) =>
                    setChoices(
                      choices.map((v) =>
                        v.warehouseId === w.warehouseId
                          ? { ...v, type: e.target.value as Warehouse["type"] }
                          : v,
                      ),
                    )
                  }
                >
                  {["Shop", "Online", "Excluded"].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </div>
            ))}
          </fieldset>
        </details>
      )}
      {!warehouses.length && (
        <p role="alert">
          Check the active ROP warehouse mappings and ERP connections in OSF
          settings.
        </p>
      )}
      {busy && <p role="status">{busy}</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      </section>
      {!!history.length && (
        <div className={styles.history}>
          <label>Assignment history{" "}
            <select value={batch?.id ?? ""} disabled={!!busy || savingReview} onChange={e => void selectBatch(e.target.value)}>
              <option value="">Choose a saved batch</option>
              {history.map(b => <option key={b.id} value={b.id}>
                {b.name} · {new Date(b.created).toLocaleString()} · {b.approvedAt ? "Approved" : "Draft"} · {b.creator}
              </option>)}
            </select>
          </label>
          {batch && <Button variant="outline" disabled={!!busy || savingReview} onClick={() => selectBatch(batch.id)}>Reopen saved batch</Button>}
          {hasMore && <Button variant="outline" disabled={!!busy || savingReview} onClick={more}>Load older batches</Button>}
        </div>
      )}
      {batch && <fieldset disabled={!!busy}>
        <RopPreview key={batch.id + batch.revision + openCount} batch={batch} manage={manage} user={user}
          onDirty={value => { dirty.current = value; }} onSave={remember} onSaving={setSavingReview} />
      </fieldset>}
    </main>
  );
}
