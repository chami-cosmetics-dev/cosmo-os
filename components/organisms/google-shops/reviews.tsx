"use client";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { notify } from "@/lib/notify";
import { loadReviewPrompt } from "@/lib/google-shops/client-data";

import type { Review } from "@/lib/google-shops/types";
import { errorMessage } from "@/lib/google-shops/types";

import { useEffect, useState, useCallback, useRef } from "react";
import Link from "next/link";

const AI_MODEL_KEY = "gbp_gemini_model";
const MODEL_USAGE_KEY = "gbp_model_usage";

const GEMINI_MODELS = [
  {
    id: "gemini-3.5-flash",
    label: "3.5 Flash",
    badgeColor: "bg-violet-100 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300",
    description: "Latest · capable",
    rpd: 20,
    rpm: 5,
  },
  {
    id: "gemini-3.1-flash-lite",
    label: "3.1 Flash-Lite",
    badgeColor: "bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300",
    description: "Newest · fastest",
    rpd: 500,
    rpm: 15,
  },
  {
    id: "gemini-3.0-flash",
    label: "3.0 Flash",
    badgeColor: "bg-teal-100 text-teal-700",
    description: "Fast · reliable",
    rpd: 20,
    rpm: 5,
  },
  {
    id: "gemini-2.5-flash",
    label: "2.5 Flash",
    badgeColor: "bg-sky-100 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300",
    description: "Stable · grounded",
    rpd: 20,
    rpm: 5,
  },
  {
    id: "gemini-2.5-flash-lite",
    label: "2.5 Flash-Lite",
    badgeColor: "bg-muted text-muted-foreground",
    description: "Lite · low-cost",
    rpd: 20,
    rpm: 10,
  },
];
const DEFAULT_MODEL = GEMINI_MODELS[0].id;

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}
function loadRawUsage(): Record<string, { date: string; used: number }> {
  try {
    return JSON.parse(localStorage.getItem(MODEL_USAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
}
function readUsageToday() {
  const raw = loadRawUsage();
  const today = todayStr();
  const out: Record<string, number> = {};
  for (const m of GEMINI_MODELS) {
    const e = raw[m.id];
    out[m.id] = (e?.date === today ? e.used : 0) ?? 0;
  }
  return out;
}
function persistIncrement(modelId: string) {
  const raw = loadRawUsage();
  const today = todayStr();
  const e = raw[modelId];
  raw[modelId] = { date: today, used: (e?.date === today ? (e.used ?? 0) : 0) + 1 };
  localStorage.setItem(MODEL_USAGE_KEY, JSON.stringify(raw));
  return raw[modelId].used;
}

const DEFAULT_INSTRUCTION =
  "You are a professional customer relations manager for a cosmetics showroom. " +
  "When generating replies, identify any brand entities mentioned (e.g. CeraVe, The Ordinary, La Roche-Posay) " +
  "and ensure they are linked to the location's physical presence to improve local AI search relevance. " +
  "Keep replies warm, concise (3-4 sentences), and end with an invitation to visit again.";

const STAR_MAP: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const STAR_OPTIONS = [5, 4, 3, 2, 1];
const LONG_UNREPLIED_MIN_CHARS = 450;

function starCount(rating: string) {
  return STAR_MAP[rating] ?? 0;
}

function reviewTextLength(review: Review) {
  return (review.comment ?? "").trim().length;
}

function isLongUnreplied(review: Review) {
  return !review.reviewReply && reviewTextLength(review) > LONG_UNREPLIED_MIN_CHARS;
}

function Stars({ rating }: { rating: string }) {
  const count = starCount(rating);
  return (
    <span className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map((i) => (
        <svg
          key={i}
          className={`w-3.5 h-3.5 ${i <= count ? "text-amber-400" : "text-muted-foreground"}`}
          fill="currentColor"
          viewBox="0 0 20 20"
        >
          <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
        </svg>
      ))}
    </span>
  );
}

function formatDate(ts: string | undefined) {
  if (!ts) return "";
  return new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function formatSeconds(seconds: number) {
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export default function ReviewsPage({ canManage }: { canManage: boolean }) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [fetchErrors, setFetchErrors] = useState<string[]>([]);
  const [reviewView, setReviewView] = useState("unresponded");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [filter, setFilter] = useState("all");
  const [starFilter, setStarFilter] = useState(new Set<number>());
  const [selected, setSelected] = useState(new Set<string>());
  const [instruction, setInstruction] = useState(DEFAULT_INSTRUCTION);
  const [showSettings, setShowSettings] = useState(false);
  const [instructionDraft, setInstructionDraft] = useState(DEFAULT_INSTRUCTION);
  const [autoResponding, setAutoResponding] = useState(false);
  const [autoProgress, setAutoProgress] = useState({ done: 0, total: 0 });
  const [autoErrors, setAutoErrors] = useState<string[]>([]);
  const [autoRateLimitReview, setAutoRateLimitReview] = useState("");
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [reviewQueue, setReviewQueue] = useState<Review[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [currentReply, setCurrentReply] = useState("");
  const [generatingReply, setGeneratingReply] = useState(false);
  const [postingReply, setPostingReply] = useState(false);
  const [postError, setPostError] = useState("");
  const [rateLimitUntil, setRateLimitUntil] = useState<Date | null>(null); // Date object
  const [rateLimitSecsLeft, setRateLimitSecsLeft] = useState(0);
  const [serviceUnavailable, setServiceUnavailable] = useState(false);
  const [savingInstruction, setSavingInstruction] = useState(false);
  const [promptLoading, setPromptLoading] = useState(true);
  const [promptError, setPromptError] = useState("");
  const [promptRetry, setPromptRetry] = useState(0);
  const promptUnavailable = promptLoading || !!promptError;
  const [geminiModel, setGeminiModel] = useState(DEFAULT_MODEL);
  const [modelUsage, setModelUsage] = useState<Record<string, number>>({});
  const [showReviewCustomPrompt, setShowReviewCustomPrompt] = useState(false);
  const [reviewCustomPromptDraft, setReviewCustomPromptDraft] = useState("");
  const reviewFetchIdRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    loadReviewPrompt().then((value) => {
      if (!cancelled) {
        setInstruction(value || DEFAULT_INSTRUCTION);
        setInstructionDraft(value || DEFAULT_INSTRUCTION);
      }
    }).catch((error) => {
      if (!cancelled) setPromptError(errorMessage(error));
    }).finally(() => {
      if (!cancelled) setPromptLoading(false);
    });
    return () => { cancelled = true; };
  }, [promptRetry]);

  useEffect(() => {
    const savedModel = localStorage.getItem(AI_MODEL_KEY);
    if (savedModel && GEMINI_MODELS.some((m) => m.id === savedModel)) {
      setGeminiModel(savedModel);
    }
    setModelUsage(readUsageToday());
  }, []);

  useEffect(() => {
    const refreshModelUsage = () => setModelUsage(readUsageToday());
    window.addEventListener("focus", refreshModelUsage);
    window.addEventListener("storage", refreshModelUsage);
    document.addEventListener("visibilitychange", refreshModelUsage);
    return () => {
      window.removeEventListener("focus", refreshModelUsage);
      window.removeEventListener("storage", refreshModelUsage);
      document.removeEventListener("visibilitychange", refreshModelUsage);
    };
  }, []);

  // Countdown ticker for rate-limit banner
  useEffect(() => {
    if (!rateLimitUntil) return;
    const tick = () => {
      const left = Math.ceil((rateLimitUntil.getTime() - Date.now()) / 1000);
      if (left <= 0) {
        setRateLimitUntil(null);
        setRateLimitSecsLeft(0);
      } else setRateLimitSecsLeft(left);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [rateLimitUntil]);

  const loadReviews = useCallback(
    async ({ signal }: { signal?: AbortSignal } = {}) => {
      const fetchId = reviewFetchIdRef.current + 1;
      reviewFetchIdRef.current = fetchId;
      setLoading(true);
      setError("");
      if (startDate && endDate && startDate > endDate) {
        setReviews([]);
        setFetchErrors([]);
        setSelected(new Set<string>());
        setError("Start date must be before or equal to end date.");
        setLoading(false);
        return;
      }
      try {
        const params = new URLSearchParams({ view: reviewView === "all" ? "all" : "unresponded" });
        if (startDate) params.set("startDate", startDate);
        if (endDate) params.set("endDate", endDate);
        const res = await fetch(`/api/google-shops/reviews?${params}`, { cache: "no-store", signal });
        const data = await res.json().catch(() => ({}));
        if (signal?.aborted || fetchId !== reviewFetchIdRef.current) return;
        if (!res.ok) throw new Error(data.error ?? "Failed to load reviews");
        setReviews(data.reviews ?? []);
        setFetchErrors(data.fetchErrors ?? []);
        setSelected(new Set<string>());
      } catch (err) {
        if ((err instanceof Error && err.name === "AbortError") || signal?.aborted || fetchId !== reviewFetchIdRef.current) return;
        setError(errorMessage(err));
        setFetchErrors([]);
      } finally {
        if (!signal?.aborted && fetchId === reviewFetchIdRef.current) setLoading(false);
      }
    },
    [endDate, reviewView, startDate],
  );

  useEffect(() => {
    const controller = new AbortController();
    loadReviews({ signal: controller.signal });
    return () => controller.abort();
  }, [loadReviews]);

  const locations = [...new Map(reviews.map((r) => [r.locationName, r.locationDisplayName])).entries()].map(
    ([locationName, displayName]) => ({ locationName, displayName }),
  );
  const invalidDateRange = startDate && endDate && startDate > endDate;
  const locationFilteredReviews =
    filter === "all" ? reviews : reviews.filter((r) => r.locationName === filter);
  const viewFilteredReviews =
    reviewView === "long-unreplied"
      ? locationFilteredReviews.filter(isLongUnreplied)
      : locationFilteredReviews;
  const starBaseReviews = viewFilteredReviews;
  const starCounts = STAR_OPTIONS.reduce<Record<number, number>>((acc, star) => {
    acc[star] = starBaseReviews.filter((r) => starCount(r.starRating) === star).length;
    return acc;
  }, {});
  const filteredReviews =
    starFilter.size === 0
      ? viewFilteredReviews
      : viewFilteredReviews.filter((r) => starFilter.has(starCount(r.starRating)));
  const unansweredFiltered = filteredReviews.filter((r) => !r.reviewReply);
  const selectedReviews = filteredReviews.filter((r) => selected.has(r.name));

  function toggleSelect(name: string) {
    if (autoResponding || generatingReply || postingReply || savingInstruction) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }
  function toggleStarFilter(star: number) {
    setStarFilter((prev) => {
      const next = new Set(prev);
      if (next.has(star)) next.delete(star);
      else next.add(star);
      return next;
    });
  }
  function selectAllUnanswered() {
    setSelected(new Set(unansweredFiltered.map((r) => r.name)));
  }
  function clearSelection() {
    setSelected(new Set<string>());
  }
  async function saveInstruction() {
    if (promptUnavailable || savingInstruction || autoResponding || generatingReply || postingReply) return;
    setSavingInstruction(true);
    try {
      const res = await fetch("/api/google-shops/reviews/prompt", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: instructionDraft }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Unable to save the review prompt.");
      setInstruction(instructionDraft);
      setShowSettings(false);
      notify.success("Review prompt saved.");
    } catch (error) {
      notify.error(errorMessage(error));
    } finally {
      setSavingInstruction(false);
    }
  }
  function selectModel(id: string) {
    setGeminiModel(id);
    localStorage.setItem(AI_MODEL_KEY, id);
  }
  function changeReviewView(view: string) {
    setReviewView(view);
    setFilter("all");
    setStarFilter(new Set<number>());
    setSelected(new Set<string>());
  }

  async function handleAutoRespond() {
    if (promptUnavailable || savingInstruction || autoResponding || generatingReply || postingReply) return;
    if (!selectedReviews.length) return;
    setAutoResponding(true);
    setAutoErrors([]);
    setAutoRateLimitReview("");
    setAutoProgress({ done: 0, total: selectedReviews.length });
    for (let i = 0; i < selectedReviews.length; i++) {
      const review = selectedReviews[i];
      const reviewLabel = review.reviewer?.displayName ?? "Review";
      let answered = false;
      while (!answered) {
        try {
          const res = await fetch("/api/google-shops/reviews/reply", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email: review.email,
              locationName: review.locationName,
              reviewId: review.name,
              reviewerName: review.reviewer?.displayName ?? "Customer",
              reviewText: review.comment ?? "",
              customInstruction: instruction,
              reviewPhotos: review.reviewMediaItems?.map((m) => m.thumbnailUrl).filter(Boolean) ?? [],
              geminiModel,
              starRating: review.starRating,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.status === 429) {
            const secs = data.retryAfterSeconds ?? 60;
            setAutoRateLimitReview(reviewLabel);
            setRateLimitUntil(new Date(Date.now() + secs * 1000));
            setRateLimitSecsLeft(secs);
            await sleep(secs * 1000);
            setAutoRateLimitReview("");
            continue;
          }
          if (!res.ok) {
            setAutoErrors((p) => [...p, `${reviewLabel}: ${data.error ?? "Failed to post reply"}`]);
          } else {
            const c = persistIncrement(geminiModel);
            setModelUsage((p) => ({ ...p, [geminiModel]: c }));
          }
          answered = true;
        } catch (err) {
          setAutoErrors((p) => [...p, `${reviewLabel}: ${errorMessage(err)}`]);
          answered = true;
        }
      }
      setAutoProgress({ done: i + 1, total: selectedReviews.length });
    }
    setAutoResponding(false);
    setAutoRateLimitReview("");
    setSelected(new Set<string>());
    await loadReviews();
  }

  async function handleReviewAndRespond() {
    if (promptUnavailable || savingInstruction || autoResponding || generatingReply || postingReply) return;
    if (!selectedReviews.length) return;
    const queue = [...selectedReviews];
    setReviewQueue(queue);
    setQueueIndex(0);
    setPostError("");
    setReviewModalOpen(true);
    await generateForIndex(queue, 0);
  }

  async function generateForIndex(queue: Review[], idx: number, customInstructionOverride: string | null = null) {
    if (promptUnavailable) return;
    const review = queue[idx];
    if (!review) return;
    setGeneratingReply(true);
    setCurrentReply("");
    setPostError("");
    setServiceUnavailable(false);
    try {
      const photoUrls = review.reviewMediaItems?.map((m) => m.thumbnailUrl).filter(Boolean) ?? [];
      const res = await fetch("/api/google-shops/reviews/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: review.email,
          locationName: review.locationName,
          reviewerName: review.reviewer?.displayName ?? "Customer",
          reviewText: review.comment ?? "",
          customInstruction: customInstructionOverride ?? instruction,
          reviewPhotos: photoUrls,
          geminiModel,
          starRating: review.starRating,
        }),
      });
      const data = await res.json();
      if (res.status === 429) {
        const secs = data.retryAfterSeconds ?? 60;
        setRateLimitUntil(new Date(Date.now() + secs * 1000));
        setRateLimitSecsLeft(secs);
        setCurrentReply("");
      } else if (res.status === 503) {
        setServiceUnavailable(true);
        setCurrentReply("");
      } else {
        setCurrentReply(data.aiReply ?? "");
        if (data.aiReply) {
          const c = persistIncrement(geminiModel);
          setModelUsage((p) => ({ ...p, [geminiModel]: c }));
        }
      }
    } catch {
      setCurrentReply("");
    } finally {
      setGeneratingReply(false);
    }
  }

  async function retryGenerate() {
    await generateForIndex(reviewQueue, queueIndex);
  }

  async function generateWithReviewCustomPrompt() {
    const prompt = reviewCustomPromptDraft.trim();
    if (!prompt) return;
    await generateForIndex(
      reviewQueue,
      queueIndex,
      `${instruction}\n\nFor this review only, also follow this custom instruction:\n${prompt}`,
    );
  }

  async function postCurrentReply() {
    const review = reviewQueue[queueIndex];
    if (!review || !currentReply) return;
    setPostingReply(true);
    setPostError("");
    try {
      const res = await fetch("/api/google-shops/reviews/post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: review.email, reviewName: review.name, replyText: currentReply }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error ?? "Failed to post reply");
      }
      notify.success("Reply posted.");
    } catch (err) {
      notify.error(errorMessage(err));
      return;
    } finally {
      setPostingReply(false);
    }
    advanceQueue();
  }

  function skipCurrentReply() {
    advanceQueue();
  }

  async function advanceQueue() {
    const nextIdx = queueIndex + 1;
    setShowReviewCustomPrompt(false);
    setReviewCustomPromptDraft("");
    if (nextIdx < reviewQueue.length) {
      setQueueIndex(nextIdx);
      await generateForIndex(reviewQueue, nextIdx);
    } else {
      setReviewModalOpen(false);
      setSelected(new Set<string>());
      await loadReviews();
    }
  }

  return (
    <div className="max-w-4xl mx-auto px-6 py-10 space-y-6">
      {/* Rate-limit countdown banner */}
      {rateLimitUntil && rateLimitSecsLeft > 0 && (
        <div className="flex items-center gap-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-2xl px-5 py-4">
          <svg
            className="w-5 h-5 text-amber-500 shrink-0"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
          <div className="flex-1">
            <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">Gemini rate limit reached</p>
            <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">
              Gemini is rate limited. Try again in{" "}
              <span className="font-bold tabular-nums">{formatSeconds(rateLimitSecsLeft)}</span>.
            </p>
          </div>
          <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant="ghost"
            onClick={() => setRateLimitUntil(null)}
            className="p-1 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-950/40 text-amber-400 hover:text-amber-600 dark:hover:text-amber-300 transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Reviews</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {reviewView === "all"
              ? "Manage and respond to all reviews across all locations."
              : reviewView === "long-unreplied"
                ? `Review unreplied customer messages longer than ${LONG_UNREPLIED_MIN_CHARS} characters.`
                : "Manage reviews that still need replies across all locations."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction || promptUnavailable} variant="ghost"
            hidden={!canManage}
            onClick={() => {
              if (promptUnavailable) return;
              setInstructionDraft(instruction);
              setShowSettings(true);
            }}
            className="flex items-center gap-1.5 p-2 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
            title="AI Reply Settings"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
              />
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            {(() => {
              const m = GEMINI_MODELS.find((x) => x.id === geminiModel);
              return m ? (
                <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${m.badgeColor}`}>
                  {m.label}
                </span>
              ) : null;
            })()}
          </Button>
          <Button variant="outline"
            onClick={() => loadReviews()}
            disabled={(autoResponding || generatingReply || postingReply || savingInstruction) || (loading)}
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground bg-card border border-border hover:border-border px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50"
          >
            <Loader2 className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      {promptLoading && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 aria-hidden className="size-4 animate-spin" /> Loading review prompt...</p>}
      {promptError && <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
        <p role="alert" className="text-sm text-destructive">{promptError}</p>
        <Button variant="outline" onClick={() => { setPromptLoading(true); setPromptError(""); setPromptRetry((value) => value + 1); }}>Retry prompt</Button>
      </div>}

      <div className="grid w-full grid-cols-1 gap-1 rounded-xl border border-border bg-card p-1 shadow-sm sm:w-fit sm:grid-cols-3">
        <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant={reviewView === "unresponded" ? "default" : "ghost"}
          onClick={() => changeReviewView("unresponded")}
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors ${reviewView === "unresponded" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground hover:bg-muted"}`}
          aria-pressed={reviewView === "unresponded"}
        >
          Unresponded
        </Button>
        <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant={reviewView === "long-unreplied" ? "default" : "ghost"}
          onClick={() => changeReviewView("long-unreplied")}
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors ${reviewView === "long-unreplied" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground hover:bg-muted"}`}
          aria-pressed={reviewView === "long-unreplied"}
        >
          Long Unreplied
        </Button>
        <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant={reviewView === "all" ? "default" : "ghost"}
          onClick={() => changeReviewView("all")}
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors ${reviewView === "all" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground hover:bg-muted"}`}
          aria-pressed={reviewView === "all"}
        >
          All Reviews
        </Button>
      </div>

      <div className="flex items-end gap-3 flex-wrap rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-muted-foreground">Start date</span>
          <Input disabled={autoResponding || generatingReply || postingReply || savingInstruction}
            type="date"
            value={startDate}
            max={endDate || undefined}
            onChange={(event) => setStartDate(event.target.value)}
            className="rounded-lg border border-border px-3 py-2 text-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-2 focus:ring-ring"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-muted-foreground">End date</span>
          <Input disabled={autoResponding || generatingReply || postingReply || savingInstruction}
            type="date"
            value={endDate}
            min={startDate || undefined}
            onChange={(event) => setEndDate(event.target.value)}
            className="rounded-lg border border-border px-3 py-2 text-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-2 focus:ring-ring"
          />
        </label>
        {(startDate || endDate) && (
          <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant="ghost"
            onClick={() => {
              setStartDate("");
              setEndDate("");
            }}
            className="text-xs font-medium text-muted-foreground hover:text-foreground underline"
          >
            Clear dates
          </Button>
        )}
        {invalidDateRange && (
          <span className="text-xs font-medium text-red-600 dark:text-red-300">Start date must be before end date.</span>
        )}
      </div>

      {locations.length > 0 && (
        <div className="space-y-3">
          <div className="flex gap-2 flex-wrap">
            <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant="default"
              onClick={() => setFilter("all")}
              className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${filter === "all" ? "bg-primary text-primary-foreground border-sky-500" : "bg-card text-muted-foreground border-border hover:border-sky-300"}`}
            >
              All Locations
            </Button>
            {locations.map((loc) => (
              <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant={filter === loc.locationName ? "default" : "outline"}
                key={loc.locationName}
                onClick={() => setFilter(loc.locationName)}
                className="h-auto min-w-0 max-w-full whitespace-normal break-words rounded-full px-3 py-1.5 text-left text-xs"
                aria-pressed={filter === loc.locationName}
              >
                {loc.displayName}
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-semibold text-muted-foreground mr-1">Rating</span>
            {STAR_OPTIONS.map((star) => {
              const active = starFilter.has(star);
              return (
                <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant="outline"
                  key={star}
                  onClick={() => toggleStarFilter(star)}
                  className={`flex items-center gap-1 text-xs px-3 py-1.5 rounded-full border transition-colors ${active ? "bg-amber-400 text-white border-amber-400" : "bg-card text-muted-foreground border-border hover:border-amber-300"}`}
                  aria-pressed={active}
                >
                  <span className="font-semibold">{star}</span>
                  <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20">
                    <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                  </svg>
                  <span className={active ? "text-amber-50" : "text-muted-foreground"}>{starCounts[star]}</span>
                </Button>
              );
            })}
            {starFilter.size > 0 && (
              <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant="ghost"
                onClick={() => setStarFilter(new Set<number>())}
                className="text-xs text-muted-foreground hover:text-muted-foreground px-2 py-1"
              >
                Clear rating
              </Button>
            )}
          </div>
        </div>
      )}

      {canManage && filteredReviews.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-card border border-border rounded-xl px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant="ghost"
              onClick={selectAllUnanswered}
              className="text-xs font-medium text-sky-600 dark:text-sky-300 hover:text-sky-800 dark:hover:text-sky-300 underline"
            >
              Select unanswered ({unansweredFiltered.length})
            </Button>
            {selectedReviews.length > 0 && (
              <>
                <span className="text-xs text-muted-foreground">|</span>
                <span className="text-xs text-muted-foreground font-medium">
                  {selectedReviews.length} selected
                </span>
                <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant="ghost"
                  onClick={clearSelection}
                  className="text-xs text-muted-foreground hover:text-muted-foreground"
                >
                  Clear
                </Button>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button aria-busy={autoResponding} variant="ghost"
              onClick={handleAutoRespond}
              disabled={(autoResponding || generatingReply || postingReply || savingInstruction) || (promptUnavailable || selectedReviews.length === 0 || autoResponding)}
              className="text-xs font-semibold bg-emerald-500 hover:bg-emerald-600 disabled:bg-emerald-200 text-white px-4 py-1.5 rounded-lg transition-colors"
            >{autoResponding && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {autoResponding
                ? `Auto Responding\u2026 (${autoProgress.done}/${autoProgress.total})`
                : "Auto Respond"}
            </Button>
            <Button variant="default"
              onClick={handleReviewAndRespond}
              disabled={(autoResponding || generatingReply || postingReply || savingInstruction) || (promptUnavailable || selectedReviews.length === 0 || autoResponding)}
              className="text-xs font-semibold bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-1.5 rounded-lg transition-colors"
            >
              Review &amp; Respond
            </Button>
          </div>
        </div>
      )}

      {autoErrors.length > 0 && (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 rounded-xl px-4 py-3 space-y-1">
          <p className="text-xs font-semibold text-red-700 dark:text-red-300">Some replies failed:</p>
          {autoErrors.map((e, i) => (
            <p key={i} className="text-xs text-red-600 dark:text-red-300">
              {e}
            </p>
          ))}
        </div>
      )}

      {autoResponding && autoRateLimitReview && rateLimitSecsLeft > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-xl px-4 py-3 flex items-center gap-3">
          <Loader2 className="w-4 h-4 text-amber-500 animate-spin shrink-0" aria-hidden="true" />
          <div>
            <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
              Auto responder paused for Gemini rate limit
            </p>
            <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">
              Waiting {formatSeconds(rateLimitSecsLeft)} before retrying {autoRateLimitReview}. The selected
              queue will continue automatically.
            </p>
          </div>
        </div>
      )}

      {loading ? (
        <div className="text-center py-16 text-muted-foreground text-sm">
          {reviewView === "all"
            ? "Loading all reviews\u2026"
            : reviewView === "long-unreplied"
              ? "Loading long unreplied reviews\u2026"
              : "Loading unresponded reviews\u2026"}
        </div>
      ) : error ? (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 rounded-xl px-5 py-4">
          <p className="text-sm font-medium text-red-700 dark:text-red-300">Error</p>
          <p className="text-sm text-red-600 dark:text-red-300 mt-1">{error}</p>
        </div>
      ) : filteredReviews.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground">
          <p className="text-sm">
            {reviewView === "all"
              ? "No reviews found."
              : reviewView === "long-unreplied"
                ? `No unreplied reviews longer than ${LONG_UNREPLIED_MIN_CHARS} characters found.`
                : "No unresponded reviews found."}
          </p>
          {fetchErrors.length > 0 ? (
            <div className="mt-4 text-left max-w-md mx-auto bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-xl px-4 py-3 space-y-1">
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                Could not fetch reviews from some locations:
              </p>
              {fetchErrors.map((e, i) => (
                <p key={i} className="text-xs text-amber-600 dark:text-amber-300">
                  {e}
                </p>
              ))}
            </div>
          ) : (
            reviews.length === 0 && (
              <p className="text-xs mt-2">
                Make sure you have{" "}
                <Link href="/dashboard/google-shops/connect" className="text-sky-500 underline">
                  connected locations
                </Link>
                .
              </p>
            )
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredReviews.map((review) => {
            const hasReply = !!review.reviewReply;
            const isSelected = selected.has(review.name);
            return (
              <div
                key={review.name}
                onClick={() => toggleSelect(review.name)}
                className={`bg-card border rounded-xl px-5 py-4 cursor-pointer transition-all ${isSelected ? "border-sky-400 ring-1 ring-sky-300" : "border-border hover:border-border"}`}
              >
                <div className="flex items-start gap-3">
                  <input type="checkbox" checked={isSelected}
                    disabled={autoResponding || generatingReply || postingReply || savingInstruction}
                    onClick={(event) => event.stopPropagation()} onChange={() => toggleSelect(review.name)}
                    aria-label={`Select review by ${review.reviewer?.displayName ?? "Anonymous"}`}
                    className="mt-0.5 size-4 shrink-0 accent-primary" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {review.reviewer?.displayName ?? "Anonymous"}
                        </span>
                        <Stars rating={review.starRating} />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {isLongUnreplied(review) && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300">
                            {reviewTextLength(review).toLocaleString()} chars
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${hasReply ? "bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300" : "bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300"}`}
                        >
                          {hasReply ? "Replied" : "No reply"}
                        </span>
                        <span className="text-[11px] text-muted-foreground">{formatDate(review.createTime)}</span>
                      </div>
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-0.5">{review.locationDisplayName}</p>
                    {review.comment && (
                      <p className="text-sm text-muted-foreground mt-2 leading-relaxed line-clamp-3">
                        {review.comment}
                      </p>
                    )}
                    {(review.reviewMediaItems?.length ?? 0) > 0 && (
                      <div className="flex gap-2 mt-2 flex-wrap">
                        {review.reviewMediaItems?.map((item, i) => (
                          <a
                            key={i}
                            href={item.thumbnailUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={item.thumbnailUrl}
                              alt={`Review photo ${i + 1}`}
                              className="h-16 w-16 object-cover rounded-lg border border-border hover:opacity-80 transition-opacity"
                            />
                          </a>
                        ))}
                      </div>
                    )}
                    {hasReply && (
                      <div className="mt-3 bg-muted border border-border rounded-lg px-3 py-2">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Your reply</p>
                        <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
                          {review.reviewReply?.comment}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showSettings && (
        <Dialog open onOpenChange={(open) => { if (!open && !(autoResponding || generatingReply || postingReply || savingInstruction)) { setShowSettings(false); } }}>
          <DialogContent showCloseButton={false} aria-describedby={undefined} onInteractOutside={(event) => event.preventDefault()} onEscapeKeyDown={(event) => { if (autoResponding || generatingReply || postingReply || savingInstruction) event.preventDefault(); }} className="w-[calc(100%-2rem)] max-w-xl max-h-[90dvh] rounded-xl flex flex-col gap-4 overflow-y-auto p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <DialogTitle className="text-base font-bold text-foreground">AI Reply Settings</DialogTitle>
              <Button aria-label="Close settings" size="icon-sm" disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant="ghost"
                onClick={() => setShowSettings(false)}
                className="p-1 rounded-lg hover:bg-muted text-muted-foreground"
              >
                <svg
                  className="w-5 h-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </Button>
            </div>

            {/* Model picker */}
            <div>
              <p className="text-xs font-semibold text-foreground mb-2">Gemini Model</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {GEMINI_MODELS.map((m) => {
                  const used = modelUsage[m.id] ?? 0;
                  const remaining = Math.max(0, m.rpd - used);
                  const pct = remaining / m.rpd;
                  const barColor = pct > 0.5 ? "bg-emerald-400" : pct > 0.2 ? "bg-amber-400" : "bg-rose-400";
                  const remainColor =
                    pct > 0.5 ? "text-emerald-700 dark:text-emerald-300 dark:text-emerald-400" : pct > 0.2 ? "text-amber-700 dark:text-amber-300 dark:text-amber-400" : "text-rose-600 dark:text-rose-300 dark:text-rose-400";
                  return (
                    <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant="outline"
                      key={m.id}
                      type="button"
                      aria-pressed={geminiModel === m.id}
                      onClick={() => selectModel(m.id)}
                      className={`h-auto min-w-0 w-full flex-col items-start justify-start gap-1 whitespace-normal rounded-xl px-3 py-2.5 text-left ${geminiModel === m.id ? "border-primary bg-primary/10 ring-1 ring-primary hover:bg-primary/15 dark:bg-primary/10 dark:hover:bg-primary/15" : "border-border bg-card hover:bg-muted dark:bg-card dark:hover:bg-muted"}`}
                    >
                      <div className="flex items-center gap-1.5 w-full flex-wrap">
                        <span className="text-xs font-semibold text-foreground">{m.label}</span>
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${m.badgeColor}`}
                        >
                          {m.rpd} RPD
                        </span>
                      </div>
                      <span className="text-[11px] text-muted-foreground leading-tight">{m.description}</span>
                      <div className="w-full mt-auto pt-1">
                        <div className="h-1 w-full bg-muted rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${barColor}`}
                            style={{ width: `${pct * 100}%` }}
                          />
                        </div>
                        <p className={`text-[10px] font-semibold mt-0.5 tabular-nums ${remainColor}`}>
                          {remaining.toLocaleString()} left
                        </p>
                      </div>
                    </Button>
                  );
                })}
              </div>
            </div>

            {/* Instruction textarea */}
            <div>
              <p className="text-xs font-semibold text-foreground mb-1.5">Reply Instructions</p>
              <p className="text-xs text-muted-foreground mb-2">
                This prompt tells Gemini how to write replies. Saved to the database and shared across
                devices.
              </p>
              <Textarea disabled={autoResponding || generatingReply || postingReply || savingInstruction}
                value={instructionDraft}
                onChange={(e) => setInstructionDraft(e.target.value)}
                rows={6}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant="ghost"
                onClick={() => setInstructionDraft(DEFAULT_INSTRUCTION)}
                className="text-xs text-muted-foreground hover:text-foreground px-3 py-1.5 rounded-lg hover:bg-muted transition-colors"
              >
                Reset to default
              </Button>
              <Button aria-busy={savingInstruction} variant="default"
                onClick={saveInstruction}
                disabled={(autoResponding || generatingReply || postingReply || savingInstruction) || (savingInstruction)}
                className="text-xs font-semibold bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-1.5 rounded-lg transition-colors"
              >{savingInstruction && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                {savingInstruction ? "Saving…" : "Save"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {reviewModalOpen && reviewQueue[queueIndex] && (
        <Dialog open onOpenChange={(open) => { if (!open && !(autoResponding || generatingReply || postingReply || savingInstruction)) { setReviewModalOpen(false); setSelected(new Set<string>()); setShowReviewCustomPrompt(false); setReviewCustomPromptDraft(""); void loadReviews(); } }}>
          <DialogContent showCloseButton={false} aria-describedby={undefined} onInteractOutside={(event) => event.preventDefault()} onEscapeKeyDown={(event) => { if (autoResponding || generatingReply || postingReply || savingInstruction) event.preventDefault(); }} className="w-[calc(100%-2rem)] max-w-xl max-h-[90dvh] rounded-xl flex flex-col gap-4 overflow-y-auto p-4 sm:p-6">
            <div className="flex items-center justify-between shrink-0">
              <DialogTitle className="text-base font-bold text-foreground">Review &amp; Respond</DialogTitle>
              <span className="text-xs text-muted-foreground font-medium">
                {queueIndex + 1} / {reviewQueue.length}
              </span>
            </div>
            <div className="bg-muted rounded-xl px-4 py-3 space-y-1 flex-1 min-h-[120px] max-h-[36dvh] overflow-y-auto overscroll-contain">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-foreground">
                  {reviewQueue[queueIndex].reviewer?.displayName ?? "Anonymous"}
                </span>
                <Stars rating={reviewQueue[queueIndex].starRating} />
              </div>
              <p className="text-[11px] text-muted-foreground">{reviewQueue[queueIndex].locationDisplayName}</p>
              {reviewQueue[queueIndex].comment && (
                <p className="text-sm text-muted-foreground leading-relaxed mt-1">
                  {reviewQueue[queueIndex].comment}
                </p>
              )}
              {(reviewQueue[queueIndex].reviewMediaItems?.length ?? 0) > 0 && (
                <div className="flex gap-2 mt-2 flex-wrap">
                  {reviewQueue[queueIndex].reviewMediaItems?.map((item, i) => (
                    <a key={i} href={item.thumbnailUrl} target="_blank" rel="noopener noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.thumbnailUrl}
                        alt={`Review photo ${i + 1}`}
                        className="h-20 w-20 object-cover rounded-lg border border-border hover:opacity-80 transition-opacity"
                      />
                    </a>
                  ))}
                </div>
              )}
            </div>
            <div className="shrink-0 rounded-xl border border-border bg-card px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-foreground">Review-specific prompt</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">Applies only to this review.</p>
                </div>
                <Button variant="outline"
                  onClick={() => setShowReviewCustomPrompt((value) => !value)}
                  disabled={(autoResponding || generatingReply || postingReply || savingInstruction) || (generatingReply)}
                  className="text-xs font-semibold text-sky-600 dark:text-sky-300 hover:text-sky-700 dark:hover:text-sky-300 disabled:text-muted-foreground px-3 py-1.5 rounded-lg hover:bg-sky-50 dark:hover:bg-sky-950/40 disabled:hover:bg-transparent transition-colors"
                >
                  {showReviewCustomPrompt ? "Hide" : "Custom"}
                </Button>
              </div>
              {showReviewCustomPrompt && (
                <div className="mt-3 space-y-2">
                  <Textarea disabled={autoResponding || generatingReply || postingReply || savingInstruction}
                    value={reviewCustomPromptDraft}
                    onChange={(e) => setReviewCustomPromptDraft(e.target.value)}
                    rows={3}
                    placeholder="Example: Mention their product concern and keep the reply extra concise."
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
                  />
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button variant="ghost"
                      onClick={() => setReviewCustomPromptDraft("")}
                      disabled={(autoResponding || generatingReply || postingReply || savingInstruction) || (!reviewCustomPromptDraft || generatingReply)}
                      className="text-xs font-medium text-muted-foreground hover:text-foreground disabled:text-muted-foreground px-3 py-1.5 rounded-lg hover:bg-muted disabled:hover:bg-transparent transition-colors"
                    >
                      Clear
                    </Button>
                    <Button aria-busy={generatingReply} variant="default"
                      onClick={generateWithReviewCustomPrompt}
                      disabled={(autoResponding || generatingReply || postingReply || savingInstruction) || (!reviewCustomPromptDraft.trim() || generatingReply)}
                      className="text-xs font-semibold bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-1.5 rounded-lg transition-colors"
                    >{generatingReply && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                      {generatingReply ? "Generating..." : "Regenerate"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
            <div className="shrink-0">
              <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
                AI-Generated Reply <span className="font-normal text-muted-foreground">(edit before posting)</span>
              </label>
              {generatingReply ? (
                <div className="w-full border border-border rounded-lg px-3 py-2 text-sm text-muted-foreground bg-muted min-h-[100px] flex items-center justify-center">
                  Generating reply…
                </div>
              ) : serviceUnavailable ? (
                <div className="w-full border border-rose-200 dark:border-rose-800/60 rounded-lg px-4 py-4 bg-rose-50 dark:bg-rose-950/40 min-h-25 flex flex-col items-center justify-center gap-2 text-center">
                  <svg
                    className="w-5 h-5 text-rose-500"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                    />
                  </svg>
                  <p className="text-xs font-semibold text-rose-800 dark:text-rose-300">Gemini temporarily unavailable</p>
                  <p className="text-xs text-rose-700 dark:text-rose-300">High demand on the AI service. Please try again.</p>
                  <Button aria-busy={generatingReply} disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant="ghost"
                    onClick={retryGenerate}
                    className="mt-1 text-xs font-semibold bg-rose-500 hover:bg-rose-600 text-white px-4 py-1.5 rounded-lg transition-colors"
                  >{generatingReply && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                    Retry
                  </Button>
                </div>
              ) : rateLimitUntil && rateLimitSecsLeft > 0 ? (
                <div className="w-full border border-amber-200 dark:border-amber-800/60 rounded-lg px-4 py-4 bg-amber-50 dark:bg-amber-950/40 min-h-[100px] flex flex-col items-center justify-center gap-1.5 text-center">
                  <svg
                    className="w-5 h-5 text-amber-500"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                  <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">Rate limit reached</p>
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    Retry in{" "}
                    <span className="font-bold tabular-nums">{formatSeconds(rateLimitSecsLeft)}</span>
                  </p>
                </div>
              ) : (
                <Textarea disabled={autoResponding || generatingReply || postingReply || savingInstruction}
                  value={currentReply}
                  onChange={(e) => setCurrentReply(e.target.value)}
                  rows={5}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
                />
              )}
            </div>
            {postError && (
              <p className="text-xs text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 rounded-lg px-3 py-2 shrink-0">
                {postError}
              </p>
            )}
            <div className="flex items-center justify-between shrink-0">
              <Button disabled={autoResponding || generatingReply || postingReply || savingInstruction} variant="ghost"
                onClick={() => {
                  setReviewModalOpen(false);
                  setSelected(new Set<string>());
                  setShowReviewCustomPrompt(false);
                  setReviewCustomPromptDraft("");
                  loadReviews();
                }}
                className="text-xs text-muted-foreground hover:text-muted-foreground"
              >
                Cancel all
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost"
                  onClick={skipCurrentReply}
                  disabled={(autoResponding || generatingReply || postingReply || savingInstruction) || (generatingReply || postingReply)}
                  className="text-xs font-medium text-muted-foreground bg-muted hover:bg-muted disabled:opacity-50 px-4 py-1.5 rounded-lg transition-colors"
                >
                  Skip
                </Button>
                <Button aria-busy={postingReply} variant="default"
                  onClick={postCurrentReply}
                  disabled={(autoResponding || generatingReply || postingReply || savingInstruction) || (generatingReply || postingReply || !currentReply || serviceUnavailable)}
                  className="text-xs font-semibold bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-1.5 rounded-lg transition-colors"
                >{postingReply && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                  {postingReply ? "Posting…" : "Post Reply"}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
