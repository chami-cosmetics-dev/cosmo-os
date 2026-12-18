"use client";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { notify } from "@/lib/notify";
import { readMerchantReviewResponse } from "@/lib/merchant-review-response";

// Temporary pause until TrustShop resolves its Cloudflare block and re-enabling is requested.
const REVIEW_POSTING_PAUSED = true;

type Review = { id: string; name: string; title: string; content: string; star: number; createdAt: string; page: number; claimedBy: string | null; claimStatus?: string | null };
type CurrentReview = { status: string; reviewId: string | null; claimedBy?: string | null };
type Listing = { reviews: Review[]; nextPage: number | null; current: CurrentReview | null };
type ProductChoice = { id: string; sku: string; title: string; variant: string | null };
export function TrustShopItemActions({ orderId, itemId, title, customerName, email, disabled, onOrderReviewed, initialReview }: {
  orderId: string; itemId?: string; title: string; customerName: string; email: string; disabled: boolean;
  onOrderReviewed?: (orderId: string, review: { reviewStatus: "reviewed"; reviewMarkedAt: string; updatedAt: string }) => void;
  initialReview?: CurrentReview | null;
}) {
  const [mode, setMode] = useState<"review" | "claim" | null>(null);
  const [busyAction, setBusyAction] = useState<"products" | "status" | "reviews" | "submitting" | "claiming" | null>(null);
  const [claimingReviewId, setClaimingReviewId] = useState<string | null>(null);
  const [claimReason, setClaimReason] = useState("");
  const [submissionError, setSubmissionError] = useState("");
  const busy = busyAction !== null;
  const busyLabel = busyAction === "products" ? "Searching products…" : busyAction === "status" ? "Checking review status…"
    : busyAction === "reviews" ? "Loading reviews…" : busyAction === "claiming" ? "Claiming review…" : "Submitting review…";
  const [ready, setReady] = useState(false);
  const [current, setCurrent] = useState<CurrentReview | null>(null);
  const savedReview = current ?? initialReview;
  const itemComplete = Boolean(itemId && savedReview && ["submitted", "claimed", "pending_approval"].includes(savedReview.status));
  const [reviews, setReviews] = useState<Review[]>([]);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [activeSearch, setActiveSearch] = useState("");
  const [skuSearch, setSkuSearch] = useState("");
  const [products, setProducts] = useState<ProductChoice[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<ProductChoice | null>(null);
  const [productsSearched, setProductsSearched] = useState(false);
  const [productsTruncated, setProductsTruncated] = useState(false);
  const [form, setForm] = useState({ name: customerName, email, title: "", content: "", star: 5 });
  const endpoint = itemId ? `/api/admin/merchant-reviews/orders/${orderId}/items/${itemId}/trustshop` : `/api/admin/merchant-reviews/orders/${orderId}/trustshop`;
  const hasProduct = Boolean(itemId || selectedProduct);
  async function findProducts() {
    if (!skuSearch.trim()) return;
    setBusyAction("products");
    setProducts([]); setProductsSearched(false); setProductsTruncated(false);
    try {
      const response = await fetch(endpoint + "?" + new URLSearchParams({ action: "products", search: skuSearch.trim() }));
      const data = await readMerchantReviewResponse<{ products: ProductChoice[]; truncated: boolean; error?: string }>(response);
      if (!response.ok) throw new Error(data.error);
      setProducts(data.products); setProductsTruncated(data.truncated); setProductsSearched(true);
    } catch (error) { notify.error(error instanceof Error ? error.message : "Could not search products"); }
    finally { setBusyAction(null); }
  }
  async function load(loadMode: "review" | "claim", page = 1, term = search, append = false, product = selectedProduct) {
    if (!itemId && !product) return;
    setBusyAction(loadMode === "review" ? "status" : "reviews");
    try {
      const query = new URLSearchParams(loadMode === "review" ? { statusOnly: "1" } : { page: String(page), search: term });
      if (!itemId && product) query.set("productItemId", product.id);
      const response = await fetch(endpoint + "?" + query);
      const data = await readMerchantReviewResponse<Listing & { error?: string }>(response);
      if (!response.ok) throw new Error(data.error);
      const listing = data as Listing;
      setReviews((previous) => append ? [...previous, ...listing.reviews].filter((row, index, all) => all.findIndex((r) => r.id === row.id) === index) : listing.reviews);
      setNextPage(listing.nextPage); setCurrent(listing.current); setReady(true); setActiveSearch(term);
    } catch (error) { notify.error(error instanceof Error ? error.message : "Could not load review details"); }
    finally { setBusyAction(null); }
  }
  function open(value: "review" | "claim") {
    if (value === "review" && REVIEW_POSTING_PAUSED) return;
    setSubmissionError("");
    setClaimReason("");
    setMode(value); setReady(false); setSearch(""); setReviews([]); setNextPage(null); setCurrent(null);
    if (itemId) void load(value, 1, "");
    else { setSelectedProduct(null); setSkuSearch(""); setProducts([]); setProductsSearched(false); setProductsTruncated(false); }
  }
  function chooseProduct(product: ProductChoice) {
    setSubmissionError("");
    setClaimReason("");
    setSelectedProduct(product); setCurrent(null); setReady(false); setReviews([]); setSearch(""); setNextPage(null);
    setForm({ name: customerName, email, title: "", content: "", star: 5 });
    if (mode) void load(mode, 1, "", false, product);
  }
  async function submit(body: { action: "review"; name: string; email: string; title: string; content: string; star: number; customer_display_name: string }
    | { action: "claim"; reviewId: string; page: number; reason: string }) {
    if (!hasProduct || busy || !ready) return;
    if (body.action === "review" && REVIEW_POSTING_PAUSED) return;
    setSubmissionError("");
    setBusyAction(body.action === "review" ? "submitting" : "claiming");
    setClaimingReviewId(body.action === "claim" ? body.reviewId : null);
    try {
      const target = !itemId && selectedProduct ? endpoint + "?" + new URLSearchParams({ productItemId: selectedProduct.id }) : endpoint;
      const response = await fetch(target, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await readMerchantReviewResponse<CurrentReview & { error?: string; orderReviewWarning?: string;
        orderReview?: { reviewStatus: "reviewed"; reviewMarkedAt: string; updatedAt: string } }>(response);
      if (!response.ok) throw new Error(data.error);
      setCurrent({ status: data.status, reviewId: data.reviewId }); setMode(null);
      notify.success(data.status === "pending_approval" ? "Claim sent for approval because the first names do not match." : data.status === "claimed" ? "Review claimed" : "Review submitted to TrustShop");
      if (data.orderReview) {
        onOrderReviewed?.(orderId, data.orderReview);
        notify.success("All invoice items reviewed. Order marked as Reviewed.");
      }
      if (data.orderReviewWarning) notify.error(data.orderReviewWarning);
    } catch (error) {
      setReady(false);
      const message = error instanceof Error ? error.message : "Could not save review";
      setSubmissionError(message); notify.error(message);
    }
    finally { setBusyAction(null); setClaimingReviewId(null); }
  }
  return <>
    {itemComplete ? <div className="text-sm">
      <p className="font-medium">{savedReview?.status === "pending_approval" ? "Awaiting claim approval" : savedReview?.status === "claimed" ? "Claimed" : "Reviewed"}</p>
      {savedReview?.claimedBy && <p className="text-muted-foreground">{savedReview.claimedBy}</p>}
    </div> : <div className="flex gap-2"><Button size="sm" variant="outline" disabled={REVIEW_POSTING_PAUSED || disabled || busy} title={REVIEW_POSTING_PAUSED ? "Temporarily unavailable while TrustShop fixes its Cloudflare block." : undefined} onClick={() => open("review")}>Review</Button><Button size="sm" variant="outline" disabled={disabled || busy} onClick={() => open("claim")}>Claim</Button></div>}
    <Dialog open={mode !== null} onOpenChange={(open) => { if (!open && !busy) setMode(null); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader><DialogTitle>{mode === "review" ? "Write a product review" : "Claim a product review"}</DialogTitle><DialogDescription>{title}</DialogDescription></DialogHeader>
        {submissionError && <p role="alert" className="rounded border border-destructive p-3 text-sm text-destructive">{submissionError}</p>}
        {busy && <p role="status" className="flex items-center gap-2 text-sm"><Loader2 aria-hidden className="size-4 animate-spin" />{busyLabel}</p>}
        {!itemId && <div className="space-y-3 rounded border p-3">
          {selectedProduct ? <>
            <p className="font-medium">{selectedProduct.sku} — {selectedProduct.title}</p>
            {selectedProduct.variant && <p className="text-sm text-muted-foreground">{selectedProduct.variant}</p>}
            <Button type="button" variant="outline" disabled={busy} onClick={() => { setSelectedProduct(null); setCurrent(null); setReady(false); setReviews([]); setNextPage(null); }}>Choose another SKU</Button>
          </> : <>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void findProducts(); }}>
              <Input aria-label="Search SKU or product name" placeholder="Search SKU or product name" value={skuSearch} maxLength={200} disabled={busy} onChange={(e) => setSkuSearch(e.target.value)} />
              <Button type="submit" disabled={busy || !skuSearch.trim()}>{busyAction === "products" ? "Searching…" : "Search"}</Button>
            </form>
            <div className="max-h-60 space-y-2 overflow-y-auto">
              {products.map((product) => <button type="button" key={product.id} disabled={busy} onClick={() => chooseProduct(product)} className="block w-full rounded border p-3 text-left hover:bg-muted disabled:opacity-50">
                <span className="block font-medium">{product.sku}</span><span className="block text-sm">{product.title}{product.variant ? ` — ${product.variant}` : ""}</span>
              </button>)}
            </div>
            {productsSearched && !products.length && <p className="text-sm text-muted-foreground">No matching SKUs in this store.</p>}
            {productsTruncated && <p className="text-sm text-muted-foreground">Showing the first 50 matches. Refine your search if the SKU is missing.</p>}
          </>}
        </div>}
        {hasProduct && (current && ready ? <div className="space-y-2 text-sm">
          <p>{current.status === "pending_approval" ? "This claim is awaiting approval in Admin Tools." : `This item already has a review record: ${current.status}.`} {current.status === "uncertain" ? "Check TrustShop before another submission." : ""}</p>
          {current.reviewId && <p>Review #{current.reviewId}</p>}
          {current.claimedBy && <p>{current.status === "pending_approval" ? "Requested by" : current.status === "claimed" ? "Claimed by" : "Submitted by"} {current.claimedBy}</p>}
        </div> : mode === "review" ? <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit({ action: "review", ...form, customer_display_name: "first_name_last_name" }); }}>
          <fieldset disabled={REVIEW_POSTING_PAUSED || busy || !ready} className="space-y-4">
            <label className="block space-y-1">Reviewer name<Input required maxLength={200} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="block space-y-1">Reviewer email<Input required type="email" maxLength={255} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label className="block space-y-1">Rating<select className="h-10 w-full rounded border bg-background px-3" value={form.star} onChange={(e) => setForm({ ...form, star: Number(e.target.value) })}>{[1,2,3,4,5].map((n) => <option key={n} value={n}>{n} star{n === 1 ? "" : "s"}</option>)}</select></label>
            <label className="block space-y-1">Title (optional)<Input maxLength={100} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
            <label className="block space-y-1">Review<Textarea required maxLength={4000} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} /></label>
            <Button type="submit">{busyAction === "submitting" ? <><Loader2 aria-hidden className="size-4 animate-spin" />Submitting…</> : "Submit review"}</Button>
          </fieldset>
        </form> : <>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void load("claim", 1, search); }}><Input aria-label="Search reviewer name" placeholder="Search reviewer name" disabled={busy} value={search} onChange={(e) => setSearch(e.target.value)} /><Button disabled={busy}>{busyAction === "reviews" ? "Loading…" : "Search"}</Button></form>
          <label className="block space-y-1">Reason for claiming<Textarea required maxLength={2000} disabled={busy} value={claimReason} onChange={(e) => setClaimReason(e.target.value)} placeholder="Explain why this review belongs to this customer." /></label>
          <p className="text-sm text-muted-foreground">If the first name differs from the saved order customer name, the claim needs approval.</p>
          {reviews.map((review) => <div key={review.id} className="space-y-2 rounded border p-3"><p className="font-medium">{review.name} · {review.star}/5</p><p className="text-sm">{review.title}</p><p className="whitespace-pre-wrap text-sm">{review.content}</p>{review.claimedBy && <p className="text-sm font-medium">{review.claimStatus === "pending_approval" ? "Awaiting approval · Requested by" : "Claimed by"} {review.claimedBy}</p>}<Button size="sm" disabled={busy || !ready || !claimReason.trim() || Boolean(review.claimedBy)} onClick={() => void submit({ action: "claim", reviewId: review.id, page: review.page, reason: claimReason })}>{claimingReviewId === review.id ? <><Loader2 aria-hidden className="size-4 animate-spin" />Claiming…</> : review.claimStatus === "pending_approval" ? "Awaiting approval" : review.claimedBy ? "Claimed" : "Claim"}</Button></div>)}
          {ready && !busy && reviews.length === 0 && <p className="text-sm text-muted-foreground">No matching reviews on these pages.</p>}
          {nextPage && <Button variant="outline" disabled={busy} onClick={() => void load("claim", nextPage, activeSearch, true)}>{busyAction === "reviews" ? "Loading…" : "Search more reviews"}</Button>}
        </>)}
        {hasProduct && !ready && !busy && <Button variant="outline" onClick={() => { if (mode) void load(mode, 1, search); }}>Retry loading</Button>}
      </DialogContent>
    </Dialog>
  </>;
}

