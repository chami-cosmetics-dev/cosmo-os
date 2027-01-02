import { beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
}))
vi.mock("@/lib/prisma", () => ({ prisma: db }))

import {
  attachSlimWaybillPayloads,
  WAYBILL_HISTORY_KEYS,
} from "@/lib/citypak-waybill-slim-payload"

describe("attachSlimWaybillPayloads", () => {
  beforeEach(() => {
    db.$queryRaw.mockReset()
  })

  it("replaces each waybill payload with the slim SQL row", async () => {
    db.$queryRaw.mockResolvedValue([
      { id: "wb1", payload: { historyArchived: true, manual: false } },
    ])
    const rows = [
      { id: "wb1", rawPayload: { huge: true } },
      { id: "wb2", rawPayload: { huge: true } },
    ]
    await attachSlimWaybillPayloads(rows, WAYBILL_HISTORY_KEYS)
    expect(rows[0]?.rawPayload).toEqual({ historyArchived: true, manual: false })
    expect(rows[1]?.rawPayload).toBeNull()
    expect(db.$queryRaw).toHaveBeenCalledTimes(1)
  })

  it("skips the query when there are no waybills", async () => {
    await attachSlimWaybillPayloads([], WAYBILL_HISTORY_KEYS)
    expect(db.$queryRaw).not.toHaveBeenCalled()
  })
})
