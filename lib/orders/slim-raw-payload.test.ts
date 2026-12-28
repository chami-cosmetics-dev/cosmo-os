import { beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
}))
vi.mock("@/lib/prisma", () => ({ prisma: db }))

import { attachSlimOrderRawPayloads } from "@/lib/orders/slim-raw-payload"

describe("attachSlimOrderRawPayloads", () => {
  beforeEach(() => {
    db.$queryRaw.mockReset()
  })

  it("replaces each order payload with the slim SQL row", async () => {
    db.$queryRaw.mockResolvedValue([
      { id: "o1", payload: { owner: "a@b.c", line_items: [{ sku: "SKU", vendor: "Brand" }] } },
    ])
    const orders = [{ id: "o1", rawPayload: { huge: true } }, { id: "o2", rawPayload: { huge: true } }]
    await attachSlimOrderRawPayloads(orders)
    expect(orders[0]?.rawPayload).toEqual({ owner: "a@b.c", line_items: [{ sku: "SKU", vendor: "Brand" }] })
    expect(orders[1]?.rawPayload).toBeNull()
    expect(db.$queryRaw).toHaveBeenCalledTimes(1)
  })

  it("skips the query when there are no orders", async () => {
    await attachSlimOrderRawPayloads([])
    expect(db.$queryRaw).not.toHaveBeenCalled()
  })
})
