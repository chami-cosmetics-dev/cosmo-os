/**
 * Lookup Shopify customers matching a phone; print distinct emails.
 * Usage: node scripts/with-env.mjs cosmo-prod node tmp/lookup-shopify-phone-emails.mjs 0766576655
 */
import { PrismaClient } from "@prisma/client";

const API_VERSION = "2024-10";
const phoneArg = process.argv[2]?.trim();
if (!phoneArg) {
  console.error("Usage: ... lookup-shopify-phone-emails.mjs <phone>");
  process.exit(1);
}

const token = process.env.SHOPIFY_ADMIN_ACCESS_TOKEN?.trim();
if (!token) throw new Error("SHOPIFY_ADMIN_ACCESS_TOKEN missing");

const prisma = new PrismaClient();

function normalizeHandle(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\.myshopify\.com.*$/, "")
    .replace(/\/$/, "");
}

function phoneVariants(raw) {
  const t = raw.trim();
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  const out = new Set();
  if (t) out.add(t);
  if (d) {
    out.add(d);
    if (d.length === 9) {
      out.add(`0${d}`);
      out.add(`94${d}`);
      out.add(`+94${d}`);
    }
    if (d.length === 10 && d.startsWith("0")) {
      out.add(d.slice(1));
      out.add(`94${d.slice(1)}`);
      out.add(`+94${d.slice(1)}`);
    }
    if (d.length === 11 && d.startsWith("94")) {
      out.add(`0${d.slice(2)}`);
      out.add(d.slice(2));
      out.add(`+${d}`);
    }
  }
  return [...out];
}

async function shopifyGet(handle, path) {
  const url = `https://${handle}.myshopify.com/admin/api/${API_VERSION}${path}`;
  const res = await fetch(url, {
    headers: {
      "X-Shopify-Access-Token": token,
      "Content-Type": "application/json",
    },
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data, text };
}

async function main() {
  const locations = await prisma.companyLocation.findMany({
    where: { shopifyAdminStoreHandle: { not: null } },
    select: { shopifyAdminStoreHandle: true, name: true, isMainCompany: true },
  });
  const handles = [
    ...new Map(
      locations
        .map((l) => [normalizeHandle(l.shopifyAdminStoreHandle), l])
        .filter(([h]) => h)
    ).values(),
  ];
  console.log(
    "Stores:",
    handles.map((h) => `${h.name}=${normalizeHandle(h.shopifyAdminStoreHandle)}`).join(", ")
  );

  const variants = phoneVariants(phoneArg);
  console.log("Phone variants:", variants.join(", "));

  for (const loc of handles) {
    const handle = normalizeHandle(loc.shopifyAdminStoreHandle);
    const byId = new Map();

    for (const variant of variants) {
      const got = await shopifyGet(
        handle,
        `/customers/search.json?query=${encodeURIComponent(`phone:${variant}`)}&limit=50`
      );
      if (!got.ok) {
        console.log(
          `[${handle}] search phone:${variant} -> ${got.status} ${String(got.text || "").slice(0, 300)}`
        );
        continue;
      }
      for (const c of got.data?.customers ?? []) {
        byId.set(String(c.id), c);
      }
    }

    // Also broad search without phone: prefix
    const broad = await shopifyGet(
      handle,
      `/customers/search.json?query=${encodeURIComponent(phoneArg)}&limit=50`
    );
    if (broad.ok) {
      for (const c of broad.data?.customers ?? []) {
        byId.set(String(c.id), c);
      }
    }

    const customers = [...byId.values()];
    console.log(`\n=== ${loc.name} (${handle}) ===`);
    console.log(`Matches: ${customers.length}`);
    for (const c of customers) {
      console.log(
        JSON.stringify(
          {
            id: c.id,
            email: c.email || null,
            phone: c.phone || null,
            first_name: c.first_name || null,
            last_name: c.last_name || null,
            orders_count: c.orders_count,
            tags: c.tags || "",
            default_address_phone: c.default_address?.phone || null,
          },
          null,
          2
        )
      );
    }

    const emails = [
      ...new Set(customers.map((c) => (c.email || "").trim().toLowerCase()).filter(Boolean)),
    ];
    console.log(`Distinct emails: ${emails.length}`);
    for (const e of emails) console.log(`  - ${e}`);
  }

  // Cross-check Cosmo Order rows for same phone
  const orderPhones = phoneVariants(phoneArg);
  const orders = await prisma.order.findMany({
    where: {
      OR: orderPhones.flatMap((p) => [
        { customerPhone: p },
        { customerPhone: { endsWith: p.replace(/^\+/, "").slice(-9) } },
      ]),
    },
    select: {
      orderNumber: true,
      customerEmail: true,
      customerPhone: true,
      sourceName: true,
      createdAt: true,
      shopifyOrderId: true,
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  console.log(`\n=== Cosmo Order rows (up to 50) ===`);
  console.log(`Rows: ${orders.length}`);
  const orderEmails = [
    ...new Set(orders.map((o) => (o.customerEmail || "").trim().toLowerCase()).filter(Boolean)),
  ];
  for (const o of orders.slice(0, 20)) {
    console.log(
      `${o.createdAt.toISOString().slice(0, 10)} ${o.orderNumber} src=${o.sourceName} phone=${o.customerPhone} email=${o.customerEmail}`
    );
  }
  console.log(`Distinct order emails: ${orderEmails.length}`);
  for (const e of orderEmails) console.log(`  - ${e}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
