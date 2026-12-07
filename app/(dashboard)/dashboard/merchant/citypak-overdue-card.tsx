import Link from "next/link";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { CitypakOverdueOrder } from "@/lib/task-reminders";

export function CitypakOverdueCard({ rows }: { rows: CitypakOverdueOrder[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          City Pack not delivered within 5 days ({rows.length})
        </CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">No overdue City Pack orders.</p>
        ) : (
          <div className="max-h-96 overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Waybill</TableHead>
                  <TableHead>Dispatched</TableHead>
                  <TableHead className="text-right">Days</TableHead>
                  <TableHead>City Pack status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.orderId}>
                    <TableCell>
                      <Link href={row.href} className="font-medium underline underline-offset-2">
                        {row.invoiceLabel}
                      </Link>
                    </TableCell>
                    <TableCell>{row.waybillNo}</TableCell>
                    <TableCell>
                      {new Date(row.dispatchedAt).toLocaleDateString("en-GB", {
                        timeZone: "Asia/Colombo",
                      })}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.daysSinceDispatch}
                    </TableCell>
                    <TableCell>{row.statusLabel}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
