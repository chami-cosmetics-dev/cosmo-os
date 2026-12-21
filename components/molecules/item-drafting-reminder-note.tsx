"use client";

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";

/**
 * Yellow note on the Item Drafting dashboard, for managers (the ones who see every tab): this
 * Monday's reminder mail was not sent because Purchasing Approval and Shopify Draft are both empty.
 */
export function ItemDraftingReminderNote({ reloadKey }: { reloadKey?: unknown }) {
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/discontinued-items/weekly-reminder-status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { show?: boolean; message?: string } | null) => {
        if (!cancelled) setMessage(data?.show && data.message ? data.message : "");
      })
      .catch(() => {
        if (!cancelled) setMessage("");
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  if (!message) return null;
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-md border border-yellow-300 bg-yellow-50 px-4 py-3 text-sm text-yellow-900 dark:border-yellow-700/60 dark:bg-yellow-900/20 dark:text-yellow-100"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>{message}</span>
    </div>
  );
}
