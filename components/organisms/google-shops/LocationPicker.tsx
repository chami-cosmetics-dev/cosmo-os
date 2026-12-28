"use client";

import type { ShopLocation, SelectedLocation } from "@/lib/google-shops/types";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { loadEnabledLocations } from "@/lib/google-shops/client-data";
import { errorMessage } from "@/lib/google-shops/types";

/**
 * LocationPicker
 * Fetches saved (enabled) GBP locations from Cosmo and renders a dropdown.
 *
 * Props:
 *   value    – currently selected location object { locationName, email, displayName }
 *   onChange – called with the selected location object (or null)
 */
export default function LocationPicker({ value, onChange, disabled = false }: { value: SelectedLocation | null; onChange: (location: SelectedLocation | null) => void; disabled?: boolean }) {
  const [locations, setLocations] = useState<ShopLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const inputId = useId();

  useEffect(() => {
    let cancelled = false;
    loadEnabledLocations()
      .then((rows) => { if (!cancelled) setLocations(rows); })
      .catch((err) => { if (!cancelled) setError(errorMessage(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [retry]);

  if (loading) {
    return (
      <div role="status" className="flex items-center gap-2 rounded-lg border bg-muted px-3 py-2 text-sm text-muted-foreground">
        <Loader2 aria-hidden className="size-4 animate-spin" />
        Loading locations…
      </div>
    );
  }

  if (error) return (
    <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
      <p role="alert" className="text-sm text-destructive">{error}</p>
      <Button type="button" variant="outline" disabled={disabled} onClick={() => { setLoading(true); setError(""); setRetry((value) => value + 1); }}>Retry</Button>
    </div>
  );

  if (locations.length === 0) {
    return (
      <div className="flex items-center gap-2 rounded-lg border bg-muted px-3 py-2 text-sm text-muted-foreground">
        <svg
          className="size-4 shrink-0"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"
          />
        </svg>
        No locations connected.{" "}
        <Link href="/dashboard/google-shops/connect" className="text-primary underline font-medium">
          Connect locations →
        </Link>
      </div>
    );
  }

  return (
    <div>
      <label htmlFor={inputId} className="block text-sm font-medium text-foreground mb-1">Location</label>
      <select
        id={inputId}
        disabled={disabled}
        value={value?.id ?? ""}
        onChange={(e) => {
          const loc = locations.find((l) => l.id === e.target.value);
          onChange(
            loc
              ? {
                id: loc.id,
                locationName: loc.location_name,
                email: loc.google_email,
                displayName: loc.display_name,
                address: loc.address,
              }
              : null,
          );
        }}
        required
        className="w-full rounded-md border border-input px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50 min-w-0 bg-background text-foreground"
      >
        <option value="">Select a location…</option>
        {locations.map((loc) => (
          <option key={loc.id} value={loc.id}>
            {loc.display_name}
            {loc.address ? ` — ${loc.address}` : ""}
          </option>
        ))}
      </select>
      <p className="text-[11px] text-muted-foreground mt-1">
        Manage locations in{" "}
        <Link href="/dashboard/google-shops/connect" className="text-primary hover:underline">
          GBP Connect
        </Link>
      </p>
    </div>
  );
}
