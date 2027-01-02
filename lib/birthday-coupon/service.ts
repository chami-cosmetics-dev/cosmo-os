import "server-only";

import { randomInt } from "node:crypto";

import { Prisma, type BirthdayCoupon } from "@prisma/client";

import {
  BIRTHDAY_COUPON_PERCENT,
  BIRTHDAY_COUPON_VALID_DAYS,
} from "@/lib/birthday-coupon/shared";
import { formatAppIsoDate } from "@/lib/format-datetime";
import { pickShopifyStoreHandle } from "@/lib/osf/shopify-catalog-prices";
import { prisma } from "@/lib/prisma";
import { normalizeShopifyStoreHandle } from "@/lib/shopify-admin";

const DAY_MS = 86_400_000;
const CLAIM_MS = 2 * 60_000;
// ERP checks expiry against the invoice sync date, so give late syncs room.
const ERP_EXPIRY_GRACE_DAYS = 30;
const SHOPIFY_API_VERSION = "2026-10";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export class BirthdayCouponError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
  }
}

export function getBirthdayCouponConfig() {
  const discount = process.env.BIRTHDAY_COUPON_SHOPIFY_DISCOUNT_ID?.trim();
  const pricingRule = process.env.BIRTHDAY_COUPON_ERP_PRICING_RULE?.trim();
  const pricingRuleErp2 = process.env.BIRTHDAY_COUPON_ERP2_PRICING_RULE?.trim();
  if (
    !discount ||
    !pricingRule ||
    !pricingRuleErp2 ||
    !process.env.SHOPIFY_ADMIN_ACCESS_TOKEN?.trim()
  ) {
    return null;
  }
  const discountId = discount.startsWith("gid://")
    ? discount
    : `gid://shopify/DiscountCodeNode/${discount}`;
  return { discountId, pricingRule, pricingRuleErp2 };
}

function generateCode(): string {
  let suffix = "";
  for (let i = 0; i < 8; i++) suffix += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `BDAY${suffix}`;
}

async function shopifyGraphql<T>(
  storeHandle: string,
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(
    `https://${storeHandle}.myshopify.com/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
    {
      method: "POST",
      headers: {
        "X-Shopify-Access-Token": process.env.SHOPIFY_ADMIN_ACCESS_TOKEN?.trim() ?? "",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(15_000),
    },
  );
  const json = (await res.json().catch(() => null)) as {
    data?: T;
    errors?: Array<{ message: string }>;
  } | null;
  if (!res.ok || !json?.data || json.errors?.length) {
    const detail = json?.errors?.map((e) => e.message).join("; ") || `HTTP ${res.status}`;
    throw new BirthdayCouponError(`Shopify discount request failed: ${detail}`);
  }
  return json.data;
}

type ShopifyDiscount = {
  status: string;
  usageLimit: number | null;
  endsAt: string | null;
  codes: { nodes: Array<{ id: string; code: string }> };
};

const DISCOUNT_FIELDS = `status usageLimit endsAt codes(first: 5, query: $code) { nodes { id code } }`;

async function readShopifyDiscount(storeHandle: string, discountId: string, code: string) {
  const data = await shopifyGraphql<{ codeDiscountNode: { codeDiscount: Partial<ShopifyDiscount> } | null }>(
    storeHandle,
    `query($id: ID!, $code: String) {
      codeDiscountNode(id: $id) {
        codeDiscount {
          ... on DiscountCodeApp { ${DISCOUNT_FIELDS} }
          ... on DiscountCodeBasic { ${DISCOUNT_FIELDS} }
        }
      }
    }`,
    { id: discountId, code },
  );
  const discount = data.codeDiscountNode?.codeDiscount;
  if (!discount?.codes) return null;
  const redeemCodeId =
    discount.codes.nodes.find((row) => row.code.toUpperCase() === code)?.id ?? null;
  return { ...(discount as ShopifyDiscount), redeemCodeId };
}

async function ensureShopifyCode(coupon: BirthdayCoupon) {
  const { shopifyStoreHandle: store, shopifyDiscountId: discountId, code } = coupon;
  const discount = await readShopifyDiscount(store, discountId, code);
  if (!discount || discount.status !== "ACTIVE") {
    throw new BirthdayCouponError("Birthday discount campaign is missing or inactive in Shopify", 503);
  }
  if (discount.usageLimit !== 1) {
    throw new BirthdayCouponError("Birthday discount campaign must limit each code to 1 use", 503);
  }
  if (discount.endsAt && new Date(discount.endsAt) < coupon.expiresAt) {
    throw new BirthdayCouponError("Birthday discount campaign ends before this coupon would expire", 503);
  }
  if (discount.redeemCodeId) return;

  type Bulk = { id: string; done: boolean; failedCount: number };
  const added = await shopifyGraphql<{
    discountRedeemCodeBulkAdd: { bulkCreation: Bulk | null; userErrors: Array<{ message: string }> };
  }>(
    store,
    `mutation($id: ID!, $codes: [DiscountRedeemCodeInput!]!) {
      discountRedeemCodeBulkAdd(discountId: $id, codes: $codes) {
        bulkCreation { id done failedCount }
        userErrors { message }
      }
    }`,
    { id: discountId, codes: [{ code }] },
  );
  const started = added.discountRedeemCodeBulkAdd.bulkCreation;
  if (!started) {
    const detail = added.discountRedeemCodeBulkAdd.userErrors.map((e) => e.message).join("; ");
    throw new BirthdayCouponError(`Shopify could not add the coupon: ${detail}`);
  }
  let bulk: Bulk = started;

  for (let attempt = 0; !bulk.done && attempt < 20; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const polled = await shopifyGraphql<{ discountRedeemCodeBulkCreation: Bulk | null }>(
      store,
      `query($id: ID!) { discountRedeemCodeBulkCreation(id: $id) { id done failedCount } }`,
      { id: bulk.id },
    );
    if (polled.discountRedeemCodeBulkCreation) bulk = polled.discountRedeemCodeBulkCreation;
  }
  if (!bulk.done || bulk.failedCount > 0) {
    throw new BirthdayCouponError("Shopify did not finish creating the coupon. Please try again.");
  }

  const created = await readShopifyDiscount(store, discountId, code);
  if (!created?.redeemCodeId) {
    throw new BirthdayCouponError("Shopify coupon was not found after creation. Please try again.");
  }
}

async function removeShopifyCode(coupon: BirthdayCoupon) {
  const { shopifyStoreHandle: store, shopifyDiscountId: discountId, code } = coupon;
  const discount = await readShopifyDiscount(store, discountId, code);
  if (discount?.redeemCodeId) {
    const removed = await shopifyGraphql<{
      discountCodeRedeemCodeBulkDelete: { userErrors: Array<{ message: string }> };
    }>(
      store,
      `mutation($id: ID!, $ids: [ID!]) {
        discountCodeRedeemCodeBulkDelete(discountId: $id, ids: $ids) { userErrors { message } }
      }`,
      { id: discountId, ids: [discount.redeemCodeId] },
    );
    const errors = removed.discountCodeRedeemCodeBulkDelete.userErrors;
    if (errors.length) {
      throw new BirthdayCouponError(`Shopify could not remove ${code}: ${errors[0].message}`);
    }
  }
  await prisma.birthdayCoupon.update({
    where: { id: coupon.id },
    data: { shopifyRemovedAt: new Date() },
  });
}

type ErpTarget = { baseUrl: string; apiKey: string; apiSecret: string };

async function erpRequest(erp: ErpTarget, path: string, body?: unknown) {
  return fetch(`${erp.baseUrl.replace(/\/$/, "")}/api/resource/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `token ${erp.apiKey}:${erp.apiSecret}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
}

async function ensureErpCoupon(erp: ErpTarget, coupon: BirthdayCoupon, pricingRule: string) {
  const existing = await erpRequest(erp, `Coupon%20Code/${encodeURIComponent(coupon.code)}`);
  if (existing.ok) return;
  if (existing.status !== 404) {
    throw new BirthdayCouponError(`ERP coupon lookup failed (${existing.status})`);
  }

  const ruleRes = await erpRequest(erp, `Pricing%20Rule/${encodeURIComponent(pricingRule)}`);
  const rule = ruleRes.ok
    ? ((await ruleRes.json()) as {
        data: { disable?: number; coupon_code_based?: number; discount_percentage?: number; valid_upto?: string | null };
      }).data
    : null;
  const erpExpiry = formatAppIsoDate(new Date(coupon.expiresAt.getTime() + ERP_EXPIRY_GRACE_DAYS * DAY_MS));
  if (
    !rule ||
    rule.disable ||
    !rule.coupon_code_based ||
    Number(rule.discount_percentage) !== BIRTHDAY_COUPON_PERCENT ||
    (rule.valid_upto && rule.valid_upto < erpExpiry)
  ) {
    throw new BirthdayCouponError(
      `ERP Pricing Rule ${pricingRule} must be an active ${BIRTHDAY_COUPON_PERCENT}% coupon rule without an early end date`,
      503,
    );
  }

  const created = await erpRequest(erp, "Coupon%20Code", {
    coupon_name: coupon.code,
    coupon_code: coupon.code,
    coupon_type: "Promotional",
    pricing_rule: pricingRule,
    valid_from: formatAppIsoDate(coupon.createdAt),
    valid_upto: erpExpiry,
    maximum_use: 0,
    description: `Birthday coupon issued by ${coupon.merchantCode}`,
  });
  if (!created.ok) {
    const text = await created.text().catch(() => "");
    console.error("[Birthday coupon] ERP create failed", created.status, text.slice(0, 500));
    throw new BirthdayCouponError(`ERP could not create the coupon (${created.status})`);
  }
}

function pickErpTarget(
  instances: Array<{ baseUrl: string; apiKey: string; apiSecret: string }>,
  host: RegExp,
): ErpTarget | null {
  const match = instances.find((row) => host.test(row.baseUrl) && row.apiKey && row.apiSecret);
  return match ? { baseUrl: match.baseUrl, apiKey: match.apiKey, apiSecret: match.apiSecret } : null;
}

async function resolveTargets(companyId: string) {
  const [locations, instances] = await Promise.all([
    prisma.companyLocation.findMany({
      where: { companyId },
      select: {
        name: true,
        isMainCompany: true,
        locationReference: true,
        shopifyAdminStoreHandle: true,
      },
    }),
    prisma.erpnextInstance.findMany({
      where: { companyId },
      select: { baseUrl: true, apiKey: true, apiSecret: true },
    }),
  ]);
  // Same location the Shopify webhook routes 600-series web orders to.
  const web = locations.find((loc) => {
    const name = loc.name.toLowerCase();
    return name.includes("cosmetics.lk") && name.includes("new web");
  });
  const storeHandle =
    normalizeShopifyStoreHandle(web?.shopifyAdminStoreHandle ?? "") || pickShopifyStoreHandle(locations);
  const erp1 = pickErpTarget(instances, /cosmetics-lk-01/i);
  const erp2 = pickErpTarget(instances, /cosmetics-lk-02/i);
  if (!storeHandle) {
    throw new BirthdayCouponError("Cosmetics.lk web location has no Shopify store configured", 503);
  }
  if (!erp1 || !erp2) {
    throw new BirthdayCouponError("Cosmetics.lk ERP01 and ERP02 must both be configured", 503);
  }
  return { erp1, erp2, storeHandle };
}

/**
 * Reserve (or reuse) this customer's coupon for the year and make sure it exists
 * in ERP and Shopify. Caller must finish with releaseBirthdayCoupon.
 */
export async function claimBirthdayCoupon(input: {
  companyId: string;
  merchantId: string;
  merchantCode: string;
  contactId: string;
  phoneTail: string;
}): Promise<BirthdayCoupon> {
  const config = getBirthdayCouponConfig();
  if (!config) throw new BirthdayCouponError("Birthday coupons are not configured", 503);
  const { erp1, erp2, storeHandle } = await resolveTargets(input.companyId);

  const now = new Date();
  const year = now.getUTCFullYear();
  const key = { companyId: input.companyId, phoneTail: input.phoneTail, year };

  let coupon = await prisma.birthdayCoupon.findUnique({ where: { companyId_phoneTail_year: key } });
  if (coupon?.sentAt) {
    throw new BirthdayCouponError("A birthday coupon was already sent to this number this year", 409);
  }
  if (coupon && (coupon.expiresAt <= now || coupon.shopifyRemovedAt)) {
    await removeShopifyCode(coupon);
    await prisma.birthdayCoupon.deleteMany({ where: { id: coupon.id, sentAt: null } });
    coupon = null;
  }

  if (!coupon) {
    try {
      coupon = await prisma.birthdayCoupon.create({
        data: {
          ...key,
          code: generateCode(),
          merchantId: input.merchantId,
          merchantCode: input.merchantCode,
          contactId: input.contactId,
          expiresAt: new Date(now.getTime() + BIRTHDAY_COUPON_VALID_DAYS * DAY_MS),
          shopifyStoreHandle: storeHandle,
          shopifyDiscountId: config.discountId,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new BirthdayCouponError("A birthday coupon is already being sent to this number", 409);
      }
      throw err;
    }
  }

  const claimed = await prisma.birthdayCoupon.updateMany({
    where: {
      id: coupon.id,
      sentAt: null,
      OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(now.getTime() - CLAIM_MS) } }],
    },
    // An unsent coupon belongs to whoever successfully sends it.
    data: { claimedAt: now, merchantId: input.merchantId, merchantCode: input.merchantCode },
  });
  if (claimed.count === 0) {
    throw new BirthdayCouponError("A birthday coupon is already being sent to this number", 409);
  }
  coupon = { ...coupon, merchantId: input.merchantId, merchantCode: input.merchantCode };

  try {
    await ensureErpCoupon(erp1, coupon, config.pricingRule);
    await ensureErpCoupon(erp2, coupon, config.pricingRuleErp2);
    await ensureShopifyCode(coupon);
    return coupon;
  } catch (err) {
    await releaseBirthdayCoupon(coupon.id, false);
    throw err;
  }
}

export async function releaseBirthdayCoupon(id: string, sent: boolean) {
  await prisma.birthdayCoupon.update({
    where: { id },
    data: { claimedAt: null, ...(sent ? { sentAt: new Date() } : {}) },
  });
}

/** Remove expired codes from the shared Shopify campaign. */
export async function expireBirthdayCoupons(limit = 100) {
  const due = await prisma.birthdayCoupon.findMany({
    where: { shopifyRemovedAt: null, expiresAt: { lte: new Date() } },
    orderBy: { expiresAt: "asc" },
    take: limit,
  });
  let removed = 0;
  let failed = 0;
  for (const coupon of due) {
    try {
      await removeShopifyCode(coupon);
      removed++;
    } catch (err) {
      failed++;
      console.error("[Birthday coupon] expiry failed", coupon.code, err);
    }
  }
  return { removed, failed };
}
