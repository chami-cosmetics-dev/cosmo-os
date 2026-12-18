import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PriceUpdateAccess } from "./access";
import type { PriceUpdateMailData } from "./mail";

const mocks = vi.hoisted(() => ({
  vault: vi.fn(),
  send: vi.fn(),
  request: { findFirst: vi.fn(), update: vi.fn() },
  template: vi.fn(),
  company: vi.fn(),
}));
vi.mock("@/lib/falcon-waybill-brand", () => ({ isVaultOsDeployment: mocks.vault }));
vi.mock("@/lib/maileroo", () => ({ sendErpSyncFailureAlertEmail: mocks.send }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    priceUpdateRequest: mocks.request,
    emailTemplate: { findUnique: mocks.template },
    company: { findUnique: mocks.company },
  },
}));

const access = {
  companyId: "company-1", userId: "user-1", actorName: "Purchasing User",
  permissions: { manage: true, purchasing: true, stores: false, complete: false },
  fullAccess: true, outlets: [],
} as unknown as PriceUpdateAccess;

function makeRequest(): PriceUpdateMailData & { status: string; emailStatus: string; emailError: string | null } {
  return {
    id: "request-1", requestNumber: 1, companyName: "Cosmo Company", title: "December prices",
    reason: "Supplier revision", createdByName: "Purchasing User",
    submittedAt: new Date("2026-12-15T04:30:00Z"),
    status: "ACTIVE", emailStatus: "PENDING", emailError: null,
    items: [{
      sku: "SKU-1", itemName: "Product One",
      prices: [{ slot: "erp1", priceList: "Standard Selling", oldRate: "1500.00", rate: "1650.00" }],
      tasks: [{ outletId: "outlet-1", outletName: "Colombo", priceList: "Standard Selling", stockAtSubmission: 8, requiredQuantity: 8 }],
    }],
  };
}

let request: ReturnType<typeof makeRequest>;
let mail: typeof import("./mail");
let catalog: typeof import("@/lib/email-templates/catalog");

beforeEach(async () => {
  vi.resetAllMocks();
  vi.resetModules();
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network is forbidden in mail tests"); }));
  mocks.vault.mockReturnValue(false);
  request = makeRequest();
  mocks.request.findFirst.mockImplementation(async () => request);
  mocks.request.update.mockImplementation(async ({ data }) => {
    request.emailStatus = data.emailStatus;
    request.emailError = data.emailError;
    return request;
  });
  mocks.company.mockResolvedValue({ name: "Cosmo Company" });
  mocks.send.mockResolvedValue({ success: true });
  catalog = await import("@/lib/email-templates/catalog");
  mail = await import("./mail");
  mocks.template.mockResolvedValue({
    ...catalog.PRICE_UPDATE_ANNOUNCEMENT_TEMPLATE,
    subject: "Configured: {{requestTitle}}",
    recipients: "BUYER@example.com; buyer@example.com",
    ccRecipients: "buyer@example.com, STORES@example.com; stores@example.com",
  });
});

afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Price Update announcement", () => {
  it("loads the tenant request/template, uses configured To/CC, and audits SENT atomically", async () => {
    await mail.sendPriceUpdateEmail(access, request.id);

    expect(mocks.request.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "request-1", companyId: "company-1" } }));
    expect(mocks.template).toHaveBeenCalledWith({ where: { companyId_key: { companyId: "company-1", key: catalog.PRICE_UPDATE_ANNOUNCEMENT_KEY } } });
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      toEmails: ["buyer@example.com"], ccEmails: ["stores@example.com"],
      subject: "Configured: December prices",
      html: expect.stringContaining("1650.00"), plain: expect.stringContaining("1500.00"),
    }));
    expect(mocks.request.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: "request-1", companyId: "company-1" },
      data: {
        emailStatus: "SENT", emailError: null,
        activities: { create: {
          actorId: "user-1", actorName: "Purchasing User", action: "EMAIL_SENT",
          detail: "To: buyer@example.com | CC: stores@example.com",
        } },
      },
    });
  });

  it("escapes request, old/new price and outlet summaries without escaping generated tables", () => {
    request.companyName = "Company <script>";
    request.title = '<img src=x onerror="alert(1)">\r\nInjected';
    request.reason = "<script>bad</script> & reason";
    request.createdByName = "O'Reilly";
    request.items[0].sku = "<sku>";
    request.items[0].itemName = "<b>Product</b>";
    request.items[0].prices[0].oldRate = "<old>";
    request.items[0].prices[0].rate = "<new>";
    request.items[0].tasks[0].outletName = "<outlet>";
    const rendered = mail.renderPriceUpdateEmail(catalog.PRICE_UPDATE_ANNOUNCEMENT_TEMPLATE, request);

    for (const value of ["Company &lt;script&gt;", "&lt;img", "&quot;alert(1)&quot;", "&lt;script&gt;bad&lt;/script&gt; &amp; reason", "O&#39;Reilly", "&lt;sku&gt;", "&lt;b&gt;Product&lt;/b&gt;", "&lt;old&gt;", "&lt;new&gt;", "&lt;outlet&gt;"]) {
      expect(rendered.html).toContain(value);
    }
    expect(rendered.html).not.toMatch(/<script>|<img|<outlet>|\{\{/);
    expect(rendered.html).toContain("<table");
    expect(rendered.subject).not.toMatch(/[\r\n]/);
    expect(rendered.plain).toContain("Old price | New price");
  });

  it("distinguishes zero from a missing old price and supports Decimal values", () => {
    request.items[0].prices[0].oldRate = 0;
    request.items[0].prices[0].rate = { toString: () => "1650.25" };
    let rendered = mail.renderPriceUpdateEmail(catalog.PRICE_UPDATE_ANNOUNCEMENT_TEMPLATE, request);
    expect(rendered.html).toContain("<td>0</td><td>1650.25</td>");
    request.items[0].prices[0].oldRate = null;
    rendered = mail.renderPriceUpdateEmail(catalog.PRICE_UPDATE_ANNOUNCEMENT_TEMPLATE, request);
    expect(rendered.html).toContain("<td>Not set</td>");
  });

  it("records FAILED without throwing, retries successfully, and prevents another send", async () => {
    mocks.send.mockResolvedValueOnce({ success: false, message: "Provider unavailable" });
    await expect(mail.sendPriceUpdateEmail(access, request.id)).resolves.toBeUndefined();
    expect(request).toMatchObject({ status: "ACTIVE", emailStatus: "FAILED", emailError: "Provider unavailable" });
    expect(mocks.request.update.mock.calls[0][0].data.activities.create).toMatchObject({ action: "EMAIL_FAILED", detail: expect.stringContaining("Provider unavailable") });

    await expect(mail.sendPriceUpdateEmail(access, request.id)).resolves.toBeUndefined();
    expect(request).toMatchObject({ emailStatus: "SENT", emailError: null });
    expect(mocks.request.update.mock.calls[1][0].data.activities.create.action).toBe("EMAIL_SENT");
    await mail.sendPriceUpdateEmail(access, request.id);
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.request.update).toHaveBeenCalledTimes(2);
  });

  it("contains transport exceptions and keeps the request retryable", async () => {
    mocks.send.mockRejectedValueOnce(new Error("Transport failed"));
    await expect(mail.sendPriceUpdateEmail(access, request.id)).resolves.toBeUndefined();
    expect(request).toMatchObject({ status: "ACTIVE", emailStatus: "FAILED", emailError: "Transport failed" });
  });

  it("records missing recipients as FAILED without invoking the mail provider", async () => {
    mocks.template.mockResolvedValue(null);
    await mail.sendPriceUpdateEmail(access, request.id);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(request).toMatchObject({ emailStatus: "FAILED", emailError: expect.stringContaining("No recipients") });
  });

  it("rejects invalid configured CC instead of silently omitting it", async () => {
    mocks.template.mockResolvedValue({ ...catalog.PRICE_UPDATE_ANNOUNCEMENT_TEMPLATE, recipients: "buyer@example.com", ccRecipients: "invalid" });
    await mail.sendPriceUpdateEmail(access, request.id);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(request).toMatchObject({ emailStatus: "FAILED", emailError: expect.stringContaining("Invalid email") });
  });

  it("does not send or audit a request outside the tenant lookup", async () => {
    mocks.request.findFirst.mockResolvedValue(null);
    await mail.sendPriceUpdateEmail(access, "other-company-request");
    expect(mocks.request.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "other-company-request", companyId: "company-1" } }));
    expect(mocks.template).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.request.update).not.toHaveBeenCalled();
  });

  it.each(["DRAFT", "CANCELLED", "COMPLETED"])("does not announce a %s request", async (status) => {
    request.status = status;
    await mail.sendPriceUpdateEmail(access, request.id);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.request.update).not.toHaveBeenCalled();
  });

  it("does not query or send on Vault, even for a manager", async () => {
    mocks.vault.mockReturnValue(true);
    await mail.sendPriceUpdateEmail(access, request.id);
    expect(mocks.request.findFirst).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.request.update).not.toHaveBeenCalled();
  });

  it("registers the built-in template only on Cosmo", async () => {
    expect(catalog.BUILTIN_EMAIL_TEMPLATES).toContainEqual(catalog.PRICE_UPDATE_ANNOUNCEMENT_TEMPLATE);
    expect(catalog.builtinTemplateByKey(catalog.PRICE_UPDATE_ANNOUNCEMENT_KEY)).toBeDefined();
    mocks.vault.mockReturnValue(true);
    vi.resetModules();
    const vaultCatalog = await import("@/lib/email-templates/catalog");
    expect(vaultCatalog.BUILTIN_EMAIL_TEMPLATES.some((template) => template.key === catalog.PRICE_UPDATE_ANNOUNCEMENT_KEY)).toBe(false);
    expect(vaultCatalog.builtinTemplateByKey(catalog.PRICE_UPDATE_ANNOUNCEMENT_KEY)).toBeUndefined();
  });

  it("does not send without manage permission", async () => {
    await mail.sendPriceUpdateEmail({ ...access, permissions: { ...access.permissions, manage: false } }, request.id);
    expect(mocks.request.findFirst).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("does not fail submission or mark accepted delivery FAILED when audit persistence fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.request.update.mockRejectedValueOnce(new Error("Database unavailable"));
    await expect(mail.sendPriceUpdateEmail(access, request.id)).resolves.toBeUndefined();
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.request.update).toHaveBeenCalledTimes(1);
    expect(mocks.request.update.mock.calls[0][0].data.emailStatus).toBe("SENT");
    expect(log).toHaveBeenCalledWith("[price-updates] Could not persist announcement delivery state");
  });
});
