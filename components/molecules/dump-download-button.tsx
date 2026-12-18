"use client";

import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { notify } from "@/lib/notify";
import {
  DUMP_HAS_MORE_HEADER,
  DUMP_NEXT_CURSOR_HEADER,
  DUMP_PAGE_CONCURRENCY,
  DUMP_PAGE_CONTACTS_HEADER,
  DUMP_TOTAL_HEADER,
  countCsvDataRows,
  createCsvRowCounter,
  dumpFinalizeHref,
  dumpInvoicePlanHref,
  dumpPageIncludesHeader,
  dumpProgressPercent,
  dumpWindowPageHref,
  dumpYearRange,
  fetchSavedDump,
  nextDumpPageHref,
  parseContentDispositionFilename,
  parseDumpCountHeader,
  parseDumpFlagHeader,
  parseDumpTotalHeader,
  type DumpKeyWindow,
} from "@/lib/reports/dump-download";
import { cn } from "@/lib/utils";

type DumpDownloadButtonProps = {
  href: string;
  /** Tried first; any failure falls back to `href`. */
  savedHref?: string;
  label: string;
  className?: string;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
  /** Button style; "default" (filled) unless set. */
  variant?: "default" | "outline";
  /** Button size; the normal size unless set. */
  size?: "default" | "sm";
};

function isDumpKeyWindow(value: unknown): value is DumpKeyWindow {
  if (!value || typeof value !== "object") return false;
  const page = value as DumpKeyWindow;
  return Boolean(page.newest?.id && page.newest?.createdAt && page.oldest?.id && page.oldest?.createdAt);
}

async function readDumpError(res: Response) {
  const text = await res.text();
  let message = `Download failed (${res.status})`;
  try {
    const json = JSON.parse(text) as { error?: string };
    if (json.error) message = json.error;
  } catch {
    if (text.trim()) message = text.trim().slice(0, 200);
  }
  return message;
}

async function mapWithConcurrency<T>(
  items: T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<void>,
) {
  let nextIndex = 0;
  const workers = Math.min(Math.max(1, limit), items.length);
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        const item = items[index];
        if (item === undefined) return;
        await mapper(item, index);
      }
    }),
  );
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function DumpDownloadButton({
  href,
  savedHref,
  label,
  className,
  disabled,
  onBusyChange,
  variant = "default",
  size,
}: DumpDownloadButtonProps) {
  const toastId = useId();
  const [percent, setPercent] = useState<number | null>(null);
  const [mounted, setMounted] = useState(false);
  const busy = percent !== null;

  useEffect(() => {
    setMounted(true);
  }, []);

  async function handleClick() {
    if (busy) return;
    setPercent(0);
    onBusyChange?.(true);
    notify.loading(`Preparing ${label}…`, toastId);
    try {
      async function downloadParallelInvoiceDump() {
        const invoicePlanHref = dumpInvoicePlanHref(href);
        if (!invoicePlanHref) return false;
        let planRes: Response;
        try {
          planRes = await fetch(invoicePlanHref, { credentials: "same-origin" });
        } catch {
          return false;
        }
        if (!planRes.ok) return false;
        let plan: { total?: unknown; pages?: unknown };
        try {
          plan = (await planRes.json()) as { total?: unknown; pages?: unknown };
        } catch {
          return false;
        }
        if (!Array.isArray(plan.pages) || plan.pages.length === 0) return false;
        if (!plan.pages.every(isDumpKeyWindow)) {
          throw new Error("Download plan was invalid. Please try again.");
        }
        const pages = plan.pages;
        const expectedRows = typeof plan.total === "number" && plan.total > 0 ? plan.total : 0;
        const pageChunks: ArrayBuffer[] = new Array(pages.length);
        let parallelRows = 0;
        let parallelFileName = "dump.csv";
        let parallelContentType = "text/csv;charset=utf-8";
        let shownPercent = 0;

        await mapWithConcurrency(pages, DUMP_PAGE_CONCURRENCY, async (page, index) => {
          let windowHref = dumpWindowPageHref(href, page, index === 0);
          if (index === pages.length - 1) windowHref = dumpFinalizeHref(windowHref);
          const res = await fetch(windowHref, { credentials: "same-origin" });
          if (!res.ok) throw new Error(await readDumpError(res));
          const buffer = await res.arrayBuffer();
          const claimed = parseDumpCountHeader(res.headers.get(DUMP_PAGE_CONTACTS_HEADER));
          const counted = countCsvDataRows(new TextDecoder().decode(buffer), dumpPageIncludesHeader(windowHref));
          if (counted < claimed) {
            throw new Error(
              `Download was incomplete: received ${counted.toLocaleString()} of ${claimed.toLocaleString()} rows. Please try again.`,
            );
          }
          pageChunks[index] = buffer;
          if (index === 0) {
            parallelContentType = res.headers.get("Content-Type") ?? parallelContentType;
            parallelFileName =
              parseContentDispositionFilename(res.headers.get("Content-Disposition")) ?? parallelFileName;
          }
          parallelRows += counted;
          const nextPercent = expectedRows > 0 ? dumpProgressPercent(parallelRows, expectedRows) : 0;
          if (nextPercent > shownPercent) {
            shownPercent = nextPercent;
            setPercent(nextPercent);
            notify.loading(`Downloading ${label} — ${nextPercent}%`, toastId);
          }
        });

        if (expectedRows > 0 && parallelRows < expectedRows) {
          throw new Error(
            `Download was incomplete: received ${parallelRows.toLocaleString()} of ${expectedRows.toLocaleString()} rows. Please try again.`,
          );
        }
        if (pageChunks.some((chunk) => chunk == null)) {
          throw new Error("Download stopped early. Please try again.");
        }

        setPercent(100);
        triggerBlobDownload(new Blob(pageChunks, { type: parallelContentType }), parallelFileName);
        notify.success(`${label} downloaded.`, toastId);
        return true;
      }

      async function downloadYearRangeDump() {
        const range = dumpYearRange(href);
        if (!range) return false;
        let partsDone = 0;
        const chains: ArrayBuffer[][] = range.hrefs.map(() => []);
        await mapWithConcurrency(range.hrefs, DUMP_PAGE_CONCURRENCY, async (yearHref, chain) => {
          const parts = chains[chain]!;
          let pageHref = yearHref;
          let expected = 0;
          let received = 0;
          let cursor = "";
          for (;;) {
            const res = await fetch(pageHref, { credentials: "same-origin" });
            if (!res.ok) throw new Error(await readDumpError(res));
            expected = parseDumpTotalHeader(res.headers.get(DUMP_TOTAL_HEADER)) || expected;
            const claimed = parseDumpCountHeader(res.headers.get(DUMP_PAGE_CONTACTS_HEADER));
            const buffer = await res.arrayBuffer();
            const counted = countCsvDataRows(new TextDecoder().decode(buffer), dumpPageIncludesHeader(pageHref));
            if (counted < claimed) {
              throw new Error(`Download was incomplete: received ${counted.toLocaleString()} of ${claimed.toLocaleString()} rows. Please try again.`);
            }
            parts.push(buffer);
            received += counted;
            if (!parseDumpFlagHeader(res.headers.get(DUMP_HAS_MORE_HEADER))) break;
            const nextCursor = res.headers.get(DUMP_NEXT_CURSOR_HEADER)?.trim() ?? "";
            if (!nextCursor || nextCursor === cursor) throw new Error("Download stopped early. Please try again.");
            cursor = nextCursor;
            pageHref = nextDumpPageHref(yearHref, nextCursor);
          }
          if (received < expected) {
            throw new Error(`Download was incomplete: received ${received.toLocaleString()} of ${expected.toLocaleString()} rows. Please try again.`);
          }
          partsDone += 1;
          const nextPercent = Math.min(99, Math.round((partsDone / range.hrefs.length) * 100));
          setPercent(nextPercent);
          notify.loading(`Downloading ${label} — ${partsDone} of ${range.hrefs.length} parts`, toastId);
        });

        setPercent(100);
        triggerBlobDownload(new Blob(chains.flat(), { type: "text/csv;charset=utf-8" }), range.fileName);
        notify.success(`${label} downloaded.`, toastId);
        return true;
      }

      let savedRes = savedHref ? await fetchSavedDump(savedHref) : null;
      if (!savedRes && ((await downloadYearRangeDump()) || (await downloadParallelInvoiceDump()))) return;

      const chunks: BlobPart[] = [];
      let pageHref = href;
      let expectedRows = 0;
      let receivedRows = 0;
      let fileName = "dump.csv";
      let contentType = "text/csv;charset=utf-8";
      let lastNotified = -1;
      let previousCursor = "";
      const maxPages = 5000;

      for (let page = 0; page < maxPages; page += 1) {
        const res = savedRes ?? (await fetch(pageHref, { credentials: "same-origin" }));
        savedRes = null;
        if (!res.ok) throw new Error(await readDumpError(res));

        contentType = res.headers.get("Content-Type") ?? contentType;
        fileName =
          parseContentDispositionFilename(res.headers.get("Content-Disposition")) ?? fileName;
        const isWorkbook = contentType.includes("spreadsheet") || fileName.endsWith(".xlsx");
        const paging = res.headers.has(DUMP_HAS_MORE_HEADER);

        if (!paging || isWorkbook) {
          const total = parseDumpTotalHeader(res.headers.get(DUMP_TOTAL_HEADER));
          const contentLength = Number(res.headers.get("Content-Length"));
          const reader = res.body?.getReader();
          if (!reader) throw new Error("Download stream unavailable");
          const decoder = new TextDecoder();
          const counter = createCsvRowCounter();
          let received = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            chunks.push(value);
            received += value.byteLength;
            let nextPercent = 0;
            if (!isWorkbook && total > 0) {
              counter.consume(decoder.decode(value, { stream: true }));
              nextPercent = dumpProgressPercent(counter.dataRows(), total);
            } else if (Number.isFinite(contentLength) && contentLength > 0) {
              nextPercent = Math.min(99, Math.round((received / contentLength) * 100));
            }
            setPercent(nextPercent);
            if (nextPercent > 0 && nextPercent !== lastNotified) {
              lastNotified = nextPercent;
              notify.loading(`Downloading ${label} — ${nextPercent}%`, toastId);
            }
          }
          if (!isWorkbook && total > 0) {
            counter.consume(decoder.decode());
            if (counter.dataRows() < total) {
              throw new Error(`Download was incomplete: received ${counter.dataRows().toLocaleString()} of ${total.toLocaleString()} rows. Please try again.`);
            }
          }
          break;
        }

        expectedRows = parseDumpTotalHeader(res.headers.get(DUMP_TOTAL_HEADER)) || expectedRows;
        const claimed = parseDumpCountHeader(res.headers.get(DUMP_PAGE_CONTACTS_HEADER));
        const hasMore = parseDumpFlagHeader(res.headers.get(DUMP_HAS_MORE_HEADER));
        const nextCursor = res.headers.get(DUMP_NEXT_CURSOR_HEADER)?.trim() ?? "";
        const buffer = await res.arrayBuffer();
        const counted = countCsvDataRows(
          new TextDecoder().decode(buffer),
          dumpPageIncludesHeader(pageHref),
        );
        if (counted < claimed) {
          throw new Error(`Download was incomplete: received ${counted.toLocaleString()} of ${claimed.toLocaleString()} rows. Please try again.`);
        }
        chunks.push(buffer);
        receivedRows += counted;

        const nextPercent = expectedRows > 0 ? dumpProgressPercent(receivedRows, expectedRows) : 0;
        setPercent(nextPercent);
        if (nextPercent > 0 && nextPercent !== lastNotified) {
          lastNotified = nextPercent;
          notify.loading(`Downloading ${label} — ${nextPercent}%`, toastId);
        }

        if (!hasMore) break;
        if (!nextCursor || nextCursor === previousCursor) {
          throw new Error("Download stopped early. Please try again.");
        }
        if (page === maxPages - 1) {
          throw new Error(`Download stopped after ${receivedRows.toLocaleString()} of ${expectedRows.toLocaleString()} rows. Please try again.`);
        }
        previousCursor = nextCursor;
        pageHref = nextDumpPageHref(href, nextCursor);
      }

      if (expectedRows > 0 && receivedRows < expectedRows) {
        throw new Error(`Download was incomplete: received ${receivedRows.toLocaleString()} of ${expectedRows.toLocaleString()} rows. Please try again.`);
      }

      setPercent(100);
      triggerBlobDownload(new Blob(chunks, { type: contentType }), fileName);
      notify.success(`${label} downloaded.`, toastId);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Download failed.", toastId);
    } finally {
      setPercent(null);
      onBusyChange?.(false);
    }
  }

  const statusLabel = busy
    ? percent && percent > 0
      ? `Downloading ${percent}%`
      : "Preparing..."
    : label;

  return (
    <>
      <div className="flex min-w-[10rem] flex-col gap-1.5">
        <Button
          type="button"
          disabled={disabled && !busy}
          onClick={() => void handleClick()}
          aria-busy={busy}
          variant={variant}
          size={size}
          className={cn(variant === "default" && "text-white", busy && "disabled:opacity-100", className)}
        >
          {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" />}
          {statusLabel}
        </Button>
        {busy ? (
          <div
            className="h-2 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? 0}
            aria-label={`${label} download`}
          >
            {percent && percent > 0 ? (
              <div
                className="h-full rounded-full bg-sky-500 transition-[width] duration-150"
                style={{ width: `${percent}%` }}
              />
            ) : (
              <div className="h-full w-1/3 animate-pulse rounded-full bg-sky-500" />
            )}
          </div>
        ) : null}
      </div>
      {mounted && busy
        ? createPortal(
            <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[80] flex justify-center px-4">
              <div className="pointer-events-auto w-full max-w-md rounded-2xl border border-border bg-background p-4 shadow-lg">
                <div className="flex items-center gap-2">
                  <Loader2 className="size-4 animate-spin text-sky-500" aria-hidden />
                  <p className="font-medium text-foreground">
                    {percent && percent > 0 ? `Downloading ${label}` : `Preparing ${label}`}
                  </p>
                  <span className="ml-auto text-sm font-semibold tabular-nums text-sky-600">
                    {percent && percent > 0 ? `${percent}%` : "…"}
                  </span>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                  {percent && percent > 0 ? (
                    <div
                      className="h-full rounded-full bg-sky-500 transition-[width] duration-150"
                      style={{ width: `${percent}%` }}
                    />
                  ) : (
                    <div className="h-full w-1/3 animate-pulse rounded-full bg-sky-500" />
                  )}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
