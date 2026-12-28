import { beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({
  contactMaster: { findMany: vi.fn() },
  contactPhone: { findMany: vi.fn() },
}))
vi.mock("@/lib/prisma", () => ({ prisma: db }))

import { findContactMastersByPhones } from "@/lib/contacts/find-by-phones"

describe("findContactMastersByPhones", () => {
  beforeEach(() => {
    db.contactMaster.findMany.mockReset()
    db.contactPhone.findMany.mockReset()
  })

  it("loads primary and alias phones with separate indexed queries", async () => {
    db.contactMaster.findMany
      .mockResolvedValueOnce([{ id: "c1", phoneNumber: "0771111111" }])
      .mockResolvedValueOnce([{ id: "c2", phoneNumber: "0770000000" }])
    db.contactPhone.findMany.mockResolvedValueOnce([{ contactId: "c2" }])

    const rows = await findContactMastersByPhones("company-a", ["0771111111", "0772222222"], {
      phoneNumber: true,
    })

    expect(db.contactMaster.findMany).toHaveBeenNthCalledWith(1, {
      where: { companyId: "company-a", phoneNumber: { in: ["0771111111", "0772222222"] } },
      select: { phoneNumber: true, id: true },
    })
    expect(db.contactPhone.findMany).toHaveBeenCalledWith({
      where: {
        phoneNumber: { in: ["0771111111", "0772222222"] },
        contact: { companyId: "company-a" },
      },
      select: { contactId: true },
    })
    expect(db.contactMaster.findMany).toHaveBeenNthCalledWith(2, {
      where: { companyId: "company-a", id: { in: ["c2"] } },
      select: { phoneNumber: true, id: true },
    })
    expect(rows.map((row) => row.id).sort()).toEqual(["c1", "c2"])
  })

  it("skips the alias contact reload when every alias already matched a primary phone", async () => {
    db.contactMaster.findMany.mockResolvedValueOnce([{ id: "c1", phoneNumber: "0771111111" }])
    db.contactPhone.findMany.mockResolvedValueOnce([{ contactId: "c1" }])

    const rows = await findContactMastersByPhones("company-a", ["0771111111"], {
      phoneNumber: true,
    })

    expect(db.contactMaster.findMany).toHaveBeenCalledTimes(1)
    expect(rows).toEqual([{ id: "c1", phoneNumber: "0771111111" }])
  })
})
