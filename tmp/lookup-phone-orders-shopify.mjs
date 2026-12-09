import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const token = process.env.SHOPIFY_ADMIN_ACCESS_TOKEN?.trim();
const API = "2024-10";
const phoneSuffix = "766576655";

function normalizeHandle(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\.myshopify\.com.*$/, "")
    .replace(/\/$/, "");
}

async function shopify(handle, path, init) {
  const res = await fetch(`https://${handle}.myshopify.com/admin/api/${API}${path}`, {
    ...init,
    headers: {
      "X-Shopify-Access-Token": token,
      "Content-Type": "application/json",
      ...(init?.headers || {}),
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

function phoneHit(value) {
  const d = String(value || "").replace(/\D/g, "");
  return d.includes(phoneSuffix) || d.endsWith(phoneSuffix);
}

async function main() {
  const loc = await prisma.companyLocation.findFirst({
    where: { shopifyAdminStoreHandle: { not: null } },
    select: { shopifyAdminStoreHandle: true, name: true },
  });
  const handle = normalizeHandle(loc?.shopifyAdminStoreHandle);
  console.log("store", handle);

  // GraphQL order search by phone / query
  for (const q of [
    "phone:766576655",
    "phone:+94766576655",
    "766576655",
    "0766576655",
    "sasindadilhan98@gmail.com",
  ]) {
    const got = await shopify(handle, "/graphql.json", {
      method: "POST",
      body: JSON.stringify({
        query: `query($q: String!) {
          orders(first: 50, query: $q) {
            nodes {
              id
              name
              email
              phone
              createdAt
              customer { id email phone displayName }
              shippingAddress { phone name }
              billingAddress { phone name }
            }
          }
        }`,
        variables: { q },
      }),
    });
    const nodes = got.data?.data?.orders?.nodes || [];
    const err = got.data?.errors?.[0]?.message || (!got.ok ? got.text.slice(0, 200) : null);
    console.log(`\norders query="${q}" status=${got.status} count=${nodes.length}${err ? ` err=${err}` : ""}`);
    for (const n of nodes.slice(0, 10)) {
      console.log(
        JSON.stringify({
          name: n.name,
          email: n.email,
          phone: n.phone,
          customerEmail: n.customer?.email,
          customerPhone: n.customer?.phone,
          shipPhone: n.shippingAddress?.phone,
          billPhone: n.billingAddress?.phone,
        })
      );
    }
  }

  // Also abandoned checkouts in Cosmo DB
  let abandoned = [];
  try {
    abandoned = await prisma.abandonedCheckout.findMany({
      where: {
        OR: [
          { customerPhone: { contains: phoneSuffix } },
          { customerEmail: { contains: "sasinda" } },
        ],
      },
      select: { id: true, customerEmail: true, customerPhone: true, createdAt: true },
      take: 30,
    });
  } catch (e) {
    console.log("abandonedCheckout query skipped:", e.message);
  }
  console.log("\nabandoned", abandoned.length, JSON.stringify(abandoned, null, 2));

  // ContactMaster all emails for this phone + any duplicate contacts
  const contacts = await prisma.contactMaster.findMany({
    where: {
      OR: [
        { phoneNumber: { contains: phoneSuffix } },
        { email: { contains: "sasinda", mode: "insensitive" } },
      ],
    },
    select: {
      id: true,
      name: true,
      phoneNumber: true,
      email: true,
      companyId: true,
      createdAt: true,
    },
    take: 50,
  });
  console.log("\ncontacts broad", JSON.stringify(contacts, null, 2));

  // Orders by email from contact
  const emails = [...new Set(contacts.map((c) => c.email).filter(Boolean))];
  if (emails.length) {
    const orders = await prisma.order.findMany({
      where: {
        OR: emails.map((email) => ({
          customerEmail: { equals: email, mode: "insensitive" },
        })),
      },
      select: {
        orderNumber: true,
        customerEmail: true,
        customerPhone: true,
        sourceName: true,
        createdAt: true,
        shippingAddress: true,
        billingAddress: true,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    console.log("\norders by contact email", orders.length);
    const pair = new Map();
    for (const o of orders) {
      const ship = o.shippingAddress && typeof o.shippingAddress === "object" ? o.shippingAddress : {};
      const bill = o.billingAddress && typeof o.billingAddress === "object" ? o.billingAddress : {};
      const phones = [o.customerPhone, ship.phone, bill.phone].filter(Boolean);
      console.log(
        o.createdAt.toISOString().slice(0, 10),
        o.orderNumber,
        o.sourceName,
        o.customerEmail,
        o.customerPhone,
        "ship=",
        ship.phone,
        "bill=",
        bill.phone
      );
      const key = `${(o.customerEmail || "").toLowerCase()}|${phones.join(",")}`;
      pair.set(key, true);
    }
  }

  // Scan recent shopify/web orders whose phone fields contain suffix via raw SQL for speed
  const raw = await prisma.$queryRawUnsafe(`
    SELECT "orderNumber", "customerEmail", "customerPhone", "sourceName", "createdAt",
           "shippingAddress"->>'phone' AS ship_phone,
           "billingAddress"->>'phone' AS bill_phone
    FROM "Order"
    WHERE COALESCE("customerPhone",'') LIKE '%' || $1 || '%'
       OR COALESCE("shippingAddress"->>'phone','') LIKE '%' || $1 || '%'
       OR COALESCE("billingAddress"->>'phone','') LIKE '%' || $1 || '%'
       OR regexp_replace(COALESCE("customerPhone",''), '\\D', '', 'g') LIKE '%' || $1 || '%'
       OR regexp_replace(COALESCE("shippingAddress"->>'phone',''), '\\D', '', 'g') LIKE '%' || $1 || '%'
       OR regexp_replace(COALESCE("billingAddress"->>'phone',''), '\\D', '', 'g') LIKE '%' || $1 || '%'
    ORDER BY "createdAt" DESC
    LIMIT 100
  `, phoneSuffix);
  console.log("\nraw phone-matched orders", raw.length);
  const distinctEmails = new Set();
  for (const r of raw) {
    if (r.customerEmail) distinctEmails.add(String(r.customerEmail).trim().toLowerCase());
    console.log(
      String(r.createdAt).slice(0, 10),
      r.orderNumber,
      r.sourceName,
      r.customerEmail,
      r.customerPhone,
      r.ship_phone,
      r.bill_phone
    );
  }
  console.log("distinct emails from phone-matched orders:", [...distinctEmails]);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
