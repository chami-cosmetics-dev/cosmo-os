import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()
const ORDER_ID = "cmx1iq39y008djp07fnvqkkko"

async function main() {
  const before = await prisma.order.findUnique({
    where: { id: ORDER_ID },
    select: {
      id: true,
      name: true,
      orderNumber: true,
      financialStatus: true,
      fulfillmentStage: true,
      fulfillmentStatus: true,
      revertedFromInvoiceCompleteAt: true,
      erpReturnSalesInvoiceIds: true,
      packageReadyAt: true,
      cancelledAt: true,
    },
  })
  console.log("BEFORE", JSON.stringify(before, null, 2))

  if (!before) throw new Error("Order not found")
  if (before.name !== "60021791") throw new Error(`Unexpected order name: ${before.name}`)

  const now = new Date()
  const after = await prisma.order.update({
    where: { id: ORDER_ID },
    data: {
      financialStatus: "paid",
      fulfillmentStage: "ready_to_dispatch",
      fulfillmentStageEnteredAt: now,
      fulfillmentStatus: "unfulfilled",
      // Keep history of mistaken CN, but Cosmo state must match live ERP Paid SI.
      packageReadyAt: null,
      packageReadyById: null,
      packageOnHoldAt: null,
      packageHoldReasonId: null,
      dispatchedAt: null,
      dispatchedById: null,
      dispatchedByRiderId: null,
      dispatchedByCourierServiceId: null,
      dispatchedToCustomer: false,
      deliveryCompleteAt: null,
      deliveryCompleteById: null,
      invoiceCompleteAt: null,
      invoiceCompleteById: null,
      deliveryOutcome: "pending",
      deliveryFailedReason: null,
      cancelledAt: null,
      cancelReason: null,
      cancelledById: null,
      cancelKind: null,
    },
    select: {
      id: true,
      name: true,
      orderNumber: true,
      financialStatus: true,
      fulfillmentStage: true,
      fulfillmentStatus: true,
      revertedFromInvoiceCompleteAt: true,
      erpReturnSalesInvoiceIds: true,
      packageReadyAt: true,
      cancelledAt: true,
    },
  })

  console.log("AFTER", JSON.stringify(after, null, 2))
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
