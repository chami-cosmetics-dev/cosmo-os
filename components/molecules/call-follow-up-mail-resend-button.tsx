"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { notify } from "@/lib/notify";

export function CallFollowUpMailResendButton({
  logId,
  merchantName,
  successMessage,
  onDone,
}: {
  logId: string;
  merchantName: string;
  /** Toast on success; default "Mail resent to <merchant>". */
  successMessage?: string;
  onDone?: () => void;
}) {
  const [loading, setLoading] = useState(false);

  async function handleResend() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/call-follow-up-mail-resend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logId }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (res.ok && data.ok) notify.success(successMessage ?? `Mail resent to ${merchantName}`);
      else notify.error(`Resend failed — ${data.message ?? "the mail was not sent"}`);
      onDone?.();
    } catch {
      notify.error("Network error — could not resend mail");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={loading}
      onClick={() => void handleResend()}
      className="h-7 gap-1.5 border-border/70 bg-background/85 text-xs"
    >
      <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} />
      Resend
    </Button>
  );
}
