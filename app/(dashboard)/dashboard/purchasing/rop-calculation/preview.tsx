"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Search } from "lucide-react";
import styles from "./rop.module.css";
import { Button } from "@/components/ui/button";
import {
  calculate,
  onlineAllocationFor,
  rowKey,
  type InputRow,
  type Result,
  type Settings,
} from "@/lib/rop-preview/calculate";
import { calculatedRops, reviewReasons, reviewRows } from "@/lib/rop-preview/snapshot";
import { catalogOnlyReason } from "@/lib/rop-preview/assemble";
import { compressReview } from "@/lib/rop-preview/assignment-wire";
import { persistReview, useBatchDefaults } from "./actions";
import { hardIssue, skuFingerprints, type Review, type Decision, type BatchInfo } from "@/lib/rop-preview/assignment";
import type { Batch } from "./loader";
import { OnlineAllocationFields } from "./online-allocation";

const input = "rounded-md border bg-background px-2 py-1";
type NumericSetting = Exclude<
  keyof Settings,
  "includeNew" | "resetDiscontinued"
>;
const labels: Record<NumericSetting, string> = {
  multiplier: "Peak sales multiplier",
  multiple: "Rounding multiple",
  newThreshold: "Newly Added threshold",
  percent: "Excess threshold (%)",
  difference: "Minimum excess units",
  decline: "Variant decline (%)",
};
const priorities = ["Top", "Low", "Newly Added", "Discontinue"] as const;
type Rules = Pick<InputRow, "priority">;
const delta = (r: Result) => (r.final ?? r.current ?? 0) - (r.current ?? 0);
const ropFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 4 });
function trend(r: Result) {
  return r.final === null
    ? "No proposal"
    : delta(r) === 0
      ? "Unchanged"
      : r.final === 0
        ? "Reset"
        : delta(r) > 0
          ? "Increase"
          : "Decrease";
}
export function RopPreview({
  batch,
  manage,
  user,
  onDirty, onSave, onSaving,
}: {
  batch: Batch;
  manage: boolean;
  user: string;
  onDirty: (value: boolean) => void;
  onSave: (value: BatchInfo) => void;
  onSaving: (value: boolean) => void;
}) {
  const [tab, setTab] = useState("Calculated ROPs"),
    [settings, setSettings] = useState(batch.review.settings);
  const [wh, setWh] = useState<Record<string, Pick<InputRow, "type">>>(batch.review.wh);
  const [onlinePercentages, setOnlinePercentages] = useState(batch.review.onlinePercentages);
  const [rules, setRules] = useState<Record<string, Rules>>(batch.review.rules),
    [moves, setMoves] = useState<Record<string, string>>(batch.review.moves);
  const [manual, setManual] = useState<Record<string, number>>(batch.review.manual),
    [decisions, setDecisions] = useState<Record<string, Decision>>(batch.review.decisions);
  const [skuScope, setSkuScope] = useState(batch.review.skuScope),
    [brand, setBrand] = useState(batch.review.brand),
    [supplier, setSupplier] = useState(batch.review.supplier),
    [priority, setPriority] = useState(batch.review.priority);
  const [search, setSearch] = useState(""),
    [filter, setFilter] = useState(""),
    [page, setPage] = useState(0);
  const [checkedKeys, setCheckedKeys] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState(""),
    [other, setOther] = useState(""),
    [remark, setRemark] = useState("");
  const [exporting, setExporting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState(""),
    [approval, setApproval] = useState(batch.approvedAt),
    [confirm, setConfirm] = useState(false);
  const [manualReview, setManualReview] = useState<Record<string, boolean>>(batch.review.manualReview);
  const [defaultsMessage, setDefaultsMessage] = useState("");
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [revision, setRevision] = useState(batch.revision);
  const [saved, setSaved] = useState(batch.review);
  const [approver, setApprover] = useState(batch.approver);
  const [savingDraft, setSavingDraft] = useState(false);
  const state = useMemo<Review>(() => ({settings, wh, onlinePercentages, rules, moves, manual, decisions,
    manualReview, skuScope, brand, supplier, priority}),
    [settings, wh, onlinePercentages, rules, moves, manual, decisions, manualReview, skuScope, brand, supplier, priority]);
  const dirty = (Object.keys(state) as (keyof Review)[]).some(k => state[k] !== saved[k]);
  useEffect(() => {
    onDirty(dirty);
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [onDirty, dirty]);
  const locked = !!approval || !manage;
  const warehouses = useMemo(() => batch.warehouses.map(w => ({...w, instance: w.instanceName})), [batch]);
  const original = useMemo(
    () => new Map(batch.rows.map((r) => [rowKey(r), r])),
    [batch],
  );
  const classified = useMemo(() => warehouses.map((w) => ({ ...w, ...wh[w.warehouseId] })), [warehouses, wh]);
  const allocation = useMemo(() => onlineAllocationFor(classified, onlinePercentages), [classified, onlinePercentages]);
  const inputs = useMemo(
    () =>
      batch.rows
        .filter(
          (r) =>
            (!brand || r.brand === brand) &&
            (!supplier || r.supplier === supplier) &&
            (!priority || r.priority === priority) &&
            (!skuScope || r.sku.toLowerCase().includes(skuScope.toLowerCase())),
        )
        .map((r) => ({ ...r, ...wh[r.warehouseId], ...rules[r.sku] })),
    [batch, brand, supplier, priority, skuScope, wh, rules],
  );
  const calculation = useMemo(() => {
    if (batch.frozen) return {rows: batch.frozen, error: ""};
    try {
      return { rows: calculate(inputs, settings, manual, moves, allocation), error: "" };
    } catch (e) {
      return {
        rows: [] as Result[],
        error: e instanceof Error ? e.message : "Calculation failed.",
      };
    }
  }, [batch.frozen, inputs, settings, manual, moves, allocation]);
  const rows = calculation.rows;
  const catalogOnly = useMemo(() => batch.catalogOnly.filter((p) =>
    !supplier && !priority && (!brand || p.brand === brand) &&
    p.sku.toLowerCase().includes(skuScope.toLowerCase())),
  [batch.catalogOnly, supplier, priority, brand, skuScope]);
  const bySku = useMemo(() => {
    const map = new Map<string, Result[]>();
    for (const r of rows) {
      const list = map.get(r.sku) ?? [];
      list.push(r);
      map.set(r.sku, list);
    }
    return map;
  }, [rows]);
  const fingerprints = useMemo(() => skuFingerprints(rows, bySku), [rows, bySku]);
  const resolved = (r: Result) =>
    decisions[rowKey(r)]?.fingerprint === fingerprints.get(r.sku);
  const excluded = (r: Result) => resolved(r) && decisions[rowKey(r)].excluded;
  const pending = (r: Result) =>
    (r.issues.length > 0 || manualReview[rowKey(r)]) && !resolved(r);
  const canConfirm = (r: Result) => pending(r) && !hardIssue(r);
  const pendingRows = rows.filter(pending);
  const blockedCount = tab === "Confirmation Queue" ? pendingRows.filter(hardIssue).length : 0;
  const included = rows.filter((r) => !excluded(r));
  const calculated = calculatedRops(included, pending);
  const calculatedView = tab === "Calculated ROPs";
  const selectedRows = bySku.get(selected) ?? [];
  const visible = (calculatedView ? calculated : rows).filter(
    (r) =>
      (tab !== "Confirmation Queue" ||
        r.issues.length ||
        manualReview[rowKey(r)]) &&
      (!search ||
        [
          r.sku,
          r.base,
          r.name,
          r.brand,
          r.supplier,
          r.priority,
          r.allowed,
          r.warehouse,
          r.type,
          r.instance,
          ...r.issues,
          ...reviewReasons(r, manualReview[rowKey(r)]),
        ]
          .join(" ")
          .toLowerCase()
          .includes(search.toLowerCase())) &&
      (!filter ||
        (filter === "Positive ROP" && (r.final ?? 0) > 0) ||
        filter === trend(r) ||
        (filter === "Pending" && pending(r)) ||
        (filter === "Excluded" && excluded(r)) ||
        (filter === "Manual" && rowKey(r) in manual)),
  );
  const currentPage = Math.min(
    page,
    Math.max(0, Math.ceil(visible.length / 50) - 1),
  );
  const selectable = visible.filter((r) => !excluded(r));
  const checkedRows = selectable.filter((r) => checkedKeys.has(rowKey(r)));
  const checkedForConfirmation = tab === "Confirmation Queue" ? checkedRows.filter(canConfirm) : [];
  const allChecked = selectable.length > 0 && checkedRows.length === selectable.length;
  function changed() {
    setCheckedKeys(new Set());
    setConfirm(false);
    setError("");
    setPage(0);
    setManualReview(
      Object.fromEntries(Object.keys(manual).map((k) => [k, true])),
    );
    // Fingerprints reopen only decisions affected by recalculation.
  }
  function decide(target: Result[], exclude: boolean) {
    if (!remark.trim()) {
      setError("Enter a decision remark.");
      return;
    }
    if (!exclude && target.some(hardIssue)) {
      setError("Correct the missing inputs or exclude the affected rows.");
      return;
    }
    const next = { ...decisions };
    for (const r of target)
      next[rowKey(r)] = {
        fingerprint: fingerprints.get(r.sku)!,
        remarks: remark.trim(),
        by: user,
        time: new Date().toISOString(),
        excluded: exclude,
      };
    setDecisions(next);
    setCheckedKeys((previous) => {
      if (!previous.size) return previous;
      const remaining = new Set(previous);
      for (const row of target) remaining.delete(rowKey(row));
      return remaining;
    });
    setConfirm(false);
    setError("");
  }
  async function save(approve: boolean) {
    if (locked || approving || savingDraft) return;
    if (approve) setApproving(true);
    else setSavingDraft(true);
    onSaving(true);
    setError("");
    try {
      const result = await persistReview(batch.id, revision, await compressReview(state), approve);
      if (!result.ok) throw Error(result.error);
      setRevision(result.batch.revision);
      setSaved(state);
      setApproval(result.batch.approvedAt);
      setApprover(result.batch.approver);
      setConfirm(false);
      onSave(result.batch);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the review.");
    } finally {
      setApproving(false);
      setSavingDraft(false);
      onSaving(false);
    }
  }
  async function download() {
    setExporting(true);
    setError("");
    try {
      const { saveRopWorkbook } = await import("@/lib/rop-preview/workbook");
      const data = reviewRows(rows, batch.months, manualReview).map((r, i) => {
        const row = rows[i],
          k = rowKey(row),
          decision = resolved(row) ? decisions[k] : null;
        return {
          ...r,
          "Original priority": original.get(k)?.priority,
          "Original shop eligibility": original.get(k)?.allowed,
          Supplier: row.supplier,
          "ERP instance": row.instance,
          "ERP item version": row.version,
          "Manual adjustment": manual[k],
          Status: excluded(row)
            ? "Excluded"
            : pending(row)
              ? "Pending"
              : approval
                ? "Approved"
                : "Reviewed",
          "Final included ROP": excluded(row) ? null : row.final,
          "Decision remarks": decision?.remarks,
          "Decision by": decision?.by ?? "",
          "Decision time": decision?.time,
          "Transferred to": moves[row.sku],
        };
      });
      saveRopWorkbook(data, calculated, batch.months, {
        Batch: batch.id,
        Name: batch.name,
        Created: batch.created,
        Creator: batch.creator,
        From: batch.months[0],
        Through: batch.months[2],
        Approved: approval,
        "Approved by": approver,
        ...settings,
        ...Object.fromEntries(classified.filter((w) => w.type === "Online").map((w) => [
          `Online % · ${w.instance} · ${w.warehouse}`, allocation.percentages[w.warehouseId],
        ])),
      }, catalogOnly);
    } catch {
      setError("Could not export the review.");
    } finally {
      setExporting(false);
    }
  }
  return (
    <fieldset disabled={approving || savingDraft || savingDefaults} className={styles.review}>
      <div className={styles.batchHeader}>
        <div>
          <h2>{batch.name}</h2>
          <p>{batch.months[0]} – {batch.months[batch.months.length - 1]}{approval && " · Approved by " + user}</p>
        </div>
        {manage && !approval && <Button variant="outline" disabled={!dirty} onClick={() => void save(false)}>
          {savingDraft ? "Saving…" : "Save draft"}
        </Button>}
        <Button onClick={download} disabled={exporting || !!calculation.error || (!rows.length && !catalogOnly.length) || !allocation.valid}>
          <Download size={16} aria-hidden="true" />
          {exporting ? "Exporting…" : "Export all"}
        </Button>
      </div>
      <p role="status">{approval ? "Approved" : dirty ? "Unsaved changes" : "Draft saved"} · Created by {batch.creator}</p>
      <dl className={styles.stats}>
        {[
          ["Products", bySku.size + catalogOnly.length],
          ["Calculated warehouse ROPs", calculated.length],
          ["Pending decisions", pendingRows.length],
          ["Excluded rows", rows.length - included.length],
        ].map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value.toLocaleString()}</dd></div>
        ))}
      </dl>
      {catalogOnly.length > 0 && (
        <details className={styles.scope}>
          <summary>OSF products without a warehouse ROP ({catalogOnly.length.toLocaleString()})</summary>
          <p>{catalogOnlyReason}.</p>
          <ul className="max-h-60 overflow-auto">
            {catalogOnly.map((p) => <li key={p.sku}>{p.sku} · {p.name}</li>)}
          </ul>
        </details>
      )}
      <nav className={styles.tabs} aria-label="ROP views">
        {[
          "Calculated ROPs",
          "ROP review",
          "Confirmation Queue",
          "Settings",
        ].map((t) => (
          <Button
            variant={t === tab ? "default" : "outline"}
            key={t}
            aria-current={t === tab ? "page" : undefined}
            onClick={() => {
              setTab(t);
              setCheckedKeys(new Set());
              setFilter("");
              setSearch("");
              setSelected("");
              setPage(0);
            }}
          >
            {t}
          </Button>
        ))}
      </nav>
      {tab === "Settings" && (
        <fieldset disabled={locked} className={styles.settings}>
          {manage && <div><Button variant="outline" disabled={dirty || !allocation.valid}
            onClick={async () => {
              setSavingDefaults(true);
              onSaving(true);
              try { await useBatchDefaults(batch.id, revision); setDefaultsMessage("Defaults saved for future batches. Reload to use them in setup."); }
              catch { setDefaultsMessage("Could not save defaults. Reopen the latest saved batch and try again."); }
              finally { setSavingDefaults(false); onSaving(false); }
            }}>{savingDefaults ? "Saving defaults..." : "Use saved settings and warehouses as ROP defaults"}</Button>
            {defaultsMessage && <p role="status">{defaultsMessage}</p>}</div>}
          <h3>Calculation rules</h3>
          <div className="flex flex-wrap gap-3">
            {Object.entries(labels).map(([k, label]) => (
              <label key={k}>
                {label}{" "}
                <input
                  className={input + " w-20"}
                  type="number"
                  min="0"
                  value={settings[k as NumericSetting]}
                  onChange={(e) => {
                    changed();
                    setSettings({ ...settings, [k]: Number(e.target.value) });
                  }}
                />
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-4">
            {(
              [
                ["includeNew", "Calculate for Newly Added products"],
                [
                  "resetDiscontinued",
                  "Propose resets for discontinued products",
                ],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={!!settings[key]}
                  onChange={(e) => {
                    changed();
                    setSettings({ ...settings, [key]: e.target.checked });
                  }}
                />{" "}
                {label}
              </label>
            ))}
          </div>
          <h3>Product scope</h3>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { label: "Brand", key: "brand", value: brand, set: setBrand },
                {
                  label: "Supplier",
                  key: "supplier",
                  value: supplier,
                  set: setSupplier,
                },
                {
                  label: "Priority",
                  key: "priority",
                  value: priority,
                  set: setPriority,
                },
              ] as const
            ).map((f) => (
              <label key={f.key}>
                {f.label}{" "}
                <select
                  className={input}
                  value={f.value}
                  onChange={(e) => {
                    changed();
                    f.set(e.target.value);
                  }}
                >
                  <option value="">All</option>
                  {Array.from(
                    new Set(
                      batch.rows
                        .map((r) => r[f.key])
                        .filter((v): v is string => !!v),
                    ),
                  )
                    .sort()
                    .map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                </select>
              </label>
            ))}
            <input
              className={input}
              placeholder="Limit calculation to SKU"
              value={skuScope}
              onChange={(e) => {
                changed();
                setSkuScope(e.target.value);
              }}
            />
          </div>
          <h3>Warehouse classification</h3>
          <div className={styles.warehouseGrid}>
          {warehouses.map((w) => {
            const rule = wh[w.warehouseId] ?? w;
            return (
              <div key={w.warehouseId} className={styles.warehouseSetting}>
                <span>
                  {w.instance} · {w.warehouse}
                </span>
                <select
                  className={input}
                  aria-label="Warehouse type"
                  value={rule.type}
                  onChange={(e) => {
                    changed();
                    setWh({
                      ...wh,
                      [w.warehouseId]: {
                        type: e.target.value as InputRow["type"],
                      },
                    });
                  }}
                >
                  {["Shop", "Online", "Excluded"].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </div>
            );
          })}
          </div>
          <OnlineAllocationFields warehouses={classified} allocation={allocation}
            onChange={(id, percent) => {
              changed();
              setOnlinePercentages((old) => ({ ...old, [id]: percent }));
            }} />
        </fieldset>
      )}
      {tab !== "Settings" && (
        <>
          <div className={styles.workspace}>
          <div className={styles.viewHeader}>
          <h3>{tab}</h3>
          {calculatedView ? (
            <p>
              {new Set(calculated.map((r) => r.sku)).size.toLocaleString()}{" "}
              products ·{" "}
              {calculated
                .filter((r) => (r.final ?? 0) > 0)
                .length.toLocaleString()}{" "}
              positive ROPs
            </p>
          ) : tab === "Confirmation Queue" ? (
            <p>
              {(pendingRows.length - blockedCount).toLocaleString()} ready to confirm ·{" "}
              {blockedCount.toLocaleString()} blocked
            </p>
          ) : (
            <p>
              {included.filter((r) => delta(r) > 0).length} increases ·{" "}
              {included.filter((r) => delta(r) < 0).length} decreases ·{" "}
              {included.filter((r) => trend(r) === "Reset").length} resets
            </p>
          )}
          </div>
          <div className={styles.filters}>
            <label className={styles.search}>
            <Search size={16} aria-hidden="true" />
            <input
              className={input}
              aria-label="Search products, warehouses or issues"
              placeholder="Search products, warehouses or issues"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setCheckedKeys(new Set());
                setPage(0);
              }}
            />
            </label>
            <select
              className={input}
              aria-label="Review filter"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setCheckedKeys(new Set());
                setPage(0);
              }}
            >
              <option value="">All rows</option>
              {(calculatedView
                ? [
                    "Positive ROP",
                    "Increase",
                    "Decrease",
                    "Reset",
                    "Unchanged",
                    "Manual",
                  ]
                : [
                    "Pending",
                    "Manual",
                    "Excluded",
                    "Increase",
                    "Decrease",
                    "Reset",
                    "Unchanged",
                    "No proposal",
                  ]
              ).map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </div>
          {tab === "Confirmation Queue" &&
            !locked &&
            pendingRows.length > 0 && (
              <details className={styles.matching}>
                <summary>Actions for all matching rows</summary>
                <div className="flex flex-wrap gap-2 py-2">
                <Button
                  variant="outline"
                  disabled={!visible.some(canConfirm)}
                  onClick={() =>
                    decide(
                      visible.filter(canConfirm),
                      false,
                    )
                  }
                >
                  Confirm matching eligible rows
                </Button>
                <Button
                  variant="outline"
                  disabled={!visible.some((r) => pending(r) && hardIssue(r))}
                  onClick={() =>
                    decide(
                      visible.filter((r) => pending(r) && hardIssue(r)),
                      true,
                    )
                  }
                >
                  Exclude matching blocked rows
                </Button>
              </div>
              </details>
            )}
          {!locked && (
            <div className={styles.actions} data-active={checkedRows.length > 0}>
              <strong>{checkedRows.length.toLocaleString()} selected</strong>
              <label>
                Decision remark{" "}
                <input
                  className={input}
                  placeholder="Reason for this decision"
                  value={remark}
                  onChange={(e) => setRemark(e.target.value)}
                />
              </label>
              {tab === "Confirmation Queue" && (
                <Button
                  variant="outline"
                  disabled={!checkedForConfirmation.length}
                  onClick={() => decide(checkedForConfirmation, false)}
                >
                  Confirm selected ({checkedForConfirmation.length.toLocaleString()})
                </Button>
              )}
              <Button
                variant="outline"
                disabled={!checkedRows.length}
                onClick={() => decide(checkedRows, true)}
              >
                Exclude selected ({checkedRows.length.toLocaleString()})
              </Button>
            </div>
          )}
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <div className={styles.tableScroll} role="region" aria-label="Warehouse ROP results" tabIndex={0}>
            <table className={styles.table}>
              <thead>
                <tr>
                  {!locked && (
                    <th scope="col" className="p-2 text-left">
                      <label className="inline-flex items-center gap-2 whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={allChecked}
                          disabled={!selectable.length}
                          ref={(node) => {
                            if (node) node.indeterminate = checkedRows.length > 0 && !allChecked;
                          }}
                          onChange={(e) => setCheckedKeys(
                            e.target.checked ? new Set(selectable.map(rowKey)) : new Set(),
                          )}
                        />
                        <span>Select all<span className="sr-only"> {selectable.length.toLocaleString()} matching rows</span></span>
                      </label>
                    </th>
                  )}
                  {[
                    "Product",
                    "Warehouse",
                    "Priority",
                    ...batch.months,
                    "ERP ROP",
                    "Max Sale ROP (before rounding)",
                    "Our ROP (rounded)",
                    "Proposed",
                    "Status",
                    ...(!locked ? ["Actions"] : []),
                  ].map((h) => (
                    <th key={h} className="p-2 text-left">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {!visible.length && (
                  <tr>
                    <td colSpan={(locked ? 8 : 10) + batch.months.length} className="p-3">
                      {search || filter
                        ? "No rows match these filters."
                        : calculatedView
                          ? "No warehouse ROPs are ready yet. Check the Confirmation Queue for outstanding decisions."
                          : "No rows in this view."}
                    </td>
                  </tr>
                )}
                {visible
                  .slice(currentPage * 50, currentPage * 50 + 50)
                  .map((r) => {
                    const k = rowKey(r);
                    const status = excluded(r) ? "Excluded" : resolved(r) ? "Confirmed" : pending(r) ? "Pending" : trend(r);
                    return (
                      <tr data-checked={checkedKeys.has(k) && !excluded(r)} key={k}>
                        {!locked && (
                          <td className="p-2">
                            <input
                              type="checkbox"
                              aria-label={`Select ${r.sku} at ${r.warehouse}`}
                              disabled={excluded(r)}
                              checked={checkedKeys.has(k) && !excluded(r)}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setCheckedKeys((previous) => {
                                  const next = new Set(previous);
                                  if (checked) next.add(k);
                                  else next.delete(k);
                                  return next;
                                });
                              }}
                            />
                          </td>
                        )}
                        <td className={styles.product}>
                          <button
                            onClick={() => {
                              setSelected(r.sku);
                              setOther("");
                            }}
                            className={styles.sku}
                          >
                            {r.sku}
                          </button>
                          <span>{r.name}</span>
                        </td>
                        <td className={styles.location}>{r.warehouse}<small>{r.instance}</small></td>
                        <td><span className={styles.tag}>{r.priority || "Unknown"}</span></td>
                        {r.effective.map((v, i) => (
                          <td className={styles.number} key={i}>{v ?? "Missing"}</td>
                        ))}
                        <td className={styles.number}>{r.current ?? "—"}</td>
                        <td className={styles.number}>{r.unrounded === null ? "—" : ropFormat.format(r.unrounded)}</td>
                        <td className={styles.rounded}>{r.generated ?? "—"}</td>
                        <td>
                          {r.generated === null ? (
                            "—"
                          ) : (
                            <input
                              disabled={locked}
                              className={input + " w-20"}
                              type="number"
                              min="0"
                              aria-label={
                                "Proposed ROP " + r.sku + " " + r.warehouse
                              }
                              key={String(r.final)}
                              defaultValue={r.final ?? ""}
                              onBlur={(e) => {
                                const v = e.target.value.trim();
                                if (v === String(r.final)) return;
                                const n = Number(v);
                                if (v && (!Number.isSafeInteger(n) || n < 0)) {
                                  setError(
                                    "Enter a non-negative whole number.",
                                  );
                                  e.target.value = String(r.final);
                                  return;
                                }
                                const next = { ...manual };
                                if (v === "") delete next[k];
                                else next[k] = n;
                                setManual(next);
                                setConfirm(false);
                                setError("");
                              }}
                            />
                          )}
                        </td>
                        <td>
                          <span className={styles.status} data-status={status}>{status}</span>
                          {reviewReasons(r, manualReview[k]).map(reason => (
                            <small className={styles.issue} key={reason}>{reason}</small>
                          ))}
                        </td>
                          {!locked && (
                            <td><div className={styles.rowActions}>
                              {canConfirm(r) && (
                                <button
                                  className="underline"
                                  onClick={() => decide([r], false)}
                                >
                                  Confirm
                                </button>
                              )}
                              <button
                                className="underline"
                                onClick={() => {
                                  if (resolved(r)) {
                                    const next = { ...decisions };
                                    delete next[k];
                                    setDecisions(next);
                                  } else decide([r], true);
                                }}
                              >
                                {resolved(r) ? "Reopen" : "Exclude"}
                              </button>
                            </div></td>
                          )}
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          <div className={styles.pager}>
            <Button
              variant="outline"
              disabled={!currentPage}
              onClick={() => setPage(currentPage - 1)}
            >
              Previous
            </Button>
            Page {currentPage + 1} of{" "}
            {Math.max(1, Math.ceil(visible.length / 50))}
            <Button
              variant="outline"
              disabled={(currentPage + 1) * 50 >= visible.length}
              onClick={() => setPage(currentPage + 1)}
            >
              Next
            </Button>
          </div>
          </div>
          {!!selectedRows.length && (
            <fieldset
              disabled={locked}
              className={styles.breakdown}
            >
              <legend>
                {selected} · {selectedRows[0].name}
              </legend>
              <ProductBreakdown
                items={selectedRows}
                family={rows.filter((r) => r.base === selectedRows[0].base)}
                months={batch.months}
                multiplier={settings.multiplier}
              />
              <p>
                Base SKU {selectedRows[0].base} · {selectedRows[0].brand} ·{" "}
                {selectedRows[0].supplier}
              </p>
              <div className="flex gap-3">
                  <label>
                    Proposed priority{" "}
                    <select
                      className={input}
                      value={
                        selectedRows.every((r) => r.priority === selectedRows[0].priority)
                          ? selectedRows[0].priority
                          : ""
                      }
                      onChange={(e) => {
                        changed();
                        setRules({
                          ...rules,
                          [selected]: {
                            priority: e.target.value as InputRow["priority"],
                          },
                        });
                      }}
                    >
                      <option value="" disabled>
                        Select
                      </option>
                      {priorities.map(
                        (v) => (
                          <option key={v}>{v}</option>
                        ),
                      )}
                    </select>
                  </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  className={input}
                  aria-label="Replacement product"
                  value={other}
                  onChange={(e) => setOther(e.target.value)}
                >
                  <option value="">Choose replacement</option>
                  {Array.from(bySku)
                    .filter(
                      ([s, list]) =>
                        s !== selected && list[0].base === selectedRows[0].base,
                    )
                    .map(([s]) => (
                      <option key={s}>{s}</option>
                    ))}
                </select>
                <Button
                  variant="outline"
                  disabled={!other}
                  onClick={() => {
                    const next = { ...moves, [selected]: other };
                    try {
                      calculate(inputs, settings, manual, next, allocation);
                      changed();
                      setMoves(next);
                      setOther("");
                    } catch (e) {
                      setError(String(e));
                    }
                  }}
                >
                  Confirm demand transfer
                </Button>
                {moves[selected] && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      const next = { ...moves };
                      delete next[selected];
                      changed();
                      setMoves(next);
                    }}
                  >
                    Undo transfer
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={() => decide(selectedRows, false)}
                >
                  Confirm product
                </Button>
                <Button
                  variant="outline"
                  onClick={() => decide(selectedRows, true)}
                >
                  Exclude product
                </Button>
                <Button
                  variant="outline"
                  onClick={() =>
                    decide(
                      rows.filter((r) => r.base === selectedRows[0].base),
                      true,
                    )
                  }
                >
                  Exclude base SKU
                </Button>
              </div>
            </fieldset>
          )}
          {!locked && manage && (
            <Button
              disabled={
                approving ||
                !!calculation.error ||
                !allocation.valid ||
                !!pendingRows.length ||
                !included.some((r) => r.final !== null)
              }
              onClick={async () => {
                if (!confirm) {
                  setConfirm(true);
                  return;
                }
                await save(true);
              }}
            >
              {confirm ? "Confirm final approval" : "Approve batch"}
            </Button>
          )}
        </>
      )}
      {((tab === "Settings" && error) || calculation.error) && (
        <p role="alert" className="text-destructive">
          {calculation.error || error}
        </p>
      )}
    </fieldset>
  );
}
function ProductBreakdown({
  items,
  family,
  months,
  multiplier,
}: {
  items: Result[];
  family: Result[];
  months: string[];
  multiplier: number;
}) {
  const sum = (rows: Result[], i: number, effective: boolean) =>
    rows.some((r) => (effective ? r.effective : r.sales)[i] === null)
      ? null
      : rows.reduce(
          (total, r) => total + ((effective ? r.effective : r.sales)[i] ?? 0),
          0,
        );
  const combined = months.map((_, i) => sum(items, i, true));
  const reference = combined.every((n) => n !== null)
    ? Math.max(0, ...(combined as number[])) * multiplier
    : null;
  const proposed = items.reduce((n, r) => n + (r.final ?? 0), 0);
  const calculated = items.filter((r) => r.generated !== null);
  const chart = Array.from(new Set(family.map((r) => r.sku))).map((sku) => ({
    sku,
    units: months.map((_, i) =>
      sum(
        family.filter((r) => r.sku === sku),
        i,
        false,
      ),
    ),
  }));
  const peak = Math.max(1, ...chart.flatMap((s) => s.units.map((n) => n ?? 0)));
  return (
    <div className="space-y-2">
      <p>
        Current ERP ROP {items.reduce((n, r) => n + (r.current ?? 0), 0)} ·
        {" "}Max Sale ROP (before rounding){" "}
        {calculated.length ? ropFormat.format(calculated.reduce((n, r) => n + (r.unrounded ?? 0), 0)) : "—"} ·
        {" "}Our ROP (rounded){" "}
        {calculated.length ? calculated.reduce((n, r) => n + (r.generated ?? 0), 0) : "—"} · Proposed{" "}
        {proposed} · Reference {reference ?? "Missing"}
        {reference !== null && reference > 0
          ? " · Difference " +
            ((proposed / reference - 1) * 100).toFixed(1) +
            "%"
          : ""}
      </p>
      <div className="overflow-x-auto">
      <table className="text-sm">
        <caption>Monthly stock units by related SKU</caption>
        <thead>
          <tr>
            <th>SKU</th>
            {months.map((m) => (
              <th key={m}>{m}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {chart.map((s) => (
            <tr key={s.sku}>
              <td>{s.sku}</td>
              {s.units.map((n, i) => (
                <td key={i} className="min-w-24 px-2">
                  {n ?? "Missing"}
                  {n !== null && (
                    <span
                      className="block h-1 bg-primary"
                      style={{ width: (Math.max(0, n) / peak) * 100 + "%" }}
                    />
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}
