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
  it("allocates all 33 units when online ROP gaps total only 28", () => {
    expect(allocateByRopCoverage(33, [
      { key: "online1", rop: 18, stock: 0, warehouseType: "ONLINE", priority: 1 },
      { key: "online2", rop: 10, stock: 0, warehouseType: "ONLINE", priority: 2 },
    ])).toEqual([{ key: "online1", qty: 21 }, { key: "online2", qty: 12 }]);
  });
  it("splits excess above combined gaps equally between online and outlets", () => {
    expect(allocateByRopCoverage(12, [
      { key: "online", rop: 3, stock: 2, warehouseType: "ONLINE", priority: 1 },
      { key: "outlet-low", rop: 3, stock: 1, warehouseType: "OUTLET" },
      { key: "outlet-high", rop: 3, stock: 2, warehouseType: "OUTLET" },
    ])).toEqual([
      { key: "online", qty: 5 },
      { key: "outlet-low", qty: 4 },
      { key: "outlet-high", qty: 3 },
    ]);
  });
  it("cycles online surplus one unit at a time in priority order", () => {
    expect(allocateByRopCoverage(11, [
      { key: "second", rop: 0, stock: 1, warehouseType: "ONLINE", priority: 2 },
      { key: "first", rop: 0, stock: 1, warehouseType: "ONLINE", priority: 1 },
      { key: "third", rop: 0, stock: 1, warehouseType: "ONLINE", priority: 3 },
    ])).toEqual([{ key: "second", qty: 4 }, { key: "first", qty: 4 }, { key: "third", qty: 3 }]);
  });
  it("allocates all units to a selected warehouse before types are configured", () => {
    expect(allocateByRopCoverage(10, [{ key: "unset", rop: 10, stock: 0, priority: 1 }])).toEqual([{ key: "unset", qty: 10 }]);
  });
  it("skips empty zero-ROP warehouses in normal and surplus allocation", () => {
    expect(allocateByRopCoverage(12, [
      { key: "empty-online", rop: 0, stock: 0, warehouseType: "ONLINE", priority: 1 },
      { key: "empty-outlet", rop: 0, stock: 0, warehouseType: "OUTLET" },
      { key: "stocked", rop: 0, stock: 2, warehouseType: "OUTLET" },
    ])).toEqual([{ key: "empty-online", qty: 0 }, { key: "empty-outlet", qty: 0 }, { key: "stocked", qty: 12 }]);
  });
  it("auto allocates when every selected warehouse has zero ROP and stock", () => {
    expect(allocateByRopCoverage(10, [
      { key: "online", rop: 0, stock: 0, warehouseType: "ONLINE" },
      { key: "outlet", rop: 0, stock: 0, warehouseType: "OUTLET" },
    ])).toEqual([{ key: "online", qty: 5 }, { key: "outlet", qty: 5 }]);
  });
  it("auto allocates all-zero warehouses even before types are configured", () => {
    expect(allocateByRopCoverage(5, [
      { key: "first", rop: 0, stock: 0 },
      { key: "second", rop: 0, stock: 0 },
    ])).toEqual([{ key: "first", qty: 3 }, { key: "second", qty: 2 }]);
  });
});
