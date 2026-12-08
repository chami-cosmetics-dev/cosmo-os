import { redirect } from "next/navigation";

import { CitypakOverduePanel } from "@/components/organisms/citypak-overdue-panel";
import { CITYPAK_OVERDUE_PERMISSION } from "@/lib/citypak-overdue/actions";
import { getPhoneFromAddress } from "@/lib/invoice-print-contact";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/rbac";
import { formatAddress, getCustomerName } from "@/lib/reports/csv";
import { listCitypakOverdueOrders } from "@/lib/task-reminders";

export const dynamic = "force-dynamic";

export default async function CitypakOverduePage() {
  const auth = await requirePermission(CITYPAK_OVERDUE_PERMISSION);
  if (!auth.ok) {
    if (auth.status === 401) redirect("/login");
    redirect("/dashboard");
  }
  const { user, roleNames } = auth.context!;
  const companyId = user!.companyId;
  if (!companyId) redirect("/dashboard");
  const isAdmin = roleNames.includes("admin") || roleNames.includes("super_admin");

  const overdue = await listCitypakOverdueOrders(companyId, isAdmin ? null : user!.id);
  const orders = await prisma.order.findMany({
    where: { companyId, id: { in: overdue.map((row) => row.orderId) } },
    select: {
      id: true,
      shippingAddress: true,
      customerPhone: true,
      assignedMerchant: { select: { name: true, email: true } },
      lineItems: { select: { quantity: true, productItem: { select: { productTitle: true } } } },
    },
  });
  // shortcut: newest 300 updates only, add paging when history outgrows it.
  const updates = await prisma.citypakOverdueUpdate.findMany({
    where: { companyId, ...(isAdmin ? {} : { merchantUserId: user!.id }) },
    orderBy: { createdAt: "desc" },
    take: 300,
    include: { merchant: { select: { name: true, email: true } } },
  });
  // Locks the row whoever submitted it, including updates older than the history list.
  const submitted = await prisma.citypakOverdueUpdate.findMany({
    where: { companyId, waybillNo: { in: overdue.map((row) => row.waybillNo) } },
    select: { waybillNo: true, sentAt: true },
  });

  const orderById = new Map(orders.map((order) => [order.id, order]));
  const stateByWaybill = new Map(
    submitted.map((row) => [row.waybillNo, row.sentAt ? ("sent" as const) : ("pending" as const)]),
  );

  return (
    <CitypakOverduePanel
      isAdmin={isAdmin}
      rows={overdue.map((row) => {
        const order = orderById.get(row.orderId);
        return {
          ...row,
          merchantName: order?.assignedMerchant?.name ?? order?.assignedMerchant?.email ?? "Unassigned",
          customerName: getCustomerName(order?.shippingAddress),
          phone: getPhoneFromAddress(order?.shippingAddress) || order?.customerPhone || "",
          address: formatAddress(order?.shippingAddress),
          items: (order?.lineItems ?? []).map((line) => `${line.quantity} × ${line.productItem.productTitle}`),
          state: stateByWaybill.get(row.waybillNo) ?? null,
        };
      })}
      history={updates.map((row) => ({
        id: row.id,
        invoiceLabel: row.invoiceLabel,
        waybillNo: row.waybillNo,
        type: row.type,
        newPhone: row.newPhone,
        newAddress: row.newAddress,
        remarks: row.remarks,
        merchantName: row.merchant?.name ?? row.merchant?.email ?? "—",
        createdAt: row.createdAt.toISOString(),
        sentAt: row.sentAt?.toISOString() ?? null,
      }))}
    />
  );
}
