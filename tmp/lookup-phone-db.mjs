import { PrismaClient } from "@prisma/client";

const suffix = "766576655";
const prisma = new PrismaClient();

async function main() {
  const contacts = await prisma.contactMaster.findMany({
    where: {
      OR: [
        { phoneNumber: { contains: suffix } },
        { phoneNumber: { contains: "0766576655" } },
        { phoneNumber: { contains: "94766576655" } },
      ],
    },
    select: { id: true, name: true, phoneNumber: true, email: true, companyId: true },
    take: 20,
  });
  console.log("contacts", JSON.stringify(contacts, null, 2));

  const orders = await prisma.order.findMany({
    where: {
      OR: [
        { customerPhone: { contains: suffix } },
        { customerPhone: { contains: "0766576655" } },
        { customerPhone: { contains: "+94766576655" } },
        { customerPhone: { contains: "94766576655" } },
      ],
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
  console.log("orders", orders.length);
  for (const o of orders) {
    console.log(
      o.createdAt.toISOString().slice(0, 10),
      o.orderNumber,
      o.sourceName,
      o.customerPhone,
      o.customerEmail,
      o.shopifyOrderId
    );
  }
  const emails = [
    ...new Set(orders.map((o) => (o.customerEmail || "").trim().toLowerCase()).filter(Boolean)),
  ];
  console.log("distinct order emails", emails);

  // Shopify 403 body check
  const token = process.env.SHOPIFY_ADMIN_ACCESS_TOKEN?.trim();
  const locs = await prisma.companyLocation.findMany({
    where: { shopifyAdminStoreHandle: { not: null } },
    select: { shopifyAdminStoreHandle: true, name: true },
  });
  const handle = String(locs[0]?.shopifyAdminStoreHandle || "")
    .replace(/^https?:\/\//, "")
    .replace(/\.myshopify\.com.*$/, "")
    .replace(/\/$/, "");
  console.log("store", handle, "token present", Boolean(token), "token len", token?.length);

  if (token && handle) {
    for (const path of [
      `/admin/api/2024-10/customers/search.json?query=${encodeURIComponent("phone:+94766576655")}&limit=10`,
      `/admin/api/2024-10/customers.json?limit=1`,
      `/admin/api/2024-10/shop.json`,
      `/admin/api/2024-10/graphql.json`,
    ]) {
      const url = `https://${handle}.myshopify.com${path}`;
      const init =
        path.endsWith("graphql.json")
          ? {
              method: "POST",
              headers: {
                "X-Shopify-Access-Token": token,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                query: `{
                  customers(first: 10, query: "phone:+94766576655") {
                    nodes { id email phone displayName }
                  }
                }`,
              }),
            }
          : {
              headers: {
                "X-Shopify-Access-Token": token,
                "Content-Type": "application/json",
              },
            };
      const res = await fetch(url, init);
      const text = await res.text();
      console.log("\n", path.split("?")[0], res.status, text.slice(0, 500));
    }
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
