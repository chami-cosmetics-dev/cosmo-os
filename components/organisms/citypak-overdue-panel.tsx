"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  CITYPAK_OVERDUE_UPDATE_TYPES,
  CITYPAK_OVERDUE_UPDATE_TYPE_KEYS,
  type CitypakOverdueUpdateType,
} from "@/lib/citypak-overdue/actions";
import { formatAppStoredDateTime } from "@/lib/format-datetime";
import { notify } from "@/lib/notify";

type OverdueRow = {
  orderId: string;
  waybillNo: string;
  invoiceLabel: string;
  daysSinceDispatch: number;
  statusLabel: string;
  merchantName: string;
  customerName: string;
  phone: string;
  address: string;
  items: string[];
  state: "pending" | "sent" | null;
};

type HistoryRow = {
  id: string;
  invoiceLabel: string;
  waybillNo: string;
  type: string;
  newPhone: string | null;
  newAddress: string | null;
  remarks: string | null;
  merchantName: string;
  createdAt: string;
  sentAt: string | null;
};

export function CitypakOverduePanel({
  rows,
  history,
  isAdmin,
}: {
  rows: OverdueRow[];
  history: HistoryRow[];
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<OverdueRow | null>(null);
  const [type, setType] = useState<CitypakOverdueUpdateType | "">("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);

  const groups = new Map<string, OverdueRow[]>();
  for (const row of rows) groups.set(row.merchantName, [...(groups.get(row.merchantName) ?? []), row]);

  function open(row: OverdueRow) {
    setSelected(row);
    setType("");
    setPhone(row.phone);
    setAddress(row.address);
    setRemarks("");
  }

  const newPhone = phone.trim() !== selected?.phone.trim() ? phone.trim() : "";
  const newAddress = address.trim() !== selected?.address.trim() ? address.trim() : "";
  const canSubmit = Boolean(type) && (type !== "details_change" || Boolean(newPhone || newAddress));

  async function submit() {
    if (!selected) return;
    setSaving(true);
    try {
      const res = await fetch("/api/admin/orders/citypak-overdue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: selected.orderId, type, newPhone, newAddress, remarks }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Could not save the update");
      notify.success("Saved. It goes out in the 4.30 pm mail.");
      setSelected(null);
      router.refresh();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : "Could not save the update");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">CityPak Overdue</h1>
        <p className="text-muted-foreground text-sm">
          Not delivered more than 5 days after dispatch. Updates are mailed at 4.30 pm.
        </p>
      </div>
      <Tabs defaultValue="overdue">
        <TabsList>
          <TabsTrigger value="overdue">Overdue ({rows.length})</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="overdue" className="space-y-4">
          {rows.length === 0 && <p className="text-muted-foreground text-sm">No overdue CityPak orders.</p>}
          {[...groups]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([merchant, list]) => (
              <Card key={merchant}>
                <CardHeader>
                  <CardTitle className="text-base">
                    {merchant} ({list.length})
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Order</TableHead>
                        <TableHead>Waybill</TableHead>
                        <TableHead>Customer</TableHead>
                        <TableHead className="text-right">Days</TableHead>
                        <TableHead>CityPak status</TableHead>
                        <TableHead className="text-right">Update</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {list.map((row) => (
                        <TableRow key={row.orderId}>
                          <TableCell className="font-medium">{row.invoiceLabel}</TableCell>
                          <TableCell>{row.waybillNo}</TableCell>
                          <TableCell>
                            {row.customerName}
                            <div className="text-muted-foreground text-xs">{row.phone}</div>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{row.daysSinceDispatch}</TableCell>
                          <TableCell>{row.statusLabel}</TableCell>
                          <TableCell className="text-right">
                            {row.state === "sent" ? (
                              <span className="text-muted-foreground text-sm">Mail sent</span>
                            ) : row.state === "pending" ? (
                              <span className="text-muted-foreground text-sm">Waiting to send</span>
                            ) : (
                              <Button size="sm" variant="outline" onClick={() => open(row)}>
                                Update
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            ))}
        </TabsContent>

        <TabsContent value="history">
          {history.length === 0 ? (
            <p className="text-muted-foreground text-sm">No updates yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Submitted</TableHead>
                  <TableHead>Order</TableHead>
                  <TableHead>Waybill</TableHead>
                  {isAdmin && <TableHead>Merchant</TableHead>}
                  <TableHead>Update</TableHead>
                  <TableHead>Mail</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((row) => {
                  const info = CITYPAK_OVERDUE_UPDATE_TYPES[row.type as CitypakOverdueUpdateType];
                  return (
                    <TableRow key={row.id}>
                      <TableCell>{formatAppStoredDateTime(row.createdAt)}</TableCell>
                      <TableCell>{row.invoiceLabel}</TableCell>
                      <TableCell>{row.waybillNo}</TableCell>
                      {isAdmin && <TableCell>{row.merchantName}</TableCell>}
                      <TableCell className="whitespace-normal">
                        {info.label} → {info.action}
                        <div className="text-muted-foreground text-xs">
                          {[
                            row.newPhone && `Phone: ${row.newPhone}`,
                            row.newAddress && `Address: ${row.newAddress}`,
                            row.remarks,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </TableCell>
                      <TableCell>
                        {row.sentAt ? `Sent ${formatAppStoredDateTime(row.sentAt)}` : "Waiting to send"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </TabsContent>
      </Tabs>

      <Dialog open={selected !== null} onOpenChange={(isOpen) => !isOpen && !saving && setSelected(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{selected?.invoiceLabel}</DialogTitle>
            <DialogDescription>
              Waybill {selected?.waybillNo} · {selected?.statusLabel}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <div>
              <p className="font-medium">
                {selected?.customerName} · {selected?.phone}
              </p>
              <p className="text-muted-foreground">{selected?.address}</p>
              <ul className="text-muted-foreground mt-1 list-disc pl-4">
                {selected?.items.map((item, index) => <li key={index}>{item}</li>)}
              </ul>
            </div>
            <Select value={type} onValueChange={(value) => setType(value as CitypakOverdueUpdateType)}>
              <SelectTrigger className="w-full" aria-label="Customer feedback">
                <SelectValue placeholder="Select customer feedback" />
              </SelectTrigger>
              <SelectContent>
                {CITYPAK_OVERDUE_UPDATE_TYPE_KEYS.map((key) => (
                  <SelectItem key={key} value={key}>
                    {CITYPAK_OVERDUE_UPDATE_TYPES[key].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {type && <p>CityPak action: {CITYPAK_OVERDUE_UPDATE_TYPES[type].action}</p>}
            {type === "details_change" && (
              <>
                <label className="block space-y-1">
                  <span>Contact number</span>
                  <Input value={phone} maxLength={60} onChange={(e) => setPhone(e.target.value)} />
                </label>
                <label className="block space-y-1">
                  <span>Delivery address</span>
                  <Textarea value={address} maxLength={500} onChange={(e) => setAddress(e.target.value)} />
                </label>
              </>
            )}
            <label className="block space-y-1">
              <span>Remarks (optional)</span>
              <Textarea value={remarks} maxLength={500} onChange={(e) => setRemarks(e.target.value)} />
            </label>
            <p className="text-muted-foreground text-xs">You can submit only once for this waybill.</p>
            <Button className="w-full" disabled={!canSubmit || saving} onClick={submit}>
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Submit
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
