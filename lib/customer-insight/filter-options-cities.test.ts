import { beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({
  contactMaster: { findMany: vi.fn(), update: vi.fn() },
  $queryRaw: vi.fn(),
}))
vi.mock("@/lib/prisma", () => ({ prisma: db }))

import { listInsightCityOptions } from "@/lib/customer-insight/filter-options"

describe("listInsightCityOptions", () => {
  beforeEach(() => {
    db.contactMaster.findMany.mockReset()
    db.contactMaster.update.mockReset()
    db.$queryRaw.mockReset()
    db.contactMaster.findMany.mockResolvedValue([])
  })

  it("loads distinct cities in SQL instead of every contact row", async () => {
    db.$queryRaw.mockResolvedValue([{ city: "Colombo" }, { city: "Kandy" }])

    const options = await listInsightCityOptions("company-a")

    expect(db.contactMaster.findMany).toHaveBeenCalledTimes(1)
    expect(db.$queryRaw).toHaveBeenCalledTimes(1)
    expect(options.map((row) => row.value)).toEqual(["Colombo", "Kandy"])
  })
})
