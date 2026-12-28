import "server-only";
import { findContactMastersByPhones } from "@/lib/contacts/find-by-phones";
import { attachSlimOrderRawPayloads } from "@/lib/orders/slim-raw-payload";
import { prisma } from "@/lib/prisma";
import { buildCouponToMerchantMap, buildResignedCouponMap, getMerchantGroupUserMap, resignedMerchantUserWhere } from "@/lib/merchant-groups";
import { resolveCustomerPhone, resolveShippingPhone } from "@/lib/order-sms-resolvers";
import { getMerchantCouponCode } from "@/lib/order-merchant-coupon";
import { getOrderDiscountCouponCode } from "@/lib/order-discount-coupon";
import { resolveDumpMerchantName } from "@/lib/reports/order-dump";
import { formatAppIsoDate, parseAppCalendarDayStart, parseAppCalendarDayEnd } from "@/lib/format-datetime";
import { buildErrorNumbersReport, errorNumberPhone } from "./error-numbers";
import { buildCustomerNumberSummaries, type CustomerNumberInvoice } from "./customer-number-summary";

export async function loadErrorNumbersReport(companyId: string, from: string, to: string, numbers: string[]) {
  const [users, resigned, userToGroup] = await Promise.all([
    prisma.user.findMany({ where: { companyId, couponCodes: { isEmpty: false } }, select: { id: true, knownName: true, name: true, email: true, couponCodes: true } }),
    prisma.user.findMany({ where: resignedMerchantUserWhere(companyId), select: { id: true, knownName: true, name: true, email: true, couponCodes: true, employeeProfile: { select: { resignedAt: true } } } }),
    getMerchantGroupUserMap(companyId),
  ]);
  const couponToMerchant = buildCouponToMerchantMap(users, userToGroup);
  const resignedCoupons = buildResignedCouponMap(resigned);
  const invoices: CustomerNumberInvoice[] = [];
  let cursor: string | undefined;
  while (true) {
    const orders = await attachSlimOrderRawPayloads(await prisma.order.findMany({
      where: { companyId, createdAt: { gte: parseAppCalendarDayStart(from)!, lte: parseAppCalendarDayEnd(to)! } },
      orderBy: { id: "asc" }, take: 1000, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, name: true, orderNumber: true, shopifyOrderId: true, erpnextInvoiceId: true, createdAt: true, sourceName: true, customerPhone: true, shippingAddress: true, billingAddress: true, erpnextCustomerId: true, financialStatus: true, fulfillmentStage: true, erpnextWarehouse: true, discountCodes: true,
        customer: { select: { id: true, companyId: true, createdAt: true } },
        assignedMerchant: { select: { id: true, knownName: true, name: true, email: true, couponCodes: true } } },
    }));
    for (const order of orders) {
      const shippingPhone = resolveShippingPhone(order) ?? "";
      const customerPhone = resolveCustomerPhone(order) ?? "";
      const identityPhone = errorNumberPhone(customerPhone || shippingPhone);
      const customer = order.customer?.companyId === companyId ? order.customer : null;
      const merchantCouponCode = getMerchantCouponCode({ ...order, assignedMerchantCouponCodes: order.assignedMerchant?.couponCodes ?? null, joinAllDiscountCodes: true });
      const merchant = resolveDumpMerchantName({ merchantCouponCode, discountCouponCode: getOrderDiscountCouponCode(order), couponToMerchant, resignedCoupons, orderDate: order.createdAt, assignedMerchantId: order.assignedMerchant?.id,
        assignedMerchantName: order.assignedMerchant?.knownName || order.assignedMerchant?.name || order.assignedMerchant?.email, userToGroup });
      invoices.push({ id: order.id, invoice: String(order.name ?? order.orderNumber ?? order.shopifyOrderId ?? ""), erpInvoice: order.erpnextInvoiceId ?? "", date: formatAppIsoDate(order.createdAt), customerPhone, shippingPhone, warehouse: order.erpnextWarehouse ?? "", merchant, pos: ["pos", "erpnext-pos"].includes(order.sourceName?.toLowerCase() ?? ""),
        customerKey: identityPhone ? `phone:${identityPhone}` : customer ? `customer:${customer.id}` : `invoice:${order.id}`,
        customerAddedOn: customer ? formatAppIsoDate(customer.createdAt) : null,
        status: order.financialStatus?.toLowerCase() === "voided" ? "voided" : order.fulfillmentStage.toLowerCase() === "returned_to_store" ? "Returned to Store" : "Completed" });
    }
    if (orders.length < 1000) break;
    cursor = orders[orders.length - 1].id;
  }
  // Resolve CRM registrations in batches, including secondary numbers. Never use the
  // invoice date as a registration date: historical imports can otherwise look new.
  const phoneContacts = new Map<string, { id: string; addedOn: string }>();
  const phones = [...new Set(invoices.map(i => errorNumberPhone(i.customerPhone || i.shippingPhone)).filter(Boolean))];
  for (let offset = 0; offset < phones.length; offset += 500) {
    const selected = new Set(phones.slice(offset, offset + 500));
    const variants = [...selected].flatMap(phone => phone.length === 9 ? [phone, `0${phone}`, `94${phone}`, `+94${phone}`] : [phone]);
    // Include original formatting as well as normalized local/international forms.
    for (const invoice of invoices) if (selected.has(errorNumberPhone(invoice.customerPhone || invoice.shippingPhone))) variants.push(invoice.customerPhone || invoice.shippingPhone);
    const contacts = (
      await findContactMastersByPhones(companyId, variants, {
        createdAt: true,
        phoneNumber: true,
        phones: { select: { phoneNumber: true } },
      })
    ).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
    for (const contact of contacts) for (const phone of [contact.phoneNumber, ...contact.phones.map(p => p.phoneNumber)]) {
      const normalized = errorNumberPhone(phone);
      const addedOn = formatAppIsoDate(contact.createdAt);
      const previous = phoneContacts.get(normalized);
      if (normalized && (!previous || addedOn < previous.addedOn)) phoneContacts.set(normalized, { id: contact.id, addedOn });
    }
  }
  for (const invoice of invoices) {
    const contact = phoneContacts.get(errorNumberPhone(invoice.customerPhone || invoice.shippingPhone));
    if (contact) {
      invoice.customerKey = `contact:${contact.id}`;
      if (!invoice.customerAddedOn || contact.addedOn < invoice.customerAddedOn) invoice.customerAddedOn = contact.addedOn;
    }
  }
  return { ...buildErrorNumbersReport(invoices, from, to, numbers), ...buildCustomerNumberSummaries(invoices, from, to) };
}
