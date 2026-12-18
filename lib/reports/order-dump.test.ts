import { describe, expect, it } from "vitest";

import {
  countCsvDataRows,
  createCsvRowCounter,
  compareDumpKeys,
  dumpFinalizeHref,
  dumpInvoiceKeyPages,
  dumpInvoicePlanHref,
  dumpPageIncludesHeader,
  dumpYearRange,
  dumpWindowPageHref,
  isInDumpKeyWindow,
  nextDumpPageHref,
  readDumpKeyWindow,
  dumpExposeHeaders,
  dumpProgressPercent,
  parseContentDispositionFilename,
  parseDumpCountHeader,
  parseDumpFlagHeader,
  parseDumpTotalHeader,
} from "@/lib/reports/dump-download";
import {
  createOrderInvoiceItemRow,
  createOrderInvoiceRow,
  getOrderInvoiceCsvHeaders,
  getOrderInvoiceItemCsvHeaders,
  joinDumpCouponCodes,
  resolveDumpCompletedAt,
  resolveDumpMerchantName,
  resolveDumpPaymentGateway,
} from "@/lib/reports/order-dump";
import { getOrderDiscountCouponCode } from "@/lib/order-discount-coupon";
import { getMerchantCouponCode } from "@/lib/order-merchant-coupon";

describe("joinDumpCouponCodes", () => {
  it("joins POS merchant + customer coupons without duplicates", () => {
    const merchant = getMerchantCouponCode({
      sourceName: "erpnext-pos",
      discountCodes: [
        { code: "SV20" },
        { code: "MER99-Dinuli", amount: 0 },
      ],
      rawPayload: {
        data: {
          coupon_code: "SV20",
          custom_merchant_coupon_code: "MER99-Dinuli",
        },
      },
    });
    const discount = getOrderDiscountCouponCode({
      sourceName: "erpnext-pos",
      discountCodes: [
        { code: "SV20" },
        { code: "MER99-Dinuli", amount: 0 },
      ],
      rawPayload: {
        data: {
          coupon_code: "SV20",
          custom_merchant_coupon_code: "MER99-Dinuli",
        },
      },
    });

    expect(merchant).toBe("MER99-Dinuli");
    expect(discount).toBe("SV20");
    expect(joinDumpCouponCodes(merchant, discount)).toBe("MER99-Dinuli,SV20");
  });

  it("keeps a POS customer coupon when no merchant code exists", () => {
    expect(
      joinDumpCouponCodes(
        getMerchantCouponCode({
          sourceName: "erpnext-pos",
          discountCodes: [{ code: "June15" }],
          rawPayload: { coupon_code: "June15" },
        }),
        getOrderDiscountCouponCode({
          sourceName: "erpnext-pos",
          discountCodes: [{ code: "June15" }],
          rawPayload: { coupon_code: "June15" },
        }),
      ),
    ).toBe("June15");
  });
});

describe("resolveDumpMerchantName", () => {
  const couponToMerchant = new Map([
    ["mer91", { id: "sandali", name: "sandali" }],
  ]);
  const userToGroup = new Map<string, { id: string; name: string }>();

  it("puts staffdc, dir100, and staffvat in Staff Sales even with a MER code", () => {
    for (const discount of ["staffdc", "DIR100", "staffvat"]) {
      expect(
        resolveDumpMerchantName({
          merchantCouponCode: "MER91-Sandali",
          discountCouponCode: discount,
          couponToMerchant,
          assignedMerchantId: "sandali",
          assignedMerchantName: "sandali",
          userToGroup,
        }),
      ).toBe("Staff Sales");
    }
  });

  it("keeps mapped MER merchant when no staff coupon is present", () => {
    expect(
      resolveDumpMerchantName({
        merchantCouponCode: "MER91",
        discountCouponCode: "SV20",
        couponToMerchant,
        assignedMerchantId: "sandali",
        assignedMerchantName: "sandali",
        userToGroup,
      }),
    ).toBe("sandali");
  });

  it("falls back to assigned merchant when coupons do not map", () => {
    expect(
      resolveDumpMerchantName({
        merchantCouponCode: null,
        discountCouponCode: null,
        couponToMerchant,
        assignedMerchantId: "sandali",
        assignedMerchantName: "sandali",
        userToGroup,
      }),
    ).toBe("sandali");
  });

  it("reused code: old orders show the resigned owner, newer orders the current owner", () => {
    const resignedCoupons = new Map([
      ["mer91", [{ id: "old", name: "Old Owner", resignedAt: new Date("2026-06-30") }]],
    ]);
    const base = { merchantCouponCode: "MER91", couponToMerchant, resignedCoupons, userToGroup };
    expect(resolveDumpMerchantName({ ...base, orderDate: new Date("2026-05-01") })).toBe("Old Owner");
    expect(resolveDumpMerchantName({ ...base, orderDate: new Date("2026-08-01") })).toBe("sandali");
    // No active owner: resigned name still shown, whatever the date.
    expect(
      resolveDumpMerchantName({ ...base, couponToMerchant: new Map(), orderDate: new Date("2026-08-01") }),
    ).toBe("Old Owner");
  });
});

describe("resolveDumpPaymentGateway", () => {
  it("falls back to OrderPaymentEntry mode when gateway columns are empty", () => {
    expect(
      resolveDumpPaymentGateway({
        paymentGatewayPrimary: null,
        paymentGatewayNames: [],
        paymentEntryModes: ["Credit Card", "Credit Card"],
      }),
    ).toBe("Credit Card");
  });

  it("skips None / N/A placeholders before payment entry modes", () => {
    expect(
      resolveDumpPaymentGateway({
        paymentGatewayPrimary: "None",
        paymentGatewayNames: ["N/A"],
        paymentEntryModes: ["Cash"],
      }),
    ).toBe("Cash");
  });

  it("reads Adapt cash/card context when paymentMethod is blank", () => {
    expect(
      resolveDumpPaymentGateway({
        paymentMethod: "N/A",
        rawPaymentContext: { cash: 1000, card: 0 },
      }),
    ).toBe("Cash");
  });

  it("falls back to Paid when financialStatus is paid and no mode exists", () => {
    expect(
      resolveDumpPaymentGateway({
        paymentGatewayPrimary: null,
        paymentGatewayNames: [],
        financialStatus: "paid",
      }),
    ).toBe("Paid");
  });
});

describe("resolveDumpCompletedAt", () => {
  const invoiceAt = new Date("2026-10-04T06:46:44.000Z");
  const deliveryAt = new Date("2026-10-11T08:15:00.000Z");

  it("uses delivery complete when invoice complete was earlier", () => {
    expect(
      resolveDumpCompletedAt({
        deliveryCompleteAt: deliveryAt,
        invoiceCompleteAt: invoiceAt,
      }),
    ).toBe(deliveryAt);
  });

  it("keeps invoice complete when it is after delivery", () => {
    expect(
      resolveDumpCompletedAt({
        deliveryCompleteAt: invoiceAt,
        invoiceCompleteAt: deliveryAt,
      }),
    ).toBe(deliveryAt);
  });

  it("keeps the early invoice stamp until delivery exists", () => {
    expect(
      resolveDumpCompletedAt({
        deliveryCompleteAt: null,
        invoiceCompleteAt: invoiceAt,
      }),
    ).toBe(invoiceAt);
  });
});

describe("createOrderInvoiceRow completed columns", () => {
  it("writes delivery date and time into completed columns when invoice was early", () => {
    const row = createOrderInvoiceRow({
      invoiceNo: "6001",
      erpInvoiceId: null,
      sourceName: "web",
      merchantCouponCode: null,
      merchantName: "",
      fulfillmentStage: "invoice_complete",
      financialStatus: "paid",
      shippingService: "",
      createdAt: new Date("2026-10-01T04:00:00.000Z"),
      companyName: "Cosmo",
      posProfile: null,
      posWarehouse: null,
      customerName: "Ada",
      customerEmail: null,
      customerPhone: null,
      shippingPhone: null,
      billingAddress: "",
      shippingAddress: "",
      fulfillmentStatus: "fulfilled",
      paymentGateway: "koko",
      subtotalPrice: "100",
      discounts: "0",
      shippingTotal: "0",
      grandTotal: "100",
      itemCount: 1,
      printCount: 1,
      packageReadyAt: null,
      dispatchedAt: null,
      dispatchedBy: "",
      lastPrintedAt: null,
      lastPrintedBy: "",
      revertedFromInvoiceCompleteAt: null,
      deliveryCompleteAt: new Date("2026-10-11T08:15:00.000Z"),
      deliveryCompleteBy: "Rider",
      invoiceCompleteAt: new Date("2026-10-04T06:46:44.000Z"),
      invoiceCompleteBy: "Finance",
      shippingRule: null,
      createdBy: "",
    });

    expect(row.status).toBe("Completed");
    expect(row.completed_date).toBe("2026-10-11");
    expect(row.completed_time).toBe("13:45:00");
    expect(row.delivery_completed_date).toBe("2026-10-11");
    expect(row.completed_by).toBe("Finance");
    expect(row.cancel_reason).toBe("");
  });

  it("writes cancel_reason for voided orders", () => {
    const row = createOrderInvoiceRow({
      invoiceNo: "6001",
      erpInvoiceId: null,
      sourceName: "web",
      merchantCouponCode: null,
      merchantName: "",
      fulfillmentStage: "order_received",
      financialStatus: "voided",
      shippingService: "",
      createdAt: new Date("2026-10-01T04:00:00.000Z"),
      companyName: "Cosmo",
      posProfile: null,
      posWarehouse: null,
      customerName: "Ada",
      customerEmail: null,
      customerPhone: null,
      shippingPhone: null,
      billingAddress: "",
      shippingAddress: "",
      fulfillmentStatus: "fulfilled",
      paymentGateway: "koko",
      subtotalPrice: "100",
      discounts: "0",
      shippingTotal: "0",
      grandTotal: "100",
      itemCount: 1,
      printCount: 1,
      packageReadyAt: null,
      dispatchedAt: null,
      dispatchedBy: "",
      lastPrintedAt: null,
      lastPrintedBy: "",
      revertedFromInvoiceCompleteAt: null,
      deliveryCompleteAt: null,
      deliveryCompleteBy: "",
      invoiceCompleteAt: null,
      invoiceCompleteBy: "",
      shippingRule: null,
      createdBy: "",
      cancelReason: "  customer requested  ",
    });

    expect(row.status).toBe("voided");
    expect(row.payment_status).toBe("voided");
    expect(row.cancel_reason).toBe("customer requested");
  });

  it("uses return cancel remark when order cancelReason is empty", () => {
    const row = createOrderInvoiceRow({
      invoiceNo: "6001",
      erpInvoiceId: null,
      sourceName: "web",
      merchantCouponCode: null,
      merchantName: "",
      fulfillmentStage: "returned",
      financialStatus: "voided",
      shippingService: "",
      createdAt: new Date("2026-10-01T04:00:00.000Z"),
      companyName: "Cosmo",
      posProfile: null,
      posWarehouse: null,
      customerName: "Ada",
      customerEmail: null,
      customerPhone: null,
      shippingPhone: null,
      billingAddress: "",
      shippingAddress: "",
      fulfillmentStatus: null,
      paymentGateway: "cod",
      subtotalPrice: "100",
      discounts: "0",
      shippingTotal: "0",
      grandTotal: "100",
      itemCount: 1,
      printCount: 1,
      packageReadyAt: null,
      dispatchedAt: null,
      dispatchedBy: "",
      lastPrintedAt: null,
      lastPrintedBy: "",
      revertedFromInvoiceCompleteAt: null,
      deliveryCompleteAt: null,
      deliveryCompleteBy: "",
      invoiceCompleteAt: null,
      invoiceCompleteBy: "",
      shippingRule: null,
      createdBy: "",
      cancelReason: null,
      returnCancelRemark: "out of stock",
      returnRemark: "Unable to Contact (UTC)",
    });

    expect(row.cancel_reason).toBe("out of stock");
  });
});

describe("dump cancel_reason column", () => {
  it("sits last on invoice and item dumps", () => {
    const invoice = getOrderInvoiceCsvHeaders();
    const item = getOrderInvoiceItemCsvHeaders();
    expect(invoice.at(-1)).toBe("cancel_reason");
    expect(item.at(-1)).toBe("cancel_reason");
    expect(invoice).toContain("last_purchase_date");
    expect(invoice).toContain("allocated_merchant");
    expect(item).toContain("last_purchase_date");
    expect(item).toContain("allocated_merchant");
  });
});

describe("createOrderInvoiceItemRow completed_date", () => {
  it("uses delivery date when present (OSF month rule)", () => {
    const row = createOrderInvoiceItemRow({
      invoiceNo: "6001",
      erpInvoiceId: null,
      sourceName: "web",
      merchantCouponCode: null,
      couponCode: null,
      createdAt: new Date("2026-09-28T10:00:00+05:30"),
      locationName: "Online",
      customerName: "Ada",
      customerEmail: null,
      customerPhone: null,
      sku: "ALT02_1",
      barcode: null,
      brand: null,
      productTitle: "Item",
      quantity: 1,
      unitPrice: "100",
      discountedPrice: null,
      afterDiscountTotal: null,
      lineTotal: "100",
      fulfillmentStage: "invoice_complete",
      financialStatus: "paid",
      deliveryCompleteAt: new Date("2026-10-02T10:00:00+05:30"),
      deliveryCompleteBy: "Rider",
      invoiceCompleteAt: new Date("2026-10-15T10:00:00+05:30"),
      fulfillmentStatus: "fulfilled",
      paymentGateway: "cod",
      merchantName: "",
      createdBy: "",
    });

    expect(row.invoice_date).toBe("2026-09-28");
    expect(row.delivery_completed_date).toBe("2026-10-02");
    expect(row.invoice_complete_date).toBe("2026-10-15");
    expect(row.completed_date).toBe("2026-10-02");
    expect(row.status).toBe("Completed");
  });

  it("falls back to invoice complete when delivery is blank", () => {
    const row = createOrderInvoiceItemRow({
      invoiceNo: "100-000191",
      erpInvoiceId: null,
      sourceName: "erpnext-pos",
      merchantCouponCode: null,
      couponCode: null,
      createdAt: new Date("2026-07-14T10:00:00+05:30"),
      locationName: "POS",
      customerName: "Ada",
      customerEmail: null,
      customerPhone: null,
      sku: "ALT02_1",
      barcode: null,
      brand: null,
      productTitle: "Item",
      quantity: 1,
      unitPrice: "100",
      discountedPrice: null,
      afterDiscountTotal: null,
      lineTotal: "100",
      fulfillmentStage: "invoice_complete",
      financialStatus: "paid",
      deliveryCompleteAt: null,
      deliveryCompleteBy: "",
      invoiceCompleteAt: new Date("2026-10-08T10:00:00+05:30"),
      fulfillmentStatus: "fulfilled",
      paymentGateway: "cash",
      merchantName: "",
      createdBy: "",
    });

    expect(row.delivery_completed_date).toBe("");
    expect(row.invoice_complete_date).toBe("2026-10-08");
    expect(row.completed_date).toBe("2026-10-08");
    expect(row.status).toBe("Completed");
  });

  it("exposes completed_date before pos_sale on item dump headers", () => {
    const item = getOrderInvoiceItemCsvHeaders();
    expect(item).toContain("invoice_complete_date");
    expect(item).toContain("completed_date");
    expect(item.indexOf("completed_date")).toBeLessThan(item.indexOf("pos_sale"));
  });
});

describe("dump download progress", () => {
  it("counts CSV data rows ignoring quoted newlines", () => {
    const counter = createCsvRowCounter();
    counter.consume("INVOICE_NO,ADDRESS\r\n");
    counter.consume('6001,"Line 1\r\nLine 2"\r\n6002,Colombo\r\n');
    expect(counter.dataRows()).toBe(2);
  });

  it("caps in-progress percent below 100", () => {
    expect(dumpProgressPercent(9, 10)).toBe(90);
    expect(dumpProgressPercent(10, 10)).toBe(99);
    expect(parseDumpTotalHeader("250")).toBe(250);
    expect(parseContentDispositionFilename('attachment; filename="utility-order-invoice-last-90.csv"')).toBe(
      "utility-order-invoice-last-90.csv",
    );
  });
});

describe("dump page headers", () => {
  it("reads has-more and page contact counts", () => {
    expect(parseDumpFlagHeader("1")).toBe(true);
    expect(parseDumpFlagHeader("0")).toBe(false);
    expect(parseDumpFlagHeader(null)).toBe(false);
    expect(parseDumpCountHeader("4000")).toBe(4000);
    expect(parseDumpCountHeader("-1")).toBe(0);
    expect(dumpExposeHeaders()).toContain("X-Dump-Has-More");
    expect(dumpExposeHeaders()).toContain("X-Dump-Page-Contacts");
  });

  it("counts continuation pages that have no header row", () => {
    expect(countCsvDataRows("6001,a\r\n6002,b\r\n", false)).toBe(2);
    expect(countCsvDataRows("INVOICE_NO,ADDRESS\r\n6001,a\r\n", true)).toBe(1);
  });

  it("builds the next dump page without dropping report filters", () => {
    const href = "/api/admin/reports/orders?report=invoice&range=last-90&omit_customer_phone=1";
    expect(dumpPageIncludesHeader(href)).toBe(true);
    const next = nextDumpPageHref(href, "ord_123");
    expect(next).toContain("report=invoice");
    expect(next).toContain("range=last-90");
    expect(next).toContain("omit_customer_phone=1");
    expect(next).toContain("after=ord_123");
    expect(next).toContain("header=0");
    expect(dumpPageIncludesHeader(next)).toBe(false);
  });

  it("plans live invoice and item dumps and leaves year dumps sequential", () => {
    const invoice = "/api/admin/reports/orders?report=invoice&range=last-90&omit_customer_phone=1";
    const plan = dumpInvoicePlanHref(invoice);
    expect(plan).toContain("plan=cursors");
    expect(plan).toContain("omit_customer_phone=1");
    expect(plan).not.toContain("header=");
    expect(dumpInvoicePlanHref("/api/admin/reports/orders?report=invoice-item&range=last-90")).toContain("plan=cursors");
    expect(dumpInvoicePlanHref("/api/admin/reports/orders?report=invoice&range=historical-year&year=2024")).toBeNull();
  });

  it("splits invoice keys into windows that cover every row once", () => {
    const rows = [
      { id: "c", createdAt: "2026-12-03T00:00:00.000Z" },
      { id: "b", createdAt: "2026-12-02T00:00:00.000Z" },
      { id: "a", createdAt: "2026-12-02T00:00:00.000Z" },
      { id: "d", createdAt: "2026-12-01T00:00:00.000Z" },
    ];
    expect(compareDumpKeys(rows[1]!, rows[2]!)).toBeLessThan(0);
    const pages = dumpInvoiceKeyPages(rows, 2);
    expect(pages).toHaveLength(2);
    const hits = rows.map((row) => pages.filter((page) => isInDumpKeyWindow(row, page)).length);
    expect(hits).toEqual([1, 1, 1, 1]);
    const href = "/api/admin/reports/orders?report=invoice&range=last-90&omit_customer_phone=1";
    const first = dumpWindowPageHref(href, pages[0]!, true);
    const last = dumpFinalizeHref(dumpWindowPageHref(href, pages[1]!, false));
    expect(first).toContain("header=1");
    expect(first).toContain("omit_customer_phone=1");
    expect(first).not.toContain("plan=");
    expect(dumpPageIncludesHeader(last)).toBe(false);
    expect(last).toContain("finalize=1");
    const parsed = readDumpKeyWindow(new URL(last, "https://dump.local").searchParams);
    expect("window" in parsed ? parsed.window : null).toEqual(pages[1]);
    expect(readDumpKeyWindow(new URLSearchParams("newestId=only"))).toEqual({
      error: "Dump page window is incomplete.",
    });
  });
});

describe("dumpYearRange", () => {
  it("splits a date range into one request per year with a single header", () => {
    const range = dumpYearRange("/api/admin/reports/orders?report=invoice&range=custom&from=2024-01-01&to=2026-12-31");
    expect(range?.fileName).toBe("order-invoice-2024-01-01-to-2026-12-31.csv");
    const live = dumpYearRange("/api/admin/reports/orders?report=invoice&range=custom&from=2025-01-01&to=2026-12-31", "2026-03-10");
    expect(live?.hrefs.map((href) => href.match(/from=([\d-]+)&to=([\d-]+)/)?.slice(1).join("..")))
      .toEqual(["2025-01-01..2025-12-31", "2026-01-01..2026-01-31", "2026-02-01..2026-02-28", "2026-03-01..2026-03-31"]);
    expect(range?.hrefs.map(dumpPageIncludesHeader).filter(Boolean)).toHaveLength(1);
    expect(dumpPageIncludesHeader(range!.hrefs[0]!)).toBe(true);
    expect(range?.hrefs[1]).toContain("from=2025-01-01&to=2025-12-31");
    expect(dumpYearRange("/api/admin/reports/orders?report=invoice&range=custom&from=2025-01-01&to=2025-12-31")).toBeNull();
    expect(dumpYearRange("/api/admin/reports/orders?report=invoice&range=last-90")).toBeNull();
  });
});

