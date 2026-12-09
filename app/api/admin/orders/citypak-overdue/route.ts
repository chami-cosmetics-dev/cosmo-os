import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { CITYPAK_OVERDUE_PERMISSION, CITYPAK_OVERDUE_UPDATE_TYPE_KEYS } from "@/lib/citypak-overdue/actions";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/rbac";
import { getCustomerName } from "@/lib/reports/csv";
import { listCitypakOverdueOrders } from "@/lib/task-reminders";

const bodySchema = z.object({
  orderId: z.string().min(1),
  type: z.enum(CITYPAK_OVERDUE_UPDATE_TYPE_KEYS),
  newPhone: z.string().trim().max(60).optional(),
  newAddress: z.string().trim().max(500).optional(),
  remarks: z.string().trim().max(500).optional(),
});

export async function POST(request: NextRequest) {
  const auth = await requirePermission(CITYPAK_OVERDUE_PERMISSION);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { user, roleNames } = auth.context!;
  const companyId = user!.companyId;
  if (!companyId) return NextResponse.json({ error: "No company" }, { status: 404 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { orderId, type, remarks } = parsed.data;
  const isDetails = type === "details_change";
  const newPhone = isDetails ? parsed.data.newPhone || null : null;
  const newAddress = isDetails ? parsed.data.newAddress || null : null;
  if (isDetails && !newPhone && !newAddress) {
    return NextResponse.json({ error: "Change the phone number or the address" }, { status: 400 });
  }

  const isAdmin = roleNames.includes("admin") || roleNames.includes("super_admin");
  const overdue = (await listCitypakOverdueOrders(companyId, isAdmin ? null : user!.id)).find(
    (row) => row.orderId === orderId,
  );
  if (!overdue) {
    return NextResponse.json({ error: "This order is not in your overdue list" }, { status: 404 });
  }
  const order = await prisma.order.findFirst({
    where: { id: orderId, companyId },
    select: { shippingAddress: true },
  });

  // The order itself is never changed; new details live only on this record and in the mail.
  const created = await prisma.citypakOverdueUpdate.createMany({
    data: [
      {
        companyId,
        orderId,
        waybillNo: overdue.waybillNo,
        invoiceLabel: overdue.invoiceLabel,
        customerName: getCustomerName(order?.shippingAddress) || null,
        merchantUserId: user!.id,
        type,
        newPhone,
        newAddress,
        remarks: remarks || null,
      },
    ],
    skipDuplicates: true,
  });
  if (created.count === 0) {
    return NextResponse.json({ error: "An update was already submitted for this waybill" }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
