"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  CALL_FOLLOW_UP_FIXED_KEY,
  CALL_FOLLOW_UP_FIXED_LABEL,
  CALL_FOLLOW_UP_SUMMARY_KEY,
  CALL_FOLLOW_UP_SUMMARY_LABEL,
  type CallFollowUpMerchantGroup,
} from "@/lib/call-follow-up-mail/constants";
import { notify } from "@/lib/notify";

type Merchant = { key: string; name: string; group: CallFollowUpMerchantGroup };

type ConfigResponse = {
  enabled: boolean;
  sendingDate: string | null;
  purchaseMonth: string | null;
  merchantEmails: Record<string, string>;
  ccOnline: string;
  ccShop: string;
  fixedEmail: string;
  fixedCc: string;
  sendTime: string | null;
  followUpEnabled: boolean;
  followUpDays: number;
  merchants: Merchant[];
  error?: string;
};

/** Summary mail: no counts / Excel (null / empty). */
type PreviewResponse = {
  /** Zero Grand Total: only this message (no mail, nothing sent). */
  noCustomers?: string;
  merchantName: string;
  group: CallFollowUpMerchantGroup | "summary";
  to: string[];
  cc: string[];
  subject: string;
  html: string;
  counts: Array<{ status: string; count: number }>;
  grandTotal: number | null;
  followUpCount: number | null;
  attachmentName: string | null;
  excelColumns: string[];
  excelRows: Array<{ phone: string; status: string }>;
  attachmentBase64: string | null;
  testSentTo: string | null;
  error?: string;
};

/** Save the previewed attachment (same bytes the mail attaches). */
function downloadBase64Xlsx(base64: string, fileName: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(
    new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

const SELECT_CLASS = "h-9 w-full max-w-sm rounded-md border border-border/70 bg-background/90 px-3 text-sm";

function MerchantEmailTable({
  title,
  merchants,
  emails,
  disabled,
  onChange,
}: {
  title: string;
  merchants: Merchant[];
  emails: Record<string, string>;
  disabled: boolean;
  onChange: (key: string, email: string) => void;
}) {
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-semibold">
        {title}{" "}
        <span className="text-muted-foreground font-normal">
          ({merchants.filter((m) => emails[m.key]?.trim()).length} of {merchants.length} with email)
        </span>
      </h4>
      <div className="max-h-80 overflow-auto rounded-md border border-border/60">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="sticky top-0 z-10 bg-card px-3 py-2 text-left font-medium shadow-[inset_0_-1px_0_var(--border)]">
                Merchant name
              </th>
              <th className="sticky top-0 z-10 bg-card px-3 py-2 text-left font-medium shadow-[inset_0_-1px_0_var(--border)]">
                Merchant email (To)
              </th>
            </tr>
          </thead>
          <tbody>
            {merchants.length === 0 && (
              <tr>
                <td colSpan={2} className="text-muted-foreground px-3 py-3">
                  No merchants.
                </td>
              </tr>
            )}
            {merchants.map((m) => (
              <tr key={m.key} className="border-t border-border/50">
                <td className="px-3 py-1.5 whitespace-nowrap">{m.name}</td>
                <td className="px-3 py-1.5">
                  <Input
                    type="email"
                    value={emails[m.key] ?? ""}
                    disabled={disabled}
                    onChange={(e) => onChange(m.key, e.target.value)}
                    placeholder="No email — no mail sent"
                    className="h-8"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface CallFollowUpMailSettingsFormProps {
  canEdit: boolean;
}

export function CallFollowUpMailSettingsForm({ canEdit }: CallFollowUpMailSettingsFormProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);

  const [enabled, setEnabled] = useState(false);
  const [sendingDate, setSendingDate] = useState("");
  const [purchaseMonth, setPurchaseMonth] = useState("");
  const [merchantEmails, setMerchantEmails] = useState<Record<string, string>>({});
  const [ccOnline, setCcOnline] = useState("");
  const [ccShop, setCcShop] = useState("");
  const [fixedEmail, setFixedEmail] = useState("");
  const [fixedCc, setFixedCc] = useState("");
  const [sendTime, setSendTime] = useState("09:00");
  const [followUpEnabled, setFollowUpEnabled] = useState(false);
  const [followUpDays, setFollowUpDays] = useState("14");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [merchants, setMerchants] = useState<Merchant[]>([]);
  const [selectedMerchant, setSelectedMerchant] = useState("");
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [noCustomers, setNoCustomers] = useState<string | null>(null);

  const isBusy = saving || previewBusy || testBusy;
  const [monthFocused, setMonthFocused] = useState(false);
  const online = useMemo(() => merchants.filter((m) => m.group === "online"), [merchants]);
  const shop = useMemo(() => merchants.filter((m) => m.group === "shop"), [merchants]);

  function applyConfig(data: ConfigResponse) {
    setEnabled(data.enabled);
    setSendingDate(data.sendingDate ?? "");
    setPurchaseMonth(data.purchaseMonth ?? "");
    setMerchantEmails(data.merchantEmails ?? {});
    setCcOnline(data.ccOnline ?? "");
    setCcShop(data.ccShop ?? "");
    setFixedEmail(data.fixedEmail ?? "");
    setFixedCc(data.fixedCc ?? "");
    setSendTime(data.sendTime ?? "09:00");
    setFollowUpEnabled(data.followUpEnabled ?? false);
    setFollowUpDays(String(data.followUpDays ?? 14));
    setMerchants(data.merchants ?? []);
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/company/call-follow-up-mail", {
          cache: "no-store",
        });
        const data = (await res.json().catch(() => ({}))) as ConfigResponse;
        if (cancelled) return;
        if (!res.ok) {
          setLoadError(
            typeof data.error === "string"
              ? data.error
              : `Failed to load Call Follow-up Mail settings (HTTP ${res.status}).`,
          );
          return;
        }
        applyConfig(data);
      } catch {
        if (!cancelled) setLoadError("Failed to load Call Follow-up Mail settings.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSave() {
    if (!canEdit) return;
    const days = Number(followUpDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      notify.error("Follow-up after (days) must be a whole number from 1 to 365.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/admin/company/call-follow-up-mail", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          sendingDate: sendingDate || null,
          purchaseMonth: purchaseMonth || null,
          merchantEmails,
          ccOnline,
          ccShop,
          fixedEmail,
          fixedCc,
          sendTime: sendTime || null,
          followUpEnabled,
          followUpDays: days,
        }),
      });
      const data = (await res.json()) as ConfigResponse;
      if (!res.ok) {
        notify.error(typeof data.error === "string" ? data.error : "Failed to save settings");
        return;
      }
      applyConfig(data);
      notify.success("Call Follow-up Mail settings saved.");
    } catch {
      notify.error("Failed to save settings");
    } finally {
      setSaving(false);
    }
  }

  async function handlePreview(sendTest: boolean) {
    if (!selectedMerchant) {
      notify.error("Pick a merchant first.");
      return;
    }
    if (!purchaseMonth) {
      notify.error("Set the Last purchase month first.");
      return;
    }
    if (sendTest && !canEdit) return;
    if (sendTest) setTestBusy(true);
    else setPreviewBusy(true);
    try {
      const res = await fetch("/api/admin/company/call-follow-up-mail/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchantKey: selectedMerchant,
          purchaseMonth,
          sendTest,
        }),
      });
      const data = (await res.json()) as PreviewResponse;
      if (!res.ok) {
        notify.error(
          typeof data.error === "string" ? data.error : sendTest ? "Test email failed" : "Preview failed",
        );
        return;
      }
      if (data.noCustomers) {
        setPreview(null);
        setNoCustomers(data.noCustomers);
        notify.info(data.noCustomers);
        return;
      }
      setNoCustomers(null);
      setPreview(data);
      if (sendTest) notify.success(`Test email sent to ${data.testSentTo ?? "you"}.`);
      else if (data.grandTotal === null) notify.success("Preview ready.");
      else notify.success(`Preview ready (${data.grandTotal} number${data.grandTotal === 1 ? "" : "s"}).`);
    } catch {
      notify.error(sendTest ? "Test email failed" : "Preview failed");
    } finally {
      if (sendTest) setTestBusy(false);
      else setPreviewBusy(false);
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Loading Call Follow-up Mail…
        </CardContent>
      </Card>
    );
  }

  const setEmail = (key: string, email: string) => setMerchantEmails((prev) => ({ ...prev, [key]: email }));

  if (loadError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Call Follow-up Mail</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-destructive">{loadError}</CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Call Follow-up Mail</CardTitle>
        <CardDescription>
          On the Sending date, each merchant with an email gets their own mail: call status counts for their
          customers who last purchased in the selected month (calls counted from the 1st of the next month to
          the sending day), plus an Excel of numbers still needing a call (N/A, Not Responding, Busy). ERROR
          NUMBER, not-allocated and unlisted-merchant numbers go in one mail to the fixed mail. Subject and
          body are edited in Email Templates → &quot;Call Follow-up Mail&quot; template. Online / Shop follows
          the staff &quot;Shop merchant&quot; setting.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-sm font-medium" htmlFor="cfu-sending-date">
              Sending date
            </label>
            <Input
              id="cfu-sending-date"
              type="date"
              value={sendingDate}
              disabled={!canEdit || isBusy}
              onChange={(e) => setSendingDate(e.target.value)}
              className="max-w-xs"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium" htmlFor="cfu-send-time">
              Send time (Colombo)
            </label>
            <Input
              id="cfu-send-time"
              type="time"
              value={sendTime}
              disabled={!canEdit || isBusy}
              onChange={(e) => setSendTime(e.target.value)}
              className="max-w-xs"
            />
            <p className="text-muted-foreground mt-1 text-xs">Goes out within 5 minutes of this time.</p>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium" htmlFor="cfu-purchase-month">
              Last purchase month
            </label>
            {/* Native month picker; when empty and not focused, its dashes are hidden behind a placeholder. */}
            <div className="relative max-w-xs">
              <Input
                id="cfu-purchase-month"
                type="month"
                value={purchaseMonth}
                disabled={!canEdit || isBusy}
                onChange={(e) => setPurchaseMonth(e.target.value)}
                onFocus={() => setMonthFocused(true)}
                onBlur={() => setMonthFocused(false)}
                onClick={(e) => {
                  try {
                    e.currentTarget.showPicker?.();
                  } catch {
                    // showPicker can throw if not allowed; typing still works.
                  }
                }}
                className={!purchaseMonth && !monthFocused ? "text-transparent" : undefined}
              />
              {!purchaseMonth && !monthFocused ? (
                <span className="text-muted-foreground pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm">
                  Select month and year
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={enabled}
            disabled={!canEdit || isBusy}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          Enabled (sends automatically on the Sending date at the Send time)
        </label>

        <div className="space-y-2 rounded-md border border-border/60 p-3">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={followUpEnabled}
                disabled={!canEdit || isBusy}
                onChange={(e) => setFollowUpEnabled(e.target.checked)}
              />
              Send follow-up mail (2 weeks after the first mail)
            </label>
            <div className="flex items-center gap-2">
              <label htmlFor="cfu-followup-days" className="text-sm font-medium">
                Follow-up after (days)
              </label>
              <Input
                id="cfu-followup-days"
                type="number"
                min={1}
                max={365}
                step={1}
                value={followUpDays}
                disabled={!canEdit || isBusy}
                onChange={(e) => setFollowUpDays(e.target.value)}
                className="w-24"
              />
            </div>
          </div>
          <p className="text-muted-foreground text-xs">
            Saved with each run when its first mails go out: if ticked then, every merchant, the fixed
            email and the summary get a follow-up this many days after the run&apos;s first successful
            send (a Resend counts), comparing the first mail&apos;s counts with that day. Changing it
            later does not affect a run that was already sent.
          </p>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <MerchantEmailTable
            title="Online merchants"
            merchants={online}
            emails={merchantEmails}
            disabled={!canEdit || isBusy}
            onChange={setEmail}
          />
          <MerchantEmailTable
            title="Shop merchants"
            merchants={shop}
            emails={merchantEmails}
            disabled={!canEdit || isBusy}
            onChange={setEmail}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium" htmlFor="cfu-cc-online">
              CC (Online)
            </label>
            <Input
              id="cfu-cc-online"
              value={ccOnline}
              disabled={!canEdit || isBusy}
              onChange={(e) => setCcOnline(e.target.value)}
              placeholder="a@example.com, b@example.com"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium" htmlFor="cfu-cc-shop">
              CC (Shop)
            </label>
            <Input
              id="cfu-cc-shop"
              value={ccShop}
              disabled={!canEdit || isBusy}
              onChange={(e) => setCcShop(e.target.value)}
              placeholder="a@example.com, b@example.com"
            />
          </div>
        </div>

        <div className="space-y-2 rounded-md border border-border/60 p-3">
          <h4 className="text-sm font-semibold">
            Fixed mail{" "}
            <span className="text-muted-foreground font-normal">
              (ERROR NUMBER / not allocated / unlisted merchants — one mail)
            </span>
          </h4>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium" htmlFor="cfu-fixed-to">
                To
              </label>
              <Input
                id="cfu-fixed-to"
                value={fixedEmail}
                disabled={!canEdit || isBusy}
                onChange={(e) => setFixedEmail(e.target.value)}
                placeholder="ops@example.com"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium" htmlFor="cfu-fixed-cc">
                CC
              </label>
              <Input
                id="cfu-fixed-cc"
                value={fixedCc}
                disabled={!canEdit || isBusy}
                onChange={(e) => setFixedCc(e.target.value)}
                placeholder="a@example.com, b@example.com"
              />
            </div>
          </div>
        </div>

        <div>
          <Button disabled={!canEdit || isBusy} onClick={() => void handleSave()}>
            {saving ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Saving...
              </>
            ) : (
              "Save"
            )}
          </Button>
        </div>

        <div className="space-y-3 border-t border-border/60 pt-4">
          <label className="mb-1.5 block text-sm font-medium" htmlFor="cfu-merchant">
            Merchant
          </label>
          <select
            id="cfu-merchant"
            value={selectedMerchant}
            disabled={isBusy}
            onChange={(e) => setSelectedMerchant(e.target.value)}
            className={SELECT_CLASS}
          >
            <option value="">Select a merchant…</option>
            <optgroup label="Online">
              {online.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Shop">
              {shop.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Fixed email">
              <option value={CALL_FOLLOW_UP_FIXED_KEY}>{CALL_FOLLOW_UP_FIXED_LABEL}</option>
            </optgroup>
            <optgroup label="Summary (all merchants)">
              <option value={CALL_FOLLOW_UP_SUMMARY_KEY}>{CALL_FOLLOW_UP_SUMMARY_LABEL}</option>
            </optgroup>
          </select>
          <p className="text-muted-foreground text-xs">
            Preview and Send test email need only the Last purchase month (saved or not) and count calls up to
            today. The test email goes only to you, never to the merchant. The summary mail&apos;s To / CC are
            set on its Email Template (Call Follow-up Summary).
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={isBusy} onClick={() => void handlePreview(false)}>
              {previewBusy ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Previewing...
                </>
              ) : (
                "Preview"
              )}
            </Button>
            <Button
              disabled={!canEdit || isBusy}
              className="bg-teal-700 text-white hover:bg-teal-800"
              onClick={() => void handlePreview(true)}
            >
              {testBusy ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Sending...
                </>
              ) : (
                "Send test email"
              )}
            </Button>
          </div>

          {noCustomers ? (
            <p className="rounded-md border border-dashed border-border/70 bg-muted/20 px-3 py-4 text-center text-sm text-muted-foreground">
              {noCustomers}
            </p>
          ) : null}

          {preview && (
            <div className="space-y-3 rounded-md border border-border/60 bg-muted/20 p-3 text-sm">
              <div className="space-y-0.5 text-xs">
                <p>
                  <span className="text-muted-foreground">To:</span>{" "}
                  {preview.to.join(", ") ||
                    (preview.group === "summary"
                      ? "— (no To on the Call Follow-up Summary template, live mail fails)"
                      : "— (no email set, live mail not sent)")}
                </p>
                <p>
                  <span className="text-muted-foreground">CC:</span> {preview.cc.join(", ") || "—"}
                </p>
                <p>
                  <span className="text-muted-foreground">Subject:</span> {preview.subject}
                </p>
                <p>
                  <span className="text-muted-foreground">Attachment:</span>{" "}
                  {preview.attachmentName ? (
                    <>
                      {preview.attachmentName} ({preview.followUpCount} row
                      {preview.followUpCount === 1 ? "" : "s"})
                    </>
                  ) : (
                    "None"
                  )}
                </p>
              </div>
              <iframe
                title="Call Follow-up Mail preview"
                srcDoc={preview.html}
                sandbox=""
                className="h-96 w-full rounded border border-border/60 bg-white"
              />

              {preview.attachmentBase64 && preview.attachmentName ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold">
                      Excel preview{" "}
                      <span className="text-muted-foreground font-normal">
                        ({preview.excelRows.length} row
                        {preview.excelRows.length === 1 ? "" : "s"})
                      </span>
                    </h4>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => downloadBase64Xlsx(preview.attachmentBase64!, preview.attachmentName!)}
                    >
                      <Download className="size-4" aria-hidden />
                      Download Excel
                    </Button>
                  </div>
                  <div className="max-h-80 overflow-auto rounded-md border border-border/60">
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          {preview.excelColumns.map((col) => (
                            <th
                              key={col}
                              className="sticky top-0 z-10 bg-card px-3 py-2 text-left font-medium shadow-[inset_0_-1px_0_var(--border)]"
                            >
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {preview.excelRows.length === 0 ? (
                          <tr>
                            <td colSpan={2} className="text-muted-foreground px-3 py-3">
                              No rows — the Excel has only the header.
                            </td>
                          </tr>
                        ) : (
                          preview.excelRows.map((row, i) => (
                            <tr key={`${row.phone}-${i}`} className="border-t border-border/50">
                              <td className="px-3 py-1.5 font-mono">{row.phone}</td>
                              <td className="px-3 py-1.5">{row.status}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
