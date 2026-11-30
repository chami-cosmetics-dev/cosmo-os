"use client";

import { useState } from "react";

type Page = {
  payload: { contractVersion: string; cosmoCompanyId: string; observedAt: string; items: unknown[] };
  next: string | null;
  skipped: { sku: string; reason: string }[];
};

export function SupplierPortalCatalogueExport({ locations }: {
  locations: readonly { id: string; name: string }[];
}) {
  const [preferredLocation, setPreferredLocation] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);

  async function downloadCatalogue() {
    setPending(true);
    setMessage("");
    setFailed(false);
    try {
      const pages: Page[] = [];
      let after: string | null = null;
      do {
        const query: URLSearchParams = new URLSearchParams();
        if (preferredLocation) query.set("preferredLocation", preferredLocation);
        if (after) query.set("after", after);
        const response = await fetch(`/api/admin/product-items/supplier-portal-catalogue?${query}`, { cache: "no-store" });
        if (!response.ok) throw new Error("Catalogue export failed.");
        const page: Page = await response.json();
        if (!Array.isArray(page.payload?.items) || !Array.isArray(page.skipped) ||
            (page.next !== null && (typeof page.next !== "string" || !page.next || page.next === after))) {
          throw new Error("Invalid catalogue page.");
        }
        pages.push(page);
        after = page.next;
      } while (after);
      const count = pages.reduce((total, page) => total + page.payload.items.length, 0);
      const skipped = pages.reduce((total, page) => total + page.skipped.length, 0);
      const file = new Blob([JSON.stringify({ pages })], { type: "application/json" });
      const href = URL.createObjectURL(file);
      try {
        const link = document.createElement("a");
        link.href = href;
        link.download = "cosmo-supplier-portal-catalogue.json";
        link.click();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(href), 30_000);
      }
      setMessage(`Exported ${count} items. ${skipped} need review.`);
    } catch {
      setFailed(true);
      setMessage("The catalogue export could not finish. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="mb-4 space-y-2 rounded-lg border p-3" aria-busy={pending}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">
          Catalogue source for SKUs at several locations
          <select disabled={pending} className="min-h-11 rounded-md border bg-background px-3"
            value={preferredLocation} onChange={(event) => setPreferredLocation(event.target.value)}>
            <option value="">Review conflicting locations</option>
            {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
          </select>
        </label>
        <button type="button" disabled={pending} className="min-h-11 rounded-md border px-3 text-sm disabled:opacity-60"
          onClick={() => void downloadCatalogue()}>
          {pending ? "Exporting catalogue…" : "Export Supplier Portal catalogue"}
        </button>
      </div>
      {message ? <p role={failed ? "alert" : "status"} className="text-sm">{message}</p> : null}
    </section>
  );
}
