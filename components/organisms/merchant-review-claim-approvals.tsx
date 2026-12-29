"use client";
import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { notify } from "@/lib/notify";
import { readMerchantReviewResponse } from "@/lib/merchant-review-response";
import { formatAppDateTime } from "@/lib/format-datetime";

type ClaimRequest = {
  id: string; orderId: string; orderReference: string | null; sku: string | null; productTitle: string;
  reviewId: string; reviewerName: string; cosmoCustomerName: string | null; reviewTitle: string; reviewContent: string; rating: number;
  claimReason: string | null; status: string; createdAt: string; requestedBy: string; canDecide: boolean;
  decidedAt: string | null; decidedBy: string | null; decisionReason: string | null;
};
type DecisionResult = { error?: string; orderId: string; orderReviewWarning?: string; orderReview?: { reviewStatus: "reviewed"; reviewMarkedAt: string; updatedAt: string } | null };

export function MerchantReviewClaimApprovals({ onDecision }: { onDecision: (result: DecisionResult) => void }) {
  const [status, setStatus] = useState("pending_approval");
  const [page, setPage] = useState(1);
  const [requests, setRequests] = useState<ClaimRequest[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    setBusy("load"); setLoaded(false);
    try {
      const response = await fetch(`/api/admin/merchant-reviews/claim-approvals?${new URLSearchParams({ status, page: String(page) })}`);
      const data = await readMerchantReviewResponse<{ requests: ClaimRequest[]; hasMore: boolean; error?: string }>(response);
      if (!response.ok) throw new Error(data.error);
      setRequests(data.requests); setHasMore(data.hasMore); setLoaded(true);
    } catch (error) { notify.error(error instanceof Error ? error.message : "Could not load claim approvals."); }
    finally { setBusy(null); }
  }, [page, status]);
  useEffect(() => { void load(); }, [load]);
  async function decide(id: string, decision: "approve" | "reject") {
    if (busy) return;
    setBusy(`${id}:${decision}`);
    try {
      const response = await fetch("/api/admin/merchant-reviews/claim-approvals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, decision, reason: notes[id] ?? "" }) });
      const data = await readMerchantReviewResponse<DecisionResult>(response);
      if (!response.ok) throw new Error(data.error);
      notify.success(decision === "approve" ? "Claim approved." : "Claim rejected. The review is available to claim again.");
      if (data.orderReviewWarning) notify.error(data.orderReviewWarning);
      onDecision(data);
      await load();
    } catch (error) { notify.error(error instanceof Error ? error.message : "Could not save the decision."); }
    finally { setBusy(null); }
  }
  return <Card>
    <CardHeader><CardTitle>Claim approval</CardTitle><CardDescription>Review claims where the customer’s first name does not match. Another approver must decide your own requests.</CardDescription></CardHeader>
    <CardContent className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label>Status <select aria-label="Claim approval status" className="ml-2 rounded border bg-background p-2" value={status} disabled={Boolean(busy)} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="pending_approval">Pending approval</option><option value="claimed">Approved</option><option value="rejected">Rejected</option></select></label>
        <Button variant="outline" disabled={Boolean(busy)} onClick={() => void load()}>{busy === "load" ? <><Loader2 aria-hidden className="size-4 animate-spin" />Loading…</> : "Refresh"}</Button>
      </div>
      {loaded && requests.length === 0 && <p className="text-sm text-muted-foreground">No claims in this section.</p>}
      {loaded && requests.map((claim) => <article key={claim.id} className="space-y-3 rounded-lg border p-4">
        <div><h3 className="font-semibold">{claim.productTitle} · {claim.sku || "No SKU"}</h3><p className="text-sm text-muted-foreground">Invoice {claim.orderReference || claim.orderId} · Review #{claim.reviewId} · Requested by {claim.requestedBy} · {formatAppDateTime(claim.createdAt)}</p></div>
        <dl className="grid gap-3 sm:grid-cols-2"><div><dt className="text-sm text-muted-foreground">Order customer name</dt><dd className="font-medium">{claim.cosmoCustomerName || "Missing customer name"}</dd></div><div><dt className="text-sm text-muted-foreground">TrustShop reviewer name</dt><dd className="font-medium">{claim.reviewerName || "Missing reviewer name"}</dd></div></dl>
        <div><p className="text-sm font-medium">Reason for claiming</p><p className="whitespace-pre-wrap text-sm">{claim.claimReason || "No reason provided"}</p></div>
        <div className="rounded bg-muted/40 p-3"><p className="font-medium">{claim.rating}/5 · {claim.reviewTitle}</p><p className="whitespace-pre-wrap text-sm">{claim.reviewContent}</p></div>
        {claim.status === "pending_approval" ? claim.canDecide ? <>
          <label className="block space-y-1 text-sm">Decision note (optional)<Textarea disabled={Boolean(busy)} maxLength={2000} value={notes[claim.id] ?? ""} onChange={(e) => setNotes((current) => ({ ...current, [claim.id]: e.target.value }))} /></label>
          <div className="flex gap-2">{(["approve", "reject"] as const).map((decision) => <Button key={decision} variant={decision === "approve" ? "default" : "outline"} disabled={Boolean(busy)} onClick={() => void decide(claim.id, decision)}>{busy === `${claim.id}:${decision}` ? <><Loader2 aria-hidden className="size-4 animate-spin" />{decision === "approve" ? "Approving…" : "Rejecting…"}</> : decision === "approve" ? "Accept claim" : "Reject claim"}</Button>)}</div>
        </> : <p className="text-sm text-muted-foreground">Waiting for another approver to decide your request.</p> : <p className="text-sm">{claim.status === "claimed" ? "Approved" : "Rejected"} by {claim.decidedBy || "Unknown user"}{claim.decidedAt ? ` · ${formatAppDateTime(claim.decidedAt)}` : ""}{claim.decisionReason ? ` — ${claim.decisionReason}` : ""}</p>}
      </article>)}
      <div className="flex items-center gap-3"><Button variant="outline" disabled={Boolean(busy) || page === 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm">Page {page}</span><Button variant="outline" disabled={Boolean(busy) || !loaded || !hasMore} onClick={() => setPage(page + 1)}>Next</Button></div>
    </CardContent>
  </Card>;
}
