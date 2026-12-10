const token = process.env.SHOPIFY_ADMIN_ACCESS_TOKEN?.trim();
const handle = "u71ajc-11";
const API = "2024-10";

async function gql(query, variables) {
  const res = await fetch(`https://${handle}.myshopify.com/admin/api/${API}/graphql.json`, {
    method: "POST",
    headers: {
      "X-Shopify-Access-Token": token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  const data = await res.json();
  return data;
}

async function rest(path) {
  const res = await fetch(`https://${handle}.myshopify.com/admin/api/${API}${path}`, {
    headers: {
      "X-Shopify-Access-Token": token,
      "Content-Type": "application/json",
    },
  });
  const text = await res.text();
  return { status: res.status, text: text.slice(0, 2000), json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}

async function main() {
  // Search orders containing the phone digits
  const search = await gql(
    `query($q: String!) {
      orders(first: 50, query: $q) {
        nodes {
          id
          name
          email
          phone
          createdAt
          displayFinancialStatus
          note
          tags
          shippingAddress { name phone email }
          billingAddress { name phone email }
          customerJourneySummary { momentsCount }
        }
      }
    }`,
    { q: "766576655" }
  );
  console.log("search errors", search.errors);
  const nodes = search.data?.orders?.nodes || [];
  console.log("matched orders", nodes.length);
  console.log(JSON.stringify(nodes, null, 2));

  // REST fetch by order name/number if possible
  for (const name of ["60012684", "60014505"]) {
    const byName = await rest(`/orders.json?name=${encodeURIComponent(name)}&status=any`);
    console.log("\nREST name", name, byName.status);
    const orders = byName.json?.orders || [];
    for (const o of orders) {
      console.log(
        JSON.stringify(
          {
            id: o.id,
            name: o.name,
            email: o.email,
            contact_email: o.contact_email,
            phone: o.phone,
            customer: o.customer
              ? { id: o.customer.id, email: o.customer.email, phone: o.customer.phone }
              : null,
            shipping: o.shipping_address
              ? {
                  name: o.shipping_address.name,
                  phone: o.shipping_address.phone,
                }
              : null,
            billing: o.billing_address
              ? {
                  name: o.billing_address.name,
                  phone: o.billing_address.phone,
                }
              : null,
            created_at: o.created_at,
          },
          null,
          2
        )
      );
    }
  }

  // Also try GraphQL with email present filter + phone in query variants
  for (const q of ['phone:"+94766576655"', "phone:94766576655", "default_phone:+94766576655"]) {
    const got = await gql(
      `query($q: String!) {
        orders(first: 20, query: $q) {
          nodes { id name email phone createdAt shippingAddress { phone } billingAddress { phone } }
        }
      }`,
      { q }
    );
    const n = got.data?.orders?.nodes || [];
    const hit = n.filter(
      (o) =>
        String(o.phone || "").includes("766576655") ||
        String(o.shippingAddress?.phone || "").includes("766576655") ||
        String(o.billingAddress?.phone || "").includes("766576655")
    );
    console.log(`\nquery ${q} total=${n.length} phoneHits=${hit.length}`);
    console.log(JSON.stringify(hit, null, 2));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
