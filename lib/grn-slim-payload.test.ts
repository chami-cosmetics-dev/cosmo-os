import { beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
}))
vi.mock("@/lib/prisma", () => ({ prisma: db }))

import { loadSlimStockReturnPayloads } from "@/lib/grn-slim-payload"

describe("loadSlimStockReturnPayloads", () => {
  beforeEach(() => {
    db.$queryRaw.mockReset()
  })

  it("skips the query when there are no stock returns", async () => {
    await expect(loadSlimStockReturnPayloads("GrnSupplierStockReturn", "c1", [])).resolves.toEqual([])
    expect(db.$queryRaw).not.toHaveBeenCalled()
  })
})
