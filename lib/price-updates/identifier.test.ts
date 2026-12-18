import { expect, it } from "vitest";
import { priceUpdateId } from "./identifier";
it("formats permanent request numbers without truncating or reusing digits", () => {
  expect(priceUpdateId(1)).toBe("PU-000001");
  expect(priceUpdateId(123)).toBe("PU-000123");
  expect(priceUpdateId(1000000)).toBe("PU-1000000");
});
