import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()

async function main() {
  const o = await prisma.order.findFirst({
    where: {
      OR: [
        { name: "60021791" },
        { orderNumber: "600-009002" },
        { shopifyOrderId: "60021791" },
        { name: "600-009002" },
        { orderNumber: "60021791" },
      ],
    },
    select: {
      id: true,
      name: true,
      orderNumber: true,
      financialStatus: true,
      fulfillmentStage: true,
      fulfillmentStatus: true,
      cancelledAt: true,
      cancelReason: true,
      erpnextInvoiceId: true,
      erpReturnSalesInvoiceIds: true,
      revertedFromInvoiceCompleteAt: true,
      dispatchedAt: true,
      packageReadyAt: true,
      sourceName: true,
      paymentGatewayPrimary: true,
      paymentGatewayNames: true,
      companyLocationId: true,
      company: { select: { name: true } },
      companyLocation: { select: { name: true, shortName: true, erpnextCompany: true } },
      returns: {
        orderBy: { returnDate: "desc" },
        take: 5,
        select: {
          id: true,
          actionType: true,
          actionStatus: true,
          remarkTemplate: true,
          cancelRemark: true,
          returnRemark: true,
          returnDate: true,
        },
      },
      approvalRequests: {
        orderBy: { createdAt: "desc" },
        take: 8,
        select: { id: true, type: true, status: true, createdAt: true, reviewNote: true },
      },
    },
  })
  console.log(JSON.stringify(o, null, 2))
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
