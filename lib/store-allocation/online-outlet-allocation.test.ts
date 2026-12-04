import { describe, expect, it } from "vitest";
import { allocateByRopCoverage } from "./allocate";

describe("online and outlet allocation", () => {
  it("splits gaps and fills online in priority order", () => {
    expect(allocateByRopCoverage(20, [
      { key: "online2", rop: 10, stock: 0, warehouseType: "ONLINE", priority: 2 },
      { key: "online1", rop: 10, stock: 5, warehouseType: "ONLINE", priority: 1 },
      { key: "outlet1", rop: 10, stock: 5, warehouseType: "OUTLET" },
    ])).toEqual([{ key: "online2", qty: 10 }, { key: "online1", qty: 5 }, { key: "outlet1", qty: 5 }]);
  });
  it("gives outlet remainder to the lowest stock and allows zeros", () => {
    expect(allocateByRopCoverage(1, [
      { key: "high", rop: 10, stock: 5, warehouseType: "OUTLET" },
      { key: "low", rop: 10, stock: 1, warehouseType: "OUTLET" },
    ])).toEqual([{ key: "high", qty: 0 }, { key: "low", qty: 1 }]);
  });
  it("does not use old priorities without an explicit warehouse type", () => {
    expect(allocateByRopCoverage(10, [{ key: "unset", rop: 10, stock: 0, priority: 1 }])).toEqual([{ key: "unset", qty: 0 }]);
  });
});
