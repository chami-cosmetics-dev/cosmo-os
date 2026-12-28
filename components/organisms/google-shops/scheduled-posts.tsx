"use client";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loader2 } from "lucide-react";
import { notify } from "@/lib/notify";

import type { LocalPost } from "@/lib/google-shops/types";
import { errorMessage } from "@/lib/google-shops/types";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

function getPostState(post: LocalPost) {
  return post.state ?? post.lifecycleState ?? post.status ?? "";
}

function getScheduledDate(post: LocalPost) {
  const value = post.scheduledTime ?? post.scheduleTime ?? "";
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isScheduledPost(post: LocalPost) {
  const state = getPostState(post).toUpperCase();
  const scheduledDate = getScheduledDate(post);
  return state === "SCHEDULED" || (scheduledDate && scheduledDate.getTime() > Date.now());
}

function formatDateTime(date: Date | null) {
  if (!date) return "Not provided";
  return date.toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function toDateInputValue(date: Date | null) {
  if (!date) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function toTimeInputValue(date: Date | null) {
  if (!date) return "";
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function buildScheduledTimeIso(dateStr: string, timeStr: string) {
  if (!dateStr || !timeStr) return null;
  const scheduledDate = new Date(`${dateStr}T${timeStr}:00`);
  if (Number.isNaN(scheduledDate.getTime())) return null;
  return scheduledDate.toISOString();
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function getPostTypeLabel(post: LocalPost) {
  const type = post.topicType ?? "STANDARD";
  if (type === "STANDARD") return "Update";
  if (type === "OFFER") return "Offer";
  if (type === "EVENT") return "Event";
  return type;
}

function getPostTitle(post: LocalPost) {
  return post.event?.title ?? post.offer?.couponCode ?? getPostTypeLabel(post);
}

export default function ScheduledPostsPage({ canManage }: { canManage: boolean }) {
  const [posts, setPosts] = useState<LocalPost[]>([]);
  const [fetchErrors, setFetchErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editingPost, setEditingPost] = useState<LocalPost | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editSummary, setEditSummary] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editTime, setEditTime] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");
  const [deletingPostName, setDeletingPostName] = useState("");

  async function loadPosts() {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/google-shops/posts");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load posts.");
      setPosts(data.posts ?? []);
      setFetchErrors(data.fetchErrors ?? []);
    } catch (err) {
      setError(errorMessage(err));
      setPosts([]);
      setFetchErrors([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPosts();
  }, []);

  const [scheduledOnly, setScheduledOnly] = useState(false);
  const scheduledPosts = useMemo(
    () =>
      posts
        .filter((post) => !scheduledOnly || isScheduledPost(post))
        .map((post) => ({ ...post, scheduledDate: getScheduledDate(post) }))
        .sort((a, b) => {
          const aTime = a.scheduledDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
          const bTime = b.scheduledDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
          return aTime - bTime;
        }),
    [posts, scheduledOnly],
  );

  function openEdit(post: LocalPost) {
    const scheduledDate = getScheduledDate(post);
    setEditingPost(post);
    setEditTitle(post.event?.title ?? "");
    setEditSummary(post.summary ?? "");
    setEditDate(isScheduledPost(post) ? toDateInputValue(scheduledDate) : "");
    setEditTime(toTimeInputValue(scheduledDate));
    setEditError("");
  }

  async function saveEdit() {
    if (!editingPost) return;
    const scheduledTime = editDate ? buildScheduledTimeIso(editDate, editTime) : null;
    if (editDate && !scheduledTime) {
      setEditError("Choose a valid schedule date and time.");
      return;
    }
    if (scheduledTime && new Date(scheduledTime).getTime() <= Date.now()) {
      setEditError("Scheduled time must be in the future.");
      return;
    }

    setSavingEdit(true);
    setEditError("");
    try {
      const res = await fetch("/api/google-shops/posts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: editingPost.email,
          name: editingPost.name,
          summaryText: editSummary,
          scheduledTime,
          ...((editingPost.topicType === "EVENT" || editingPost.topicType === "OFFER") && {
            eventTitle: editTitle,
          }),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to update scheduled post.");
      setEditingPost(null);
      notify.success("Post updated.");
      await loadPosts();
    } catch (err) {
      notify.error(errorMessage(err));
    } finally {
      setSavingEdit(false);
    }
  }

  async function deletePost(post: LocalPost) {
    if (!window.confirm("Delete this post?")) return;
    setDeletingPostName(post.name);
    setError("");
    try {
      const res = await fetch("/api/google-shops/posts", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: post.email, name: post.name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to delete scheduled post.");
      setPosts((prev) => prev.filter((item) => item.name !== post.name));
      notify.success("Post deleted.");
    } catch (err) {
      notify.error(errorMessage(err));
    } finally {
      setDeletingPostName("");
    }
  }

  return (
    <div className="px-2 py-4 sm:px-5 max-w-5xl">
      <div className="mb-7 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Manage posts</h1>
          <label className="text-sm">
            <input disabled={savingEdit || Boolean(deletingPostName)}
              type="checkbox"
              checked={scheduledOnly}
              onChange={(e) => setScheduledOnly(e.target.checked)}
            />{" "}
            Scheduled only
          </label>
          <p className="text-sm text-muted-foreground mt-1">
            Published and scheduled posts across enabled locations.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button aria-busy={loading} variant="outline"
            onClick={loadPosts}
            disabled={(savingEdit || Boolean(deletingPostName)) || (loading)}
            className="text-xs font-semibold text-muted-foreground hover:text-sky-600 dark:hover:text-sky-300 border border-border hover:border-sky-300 bg-card rounded-lg px-4 py-2 transition-colors disabled:opacity-50"
          >
            {loading && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {loading ? "Refreshing..." : "Refresh"}
          </Button>
          <Link
            hidden={!canManage}
            href="/dashboard/google-shops/posts"
            className="text-xs font-semibold bg-primary hover:bg-primary/90 text-primary-foreground rounded-lg px-4 py-2 transition-colors"
          >
            Create Post
          </Link>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 rounded-2xl mb-6">
          <p className="text-sm font-semibold text-red-700 dark:text-red-300">Error</p>
          <p className="text-sm text-red-600 dark:text-red-300 mt-1">{error}</p>
        </div>
      )}

      {fetchErrors.length > 0 && (
        <div className="p-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-2xl mb-6">
          <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">Some locations could not be checked</p>
          <div className="mt-2 space-y-1">
            {fetchErrors.map((item) => (
              <p key={item} className="text-xs text-amber-700 dark:text-amber-300">
                {item}
              </p>
            ))}
          </div>
        </div>
      )}

      <div className="bg-card border border-border rounded-2xl shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-semibold text-foreground">
            {scheduledPosts.length} post{scheduledPosts.length !== 1 ? "s" : ""}
          </p>
          <p className="text-xs text-muted-foreground">Upcoming posts first</p>
        </div>

        {loading ? (
          <div className="px-5 py-12 text-center text-sm text-muted-foreground">Loading posts...</div>
        ) : scheduledPosts.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-sm font-medium text-muted-foreground">No matching posts found.</p>
            <p className="text-xs text-muted-foreground mt-1"></p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {scheduledPosts.map((post) => {
              const state = getPostState(post) || "SCHEDULED";
              const summary = (post.summary ?? "").trim();
              return (
                <article
                  key={post.name ?? `${post.locationName}-${post.scheduledTime}-${summary}`}
                  className="px-5 py-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 border border-sky-100 dark:border-sky-800/60 rounded-full px-2 py-0.5">
                          {getPostTypeLabel(post)}
                        </span>
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-800/60 rounded-full px-2 py-0.5">
                          {state}
                        </span>
                      </div>
                      <h2 className="text-sm font-semibold text-foreground truncate">{getPostTitle(post)}</h2>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {post.locationDisplayName ?? post.locationName}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-semibold text-foreground">
                        {formatDateTime(
                          post.scheduledDate || (post.createTime ? new Date(post.createTime) : null),
                        )}
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">{post.state || "Published"}</p>
                    </div>
                  </div>
                  {summary && (
                    <p className="text-sm text-muted-foreground mt-3 line-clamp-3 whitespace-pre-line">
                      {summary}
                    </p>
                  )}
                  <div className="flex flex-wrap justify-end gap-2 mt-4">
                    <Button disabled={savingEdit || Boolean(deletingPostName)} variant="outline"
                      hidden={!canManage}
                      onClick={() => openEdit(post)}
                      className="text-xs font-semibold text-muted-foreground hover:text-sky-600 dark:hover:text-sky-300 border border-border hover:border-sky-300 bg-card rounded-lg px-3 py-1.5 transition-colors"
                    >
                      Edit
                    </Button>
                    <Button aria-busy={deletingPostName === post.name} variant="outline"
                      hidden={!canManage}
                      onClick={() => deletePost(post)}
                      disabled={(savingEdit || Boolean(deletingPostName)) || (deletingPostName === post.name)}
                      className="text-xs font-semibold text-red-600 dark:text-red-300 hover:text-red-700 dark:hover:text-red-300 border border-red-100 dark:border-red-800/60 hover:border-red-200 bg-red-50 dark:bg-red-950/40 rounded-lg px-3 py-1.5 transition-colors disabled:opacity-50"
                    >
                      {deletingPostName === post.name && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                      {deletingPostName === post.name ? "Deleting..." : "Delete"}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {editingPost && (
        <Dialog open onOpenChange={(open) => { if (!open && !(savingEdit || Boolean(deletingPostName))) { setEditingPost(null); } }}>
          <DialogContent showCloseButton={false} aria-describedby={undefined} onInteractOutside={(event) => event.preventDefault()} onEscapeKeyDown={(event) => { if (savingEdit || Boolean(deletingPostName)) event.preventDefault(); }} className="w-[calc(100%-2rem)] max-w-xl max-h-[90dvh] rounded-xl flex flex-col gap-0 overflow-hidden p-0">
            <div className="flex shrink-0 items-center justify-between gap-3 px-4 sm:px-6 pt-6 pb-4 border-b border-border">
              <div>
                <DialogTitle className="text-base font-bold text-foreground">Edit post</DialogTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {editingPost.locationDisplayName ?? editingPost.locationName}
                </p>
              </div>
              <Button aria-label="Close settings" size="icon-sm" disabled={savingEdit || Boolean(deletingPostName)} variant="ghost"
                onClick={() => setEditingPost(null)}
                className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"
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

            <div className="min-h-0 overflow-y-auto px-4 py-5 sm:px-6 space-y-4">
              {editError && (
                <div className="rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-600 dark:text-red-300">
                  {editError}
                </div>
              )}
              {(editingPost.topicType === "EVENT" || editingPost.topicType === "OFFER") && (
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">Title*</label>
                  <Input disabled={savingEdit || Boolean(deletingPostName)}
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">Summary*</label>
                <Textarea disabled={savingEdit || Boolean(deletingPostName)}
                  value={editSummary}
                  onChange={(e) => setEditSummary(e.target.value)}
                  rows={7}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
                />
                <p className="text-[10px] text-muted-foreground mt-1 text-right">
                  {editSummary.trim().length.toLocaleString()} chars
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">
                    Schedule date
                  </label>
                  <Input disabled={savingEdit || Boolean(deletingPostName)}
                    type="date"
                    value={editDate}
                    min={todayStr()}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">
                    Schedule time
                  </label>
                  <Input disabled={savingEdit || Boolean(deletingPostName)}
                    type="time"
                    value={editTime}
                    onChange={(e) => setEditTime(e.target.value)}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap justify-end gap-2 px-4 sm:px-6 py-4 border-t border-border">
              <Button disabled={savingEdit || Boolean(deletingPostName)} variant="ghost"
                onClick={() => setEditingPost(null)}
                className="text-xs text-muted-foreground hover:text-foreground px-4 py-2 rounded-lg hover:bg-muted transition-colors"
              >
                Cancel
              </Button>
              <Button aria-busy={savingEdit} variant="default"
                onClick={saveEdit}
                disabled={(savingEdit || Boolean(deletingPostName)) || (savingEdit)}
                className="text-xs font-semibold bg-primary hover:bg-primary/90 text-primary-foreground px-5 py-2 rounded-lg transition-colors"
              >{savingEdit && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                {savingEdit ? "Saving..." : "Save Changes"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
