import { Prisma, type PrismaClient } from "@prisma/client";

import { formatAbandonedCheckoutAddress } from "@/lib/abandoned-checkout-address";
import {
  hasAbandonedCheckoutContacts,
  purgeAbandonedCheckoutsMissingContact,
} from "@/lib/abandoned-checkout-contact";
import { dedupeAbandonedCheckoutsForCompany } from "@/lib/abandoned-checkout-dedupe";
import {
  isBlockedAbandonedCheckoutEmail,
  loadCompanyStaffEmails,
  purgeStaffAbandonedCheckouts,
} from "@/lib/abandoned-checkout-staff-block";
import {
  resetStaleAbandonedCheckoutFollowUps,
  staleFollowUpReset,
} from "@/lib/abandoned-checkout-stale-follow-up";
import { prisma as prismaClient } from "@/lib/prisma";
import { formatAppIsoDate } from "@/lib/format-datetime";
import { LIMITS } from "@/lib/validation";

const prisma: PrismaClient = prismaClient;

const ABANDONED_CHECKOUT_SYNC_WINDOW_DAYS = 7;

const SHOPIFY_API_VERSION = "2024-10";

type ShopifyMoney = { amount: string; currencyCode: string };

type ShopifyLineItem = {
  title: string | null;
  quantity: number | null;
  variant: { id: string | null; product: { id: string | null } | null } | null;
  discountedTotalPriceSet: { shopMoney: ShopifyMoney } | null;
};

type ShopifyMailingAddress = {
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  province: string | null;
  provinceCode: string | null;
  zip: string | null;
  country: string | null;
  countryCodeV2: string | null;
  phone: string | null;
};

type ShopifyAbandonedCheckoutNode = {
  id: string;
  abandonedCheckoutUrl: string | null;
  createdAt: string;
  updatedAt: string | null;
  completedAt: string | null;
  customer: { firstName: string | null; lastName: string | null; email: string | null } | null;
  billingAddress: ShopifyMailingAddress | null;
  shippingAddress: ShopifyMailingAddress | null;
  totalPriceSet: { shopMoney: ShopifyMoney } | null;
  lineItems: { nodes: ShopifyLineItem[] } | null;
};

function joinName(parts: Array<string | null | undefined>) {
  const joined = parts.filter(Boolean).join(" ").trim();
  return joined || null;
}

function resolveCustomerName(node: ShopifyAbandonedCheckoutNode) {
  return (
    joinName([node.customer?.firstName, node.customer?.lastName]) ||
    node.billingAddress?.name?.trim() ||
    joinName([node.billingAddress?.firstName, node.billingAddress?.lastName]) ||
    node.shippingAddress?.name?.trim() ||
    joinName([node.shippingAddress?.firstName, node.shippingAddress?.lastName]) ||
    null
  );
}

type ShopifyAbandonedCheckoutsPage = {
  nodes: ShopifyAbandonedCheckoutNode[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
};

function getAdminToken() {
  const token = process.env.SHOPIFY_ADMIN_ACCESS_TOKEN;
  if (!token) return null;
  return token;
}

function extractNumericId(shopifyGid: string) {
  const parts = shopifyGid.split("/");
  return parts[parts.length - 1] ?? shopifyGid;
}

function buildLineItemsSummary(lineItems: ShopifyLineItem[]) {
  const parts = lineItems
    .filter((li) => li.title?.trim() && typeof li.quantity === "number")
    .slice(0, 10)
    .map((li) => `${li.title!.trim()} x${li.quantity}`);

  const joined = parts.join(", ");
  if (!joined) return "";
  return joined.length > LIMITS.description.max ? joined.slice(0, LIMITS.description.max) : joined;
}

function normalizeStoreHandle(raw: string) {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\.myshopify\.com.*$/, "")
    .replace(/\/$/, "");
}

function preferText(next: string | null | undefined, prev: string | null | undefined) {
  const n = next?.trim();
  if (n) return n;
  const p = prev?.trim();
  return p || null;
}

function phoneFromRestValue(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (value && typeof value === "object" && "phone" in value) {
    const nested = (value as { phone?: unknown }).phone;
    if (typeof nested === "string" && nested.trim()) return nested.trim();
  }
  return null;
}

type RestCheckoutContact = {
  email: string | null;
  phone: string | null;
  name: string | null;
};

/**
 * GraphQL AbandonedCheckout has no top-level email — only customer.email.
 * Guest checkouts often have email on the REST abandoned checkout resource instead.
 */
async function fetchRestAbandonedCheckoutContacts({
  storeHandle,
  token,
  createdAtMinIso,
}: {
  storeHandle: string;
  token: string;
  createdAtMinIso: string;
}): Promise<Map<string, RestCheckoutContact>> {
  const handle = normalizeStoreHandle(storeHandle);
  const contacts = new Map<string, RestCheckoutContact>();
  let sinceId: string | null = null;
  let pages = 0;

  while (pages < 40) {
    pages += 1;
    const params = new URLSearchParams({
      limit: "250",
      status: "any",
      created_at_min: createdAtMinIso,
    });
    if (sinceId) params.set("since_id", sinceId);

    const url = `https://${handle}.myshopify.com/admin/api/${SHOPIFY_API_VERSION}/checkouts.json?${params.toString()}`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": token,
      },
    });

    const json = (await res.json().catch(() => ({}))) as {
      checkouts?: Array<Record<string, unknown>>;
      errors?: string | Array<{ message?: string }>;
    };

    if (!res.ok) {
      if (res.status === 401) {
        throw new Error(
          `[Shopify abandonedCheckouts REST] 401 Unauthorized for store "${handle}".`
        );
      }
      const message =
        typeof json.errors === "string"
          ? json.errors
          : json.errors?.[0]?.message ?? `REST checkouts failed with status ${res.status}`;
      throw new Error(`[Shopify abandonedCheckouts REST] ${message}`);
    }

    const rows = json.checkouts ?? [];
    if (rows.length === 0) break;

    for (const row of rows) {
      const id = row.id != null ? String(row.id) : null;
      if (!id) continue;

      const customer =
        row.customer && typeof row.customer === "object"
          ? (row.customer as Record<string, unknown>)
          : null;
      const billing =
        row.billing_address && typeof row.billing_address === "object"
          ? (row.billing_address as Record<string, unknown>)
          : null;
      const shipping =
        row.shipping_address && typeof row.shipping_address === "object"
          ? (row.shipping_address as Record<string, unknown>)
          : null;

      const email =
        (typeof row.email === "string" && row.email.trim()) ||
        (typeof customer?.email === "string" && customer.email.trim()) ||
        null;

      const phone =
        phoneFromRestValue(row.phone) ||
        phoneFromRestValue(row.sms_marketing_phone) ||
        phoneFromRestValue(customer?.phone) ||
        phoneFromRestValue(billing?.phone) ||
        phoneFromRestValue(shipping?.phone);

      const name =
        joinName([
          typeof customer?.first_name === "string" ? customer.first_name : null,
          typeof customer?.last_name === "string" ? customer.last_name : null,
        ]) ||
        (typeof billing?.name === "string" ? billing.name.trim() : null) ||
        joinName([
          typeof billing?.first_name === "string" ? billing.first_name : null,
          typeof billing?.last_name === "string" ? billing.last_name : null,
        ]) ||
        (typeof shipping?.name === "string" ? shipping.name.trim() : null) ||
        joinName([
          typeof shipping?.first_name === "string" ? shipping.first_name : null,
          typeof shipping?.last_name === "string" ? shipping.last_name : null,
        ]);

      contacts.set(id, { email, phone, name });
      sinceId = id;
    }

    if (rows.length < 250) break;
  }

  return contacts;
}

async function fetchAbandonedCheckoutsPage({
  storeHandle,
  token,
  query,
  first,
  after,
}: {
  storeHandle: string;
  token: string;
  query: string;
  first: number;
  after: string | null;
}): Promise<ShopifyAbandonedCheckoutsPage> {
  const handle = normalizeStoreHandle(storeHandle);
  if (!handle) {
    throw new Error(`[Shopify abandonedCheckouts] Invalid shopifyAdminStoreHandle: "${storeHandle}"`);
  }
  const url = `https://${handle}.myshopify.com/admin/api/${SHOPIFY_API_VERSION}/graphql.json`;

  const graphQLQuery = `
    query AbandonedCheckouts($first: Int!, $after: String, $query: String) {
      abandonedCheckouts(first: $first, after: $after, query: $query) {
        nodes {
          id
          abandonedCheckoutUrl
          createdAt
          updatedAt
          completedAt
          customer {
            firstName
            lastName
            email
          }
          billingAddress {
            name
            firstName
            lastName
            company
            address1
            address2
            city
            province
            provinceCode
            zip
            country
            countryCodeV2
            phone
          }
          shippingAddress {
            name
            firstName
            lastName
            company
            address1
            address2
            city
            province
            provinceCode
            zip
            country
            countryCodeV2
            phone
          }
          totalPriceSet {
            shopMoney {
              amount
              currencyCode
            }
          }
          lineItems(first: 10) {
            nodes {
              title
              quantity
              variant {
                id
                product {
                  id
                }
              }
              discountedTotalPriceSet {
                shopMoney {
                  amount
                  currencyCode
                }
              }
            }
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  `;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Access-Token": token,
    },
    body: JSON.stringify({
      query: graphQLQuery,
      variables: { first, after, query },
    }),
  });

  const json = (await res.json().catch(() => ({}))) as {
    data?: { abandonedCheckouts?: ShopifyAbandonedCheckoutsPage };
    errors?: Array<{ message: string }>;
  };

  if (!res.ok) {
    if (res.status === 401) {
      throw new Error(
        `[Shopify abandonedCheckouts] 401 Unauthorized for store "${handle}". ` +
          `Token does not match this shop (or is invalid). Check Cosmo env SHOPIFY_ADMIN_ACCESS_TOKEN and location shopifyAdminStoreHandle (shop subdomain only, e.g. my-shop).`
      );
    }
    const message = json.errors?.[0]?.message ?? `Shopify sync failed with status ${res.status}`;
    throw new Error(`[Shopify abandonedCheckouts] ${message}`);
  }

  const page = json.data?.abandonedCheckouts;
  if (!page) {
    const message = json.errors?.[0]?.message ?? "Missing abandonedCheckouts data";
    throw new Error(`[Shopify abandonedCheckouts] ${message}`);
  }

  return page;
}

export async function syncAbandonedCheckoutsForCompany(companyId: string): Promise<{
  upserted: number;
  updated: number;
  recoveredDetected: number;
}> {
  const now = new Date();
  const token = getAdminToken();

  try {
    try {
      await resetStaleAbandonedCheckoutFollowUps(companyId);
    } catch (resetErr) {
      console.error("[Shopify abandonedCheckouts] stale follow-up reset failed", {
        companyId,
        error: resetErr instanceof Error ? resetErr.message : String(resetErr),
      });
    }

    if (!token) {
      // Vault OS: no Admin API token — abandoned checkouts arrive via checkouts/* webhooks.
      // Do not set lastSyncError (that shows as a red banner); webhook ingest clears/sets sync meta itself.
      try {
        await purgeAbandonedCheckoutsMissingContact(companyId);
      } catch (purgeErr) {
        console.error("[Shopify abandonedCheckouts] contact purge failed", {
          companyId,
          error: purgeErr instanceof Error ? purgeErr.message : String(purgeErr),
        });
      }
      await prisma.companyAbandonedCheckoutSync.upsert({
        where: { companyId },
        create: {
          companyId,
          lastSyncedAt: now,
          lastSyncError: null,
        },
        update: {
          // Keep existing lastSyncedAt if webhooks already wrote a newer value.
          lastSyncError: null,
        },
      });
      return { upserted: 0, updated: 0, recoveredDetected: 0 };
    }

    const locations = await prisma.companyLocation.findMany({
      where: {
        companyId,
        shopifyAdminStoreHandle: { not: null },
      },
      select: { id: true, shopifyAdminStoreHandle: true },
    });

    const handles = Array.from(
      new Map(
        locations
          .filter((l) => l.shopifyAdminStoreHandle)
          .map((l) => [l.shopifyAdminStoreHandle as string, l] as const)
      ).values()
    );

    if (handles.length === 0) {
      await prisma.companyAbandonedCheckoutSync.upsert({
        where: { companyId },
        create: { companyId, lastSyncedAt: now, lastSyncError: null },
        update: { lastSyncedAt: now, lastSyncError: null },
      });
      return { upserted: 0, updated: 0, recoveredDetected: 0 };
    }

    const sinceDate = new Date(Date.now() - ABANDONED_CHECKOUT_SYNC_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const sinceYmd = formatAppIsoDate(sinceDate);
    const query = `created_at:>='${sinceYmd}'`;

    let upserted = 0;
    let updated = 0;
    let recoveredDetected = 0;
    const storeErrors: string[] = [];
    let storesSynced = 0;
    const staffEmails = await loadCompanyStaffEmails(companyId);

    for (const loc of handles) {
      const storeHandle = loc.shopifyAdminStoreHandle as string;

      try {
        const createdAtMinIso = sinceDate.toISOString();
        let restContacts = new Map<string, RestCheckoutContact>();
        try {
          restContacts = await fetchRestAbandonedCheckoutContacts({
            storeHandle,
            token,
            createdAtMinIso,
          });
        } catch (enrichErr) {
          console.warn("[Shopify abandonedCheckouts] REST email enrichment failed; continuing with GraphQL", {
            companyId,
            storeHandle,
            error: enrichErr instanceof Error ? enrichErr.message : String(enrichErr),
          });
        }

        let after: string | null = null;
        let hasNextPage = true;

        while (hasNextPage) {
          const page = await fetchAbandonedCheckoutsPage({
            storeHandle,
            token,
            query,
            first: 50,
            after,
          });

          const nodes = page.nodes ?? [];
          if (nodes.length === 0) {
            hasNextPage = page.pageInfo.hasNextPage;
            after = page.pageInfo.endCursor;
            continue;
          }

          const gids = nodes.map((n) => n.id);
          const existing = await prisma.shopifyAbandonedCheckout.findMany({
            where: {
              companyId,
              shopifyCheckoutGid: { in: gids },
            },
            select: {
              shopifyCheckoutGid: true,
              followUpStatus: true,
              customerResponse: true,
              remark: true,
              lastFollowUpAt: true,
              shopifyRecoveredAt: true,
              customerName: true,
              customerEmail: true,
              customerPhone: true,
              billingAddressText: true,
              shippingAddressText: true,
            },
          });
          const existingByGid = new Map(existing.map((e) => [e.shopifyCheckoutGid, e]));

          for (const node of nodes) {
            const shopifyCheckoutGid = node.id;
            const numericId = extractNumericId(shopifyCheckoutGid);
            const abandonedAt = new Date(node.createdAt);
            const shopifyCompletedAt = node.completedAt ? new Date(node.completedAt) : null;

            const recovered = Boolean(shopifyCompletedAt);

            const current = existingByGid.get(shopifyCheckoutGid);
            const rest = restContacts.get(numericId);

            const keepManualClosed =
              recovered &&
              current?.followUpStatus === "closed" &&
              Boolean(current.customerResponse) &&
              current.customerResponse !== "recovered_sale";

            const nextFollowUpStatus = keepManualClosed
              ? "closed"
              : recovered
                ? "closed"
                : (current?.followUpStatus ?? "pending");

            const nextCustomerResponse = keepManualClosed
              ? current?.customerResponse ?? null
              : recovered
                ? "recovered_sale"
                : current?.customerResponse ?? null;

            const nextRemark = current?.remark ?? null;
            const nextShopifyRecoveredAt = recovered
              ? current?.shopifyRecoveredAt ?? now
              : current?.shopifyRecoveredAt ?? null;

            const totalMoney = node.totalPriceSet?.shopMoney;
            const currency = totalMoney?.currencyCode ?? "LKR";
            const totalPrice = totalMoney?.amount ?? "0";

            const lineItems = node.lineItems?.nodes ?? [];
            const lineItemsSummary = buildLineItemsSummary(lineItems);

            const lineItemsJson = node.lineItems?.nodes?.length
              ? (node.lineItems.nodes as unknown as Prisma.InputJsonValue)
              : Prisma.JsonNull;

            const customerPhone = preferText(
              node.billingAddress?.phone ??
                node.shippingAddress?.phone ??
                rest?.phone ??
                null,
              current?.customerPhone
            );
            const customerEmail = preferText(
              node.customer?.email ?? rest?.email ?? null,
              current?.customerEmail
            );

            if (
              !hasAbandonedCheckoutContacts(customerEmail, customerPhone) ||
              isBlockedAbandonedCheckoutEmail(customerEmail, staffEmails)
            ) {
              if (current) {
                await prisma.shopifyAbandonedCheckout.delete({
                  where: {
                    companyId_shopifyCheckoutGid: { companyId, shopifyCheckoutGid },
                  },
                });
              }
              continue;
            }

            const customerName = preferText(
              resolveCustomerName(node) ?? rest?.name ?? null,
              current?.customerName
            );

            const billingAddressText = preferText(
              formatAbandonedCheckoutAddress(
                node.billingAddress
                  ? {
                      name: node.billingAddress.name,
                      firstName: node.billingAddress.firstName,
                      lastName: node.billingAddress.lastName,
                      company: node.billingAddress.company,
                      address1: node.billingAddress.address1,
                      address2: node.billingAddress.address2,
                      city: node.billingAddress.city,
                      province: node.billingAddress.province,
                      provinceCode: node.billingAddress.provinceCode,
                      zip: node.billingAddress.zip,
                      country: node.billingAddress.country,
                      countryCode: node.billingAddress.countryCodeV2,
                      phone: node.billingAddress.phone,
                    }
                  : null
              ),
              current?.billingAddressText
            );
            const shippingAddressText = preferText(
              formatAbandonedCheckoutAddress(
                node.shippingAddress
                  ? {
                      name: node.shippingAddress.name,
                      firstName: node.shippingAddress.firstName,
                      lastName: node.shippingAddress.lastName,
                      company: node.shippingAddress.company,
                      address1: node.shippingAddress.address1,
                      address2: node.shippingAddress.address2,
                      city: node.shippingAddress.city,
                      province: node.shippingAddress.province,
                      provinceCode: node.shippingAddress.provinceCode,
                      zip: node.shippingAddress.zip,
                      country: node.shippingAddress.country,
                      countryCode: node.shippingAddress.countryCodeV2,
                      phone: node.shippingAddress.phone,
                    }
                  : null
              ),
              current?.shippingAddressText
            );

            const commonFields = {
              companyId,
              shopifyCheckoutGid,
              shopifyCheckoutId: numericId,
              shopifyAdminStoreHandle: normalizeStoreHandle(storeHandle),
              companyLocationId: loc.id,

              customerName,
              customerEmail,
              customerPhone,
              billingAddressText,
              shippingAddressText,

              lineItemsSummary: lineItemsSummary || "",
              lineItemsJson,

              totalPrice: new Prisma.Decimal(totalPrice),
              currency,

              abandonedAt,
              shopifyUpdatedAt: node.updatedAt ? new Date(node.updatedAt) : null,
              shopifyCompletedAt,
              shopifyRecoveredAt: nextShopifyRecoveredAt,
              abandonedCheckoutUrl: node.abandonedCheckoutUrl ?? null,

              followUpStatus: nextFollowUpStatus,
              customerResponse: nextCustomerResponse,
              remark: nextRemark,
            };

            if (current) {
              await prisma.shopifyAbandonedCheckout.update({
                where: {
                  companyId_shopifyCheckoutGid: { companyId, shopifyCheckoutGid },
                },
                data: {
                  ...commonFields,
                  ...staleFollowUpReset(current.lastFollowUpAt, abandonedAt, recovered),
                },
              });
              updated += 1;
            } else {
              await prisma.shopifyAbandonedCheckout.create({
                data: {
                  ...commonFields,
                  lastFollowUpById: null,
                  lastFollowUpAt: null,
                },
              });
              upserted += 1;
            }

            if (
              recovered &&
              nextFollowUpStatus === "closed" &&
              nextCustomerResponse === "recovered_sale"
            ) {
              recoveredDetected += 1;
            }
          }

          hasNextPage = page.pageInfo.hasNextPage;
          after = page.pageInfo.endCursor;
        }

        storesSynced += 1;
      } catch (storeErr) {
        const message = storeErr instanceof Error ? storeErr.message : String(storeErr);
        storeErrors.push(`${normalizeStoreHandle(storeHandle)}: ${message}`);
        console.error("[Shopify abandonedCheckouts] store sync failed", {
          companyId,
          storeHandle,
          error: message,
        });
      }
    }

    if (storesSynced === 0) {
      throw new Error(
        storeErrors[0] ??
          "Shopify abandoned checkout sync failed for all configured store handles"
      );
    }

    const partialError =
      storeErrors.length > 0
        ? `Synced ${storesSynced} store(s); skipped: ${storeErrors.join(" | ")}`.slice(0, 1000)
        : null;

    await prisma.companyAbandonedCheckoutSync.upsert({
      where: { companyId },
      create: { companyId, lastSyncedAt: now, lastSyncError: partialError },
      update: { lastSyncedAt: now, lastSyncError: partialError },
    });

    try {
      await purgeStaffAbandonedCheckouts(companyId);
      await purgeAbandonedCheckoutsMissingContact(companyId);
    } catch (purgeErr) {
      console.error("[Shopify abandonedCheckouts] staff/contact purge failed", {
        companyId,
        error: purgeErr instanceof Error ? purgeErr.message : String(purgeErr),
      });
    }

    try {
      await dedupeAbandonedCheckoutsForCompany(companyId);
    } catch (dedupeErr) {
      console.error("[Shopify abandonedCheckouts] dedupe failed", {
        companyId,
        error: dedupeErr instanceof Error ? dedupeErr.message : String(dedupeErr),
      });
    }

    return { upserted, updated, recoveredDetected };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.companyAbandonedCheckoutSync.upsert({
      where: { companyId },
      create: { companyId, lastSyncedAt: null, lastSyncError: message.slice(0, 1000) },
      update: { lastSyncedAt: null, lastSyncError: message.slice(0, 1000) },
    });
    throw err;
  }
}

