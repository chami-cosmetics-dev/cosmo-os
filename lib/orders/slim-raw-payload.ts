import { Prisma } from "@prisma/client"

import { prisma } from "@/lib/prisma"

const CHUNK = 500

function payloadKey(key: string) {
  return Prisma.sql`COALESCE("rawPayload"::jsonb -> ${key}, "rawPayload"::jsonb -> 'data' -> ${key})`
}

function slimAddress(expr: Prisma.Sql) {
  return Prisma.sql`
    CASE WHEN jsonb_typeof(${expr}) = 'object' THEN jsonb_strip_nulls(jsonb_build_object(
      'phone', ${expr} -> 'phone',
      'city', ${expr} -> 'city',
      'name', ${expr} -> 'name',
      'first_name', ${expr} -> 'first_name',
      'last_name', ${expr} -> 'last_name',
      'firstName', ${expr} -> 'firstName',
      'lastName', ${expr} -> 'lastName'
    )) END
  `
}

const SLIM_PAYLOAD = Prisma.sql`
  jsonb_strip_nulls(jsonb_build_object(
    'owner', ${payloadKey("owner")},
    'note', ${payloadKey("note")},
    'customer_note', ${payloadKey("customer_note")},
    'special_note', ${payloadKey("special_note")},
    'merchant_coupon_code', ${payloadKey("merchant_coupon_code")},
    'custom_merchant_coupon_code', ${payloadKey("custom_merchant_coupon_code")},
    'coupon_code', ${payloadKey("coupon_code")},
    'custom_coupon_code', ${payloadKey("custom_coupon_code")},
    'shipping_rule', ${payloadKey("shipping_rule")},
    'payments', ${payloadKey("payments")},
    'custom_payment_type', ${payloadKey("custom_payment_type")},
    'payment_type', ${payloadKey("payment_type")},
    'mode_of_payment', ${payloadKey("mode_of_payment")},
    'customer_name', ${payloadKey("customer_name")},
    'phone', "rawPayload"::jsonb -> 'phone',
    'contact_mobile', ${payloadKey("contact_mobile")},
    'contact_phone', ${payloadKey("contact_phone")},
    'processed_at', "rawPayload"::jsonb -> 'processed_at',
    'name', ${payloadKey("name")},
    'total_taxes_and_charges', ${payloadKey("total_taxes_and_charges")},
    'taxes', ${payloadKey("taxes")},
    'customer', CASE
      WHEN jsonb_typeof(COALESCE("rawPayload"::jsonb -> 'customer', "rawPayload"::jsonb -> 'data' -> 'customer')) = 'object'
      THEN jsonb_strip_nulls(jsonb_build_object(
        'first_name', COALESCE("rawPayload"::jsonb -> 'customer', "rawPayload"::jsonb -> 'data' -> 'customer') -> 'first_name',
        'last_name', COALESCE("rawPayload"::jsonb -> 'customer', "rawPayload"::jsonb -> 'data' -> 'customer') -> 'last_name',
        'name', COALESCE("rawPayload"::jsonb -> 'customer', "rawPayload"::jsonb -> 'data' -> 'customer') -> 'name',
        'phone', COALESCE("rawPayload"::jsonb -> 'customer', "rawPayload"::jsonb -> 'data' -> 'customer') -> 'phone',
        'mobile', COALESCE("rawPayload"::jsonb -> 'customer', "rawPayload"::jsonb -> 'data' -> 'customer') -> 'mobile',
        'mobile_no', COALESCE("rawPayload"::jsonb -> 'customer', "rawPayload"::jsonb -> 'data' -> 'customer') -> 'mobile_no',
        'default_address', ${slimAddress(Prisma.sql`COALESCE("rawPayload"::jsonb -> 'customer', "rawPayload"::jsonb -> 'data' -> 'customer') -> 'default_address'`)}
      ))
      ELSE COALESCE("rawPayload"::jsonb -> 'customer', "rawPayload"::jsonb -> 'data' -> 'customer')
    END,
    'shipping_address', ${slimAddress(Prisma.sql`COALESCE("rawPayload"::jsonb -> 'shipping_address', "rawPayload"::jsonb -> 'data' -> 'shipping_address', "rawPayload"::jsonb -> 'shippingAddress')`)},
    'billing_address', ${slimAddress(Prisma.sql`COALESCE("rawPayload"::jsonb -> 'billing_address', "rawPayload"::jsonb -> 'data' -> 'billing_address', "rawPayload"::jsonb -> 'billingAddress')`)},
    'line_items', CASE
      WHEN jsonb_typeof("rawPayload"::jsonb -> 'line_items') = 'array' THEN (
        SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'id', item -> 'id',
          'sku', item -> 'sku',
          'vendor', item -> 'vendor',
          'total_discount', item -> 'total_discount',
          'current_quantity', item -> 'current_quantity',
          'image', item -> 'image'
        ))), '[]'::jsonb)
        FROM jsonb_array_elements("rawPayload"::jsonb -> 'line_items') AS item
      )
    END,
    'items', CASE
      WHEN jsonb_typeof(${payloadKey("items")}) = 'array' THEN (
        SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'item_code', item -> 'item_code',
          'qty', item -> 'qty',
          'rate', item -> 'rate',
          'amount', item -> 'amount',
          'price_list_rate', item -> 'price_list_rate',
          'discount_amount', item -> 'discount_amount'
        ))), '[]'::jsonb)
        FROM jsonb_array_elements(${payloadKey("items")}) AS item
      )
    END
  ))
`

/** Load dump/report keys only. Full Shopify/ERP JSON stays in Postgres. */
export async function loadSlimOrderRawPayloads(orderIds: string[]) {
  const byId = new Map<string, Prisma.JsonValue | null>()
  const ids = [...new Set(orderIds.filter(Boolean))]
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK)
    const rows = await prisma.$queryRaw<Array<{ id: string; payload: Prisma.JsonValue | null }>>`
      SELECT id, ${SLIM_PAYLOAD} AS payload
      FROM "Order"
      WHERE id IN (${Prisma.join(chunk)})
    `
    for (const row of rows) byId.set(row.id, row.payload)
  }
  return byId
}

export async function attachSlimOrderRawPayloads<T extends { id: string }>(orders: T[]) {
  const withPayload = orders as Array<T & { rawPayload: Prisma.JsonValue | null }>
  if (orders.length === 0) return withPayload
  const payloads = await loadSlimOrderRawPayloads(orders.map((order) => order.id))
  for (const order of withPayload) {
    order.rawPayload = payloads.get(order.id) ?? null
  }
  return withPayload
}
