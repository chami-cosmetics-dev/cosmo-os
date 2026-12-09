import "dotenv/config";
import { prisma } from "@/lib/prisma";
import { loadKokoRefNumbersForOrders } from "@/lib/approval-koko-list";
import { loadDumpContactFieldsByPhones } from "@/lib/reports/dump-contact-fields";
import { resolveDumpPaymentGateway } from "@/lib/reports/order-dump";
import { resolveCustomerPhone } from "@/lib/order-sms-resolvers";
import { fetchErpPaymentLegsByInvoice } from "@/lib/book-notes/erp-payment-legs";

const t = async <T>(l: string, f: () => Promise<T>) => { const s = Date.now(); const r = await f(); console.log(l.padEnd(34), Date.now() - s, "ms"); return r; };
(async () => {
  const co = await prisma.company.findFirst({ select: { id: true } });
  const companyId = co!.id;
  const to = new Date(), from = new Date(Date.now() - 89 * 864e5);
  const where = { companyId, createdAt: { gte: from, lte: to } };
  console.log("orders in 90d:", await t("count", () => prisma.order.count({ where })));
  const orders = await t("page findMany (2000 + include)", () => prisma.order.findMany({
    where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 2000,
    include: {
      companyLocation: { select: { name: true, erpnextCompany: true, erpnextInstance: { select: { baseUrl: true, apiKey: true, apiSecret: true } } } },
      assignedMerchant: { select: { id: true, knownName: true, name: true, email: true, couponCodes: true } },
      dispatchedBy: { select: { knownName: true, name: true, email: true } }, dispatchedByRider: { select: { knownName: true, name: true, mobile: true } },
      dispatchedByCourierService: { select: { name: true } }, lastPrintedBy: { select: { knownName: true, name: true, email: true } },
      deliveryCompleteBy: { select: { knownName: true, name: true, email: true } }, invoiceCompleteBy: { select: { knownName: true, name: true, email: true } },
      paymentEntries: { select: { modeOfPayment: true } }, returns: { orderBy: { returnDate: "desc" }, take: 1, select: { cancelRemark: true, returnRemark: true } },
      _count: { select: { lineItems: true } },
    },
  }));
  const ids = orders.map((o) => o.id);
  await t("koko refs", () => loadKokoRefNumbersForOrders(companyId, ids));
  await t("contact fields by phone", () => loadDumpContactFieldsByPhones(companyId, orders.map((o) => resolveCustomerPhone(o)), null));
  const missing = orders.filter((o) => !resolveDumpPaymentGateway({ paymentGatewayPrimary: o.paymentGatewayPrimary, paymentGatewayNames: o.paymentGatewayNames, paymentEntryModes: o.paymentEntries.map((e) => e.modeOfPayment), rawPayload: o.rawPayload, financialStatus: o.financialStatus }));
  console.log("orders lacking gateway (-> live ERP):", missing.length, "of", orders.length);
  const inst = missing.find((o) => o.companyLocation.erpnextInstance)?.companyLocation.erpnextInstance;
  if (inst) {
    const names = missing.slice(0, 60).map((o) => o.erpnextInvoiceId?.trim() || o.name?.trim() || "").filter(Boolean);
    const m = await t("ERP legs, ONE chunk of 60", () => fetchErpPaymentLegsByInvoice({ ...inst, invoiceNames: names, timeoutMs: 15000 }));
    console.log("chunk returned legs for", m.size, "of", names.length);
    console.log("=> chunks needed this page:", Math.ceil(missing.length / 60), "(4 workers, 4.5s budget)");
  }
  await prisma.$disconnect();
})();
