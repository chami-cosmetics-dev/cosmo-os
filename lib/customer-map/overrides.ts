/**
 * Customers placed by hand: their records have no address and are not to be edited.
 * Keyed by a SHA-256 of the last 9 phone digits, so no number sits in the code.
 */

import { createHash } from "node:crypto";

const PLACED_BY_HAND = new Map([
  ["dc9c59e60112533e1764dd9f2dc43204ede2f2471d5c691830ce8b811edaa995", { district: "Kalutara", city: "Panadura" }],
]);

export function placedByHand(phone: string | null | undefined) {
  const tail = (phone ?? "").replace(/\D/g, "").slice(-9);
  if (tail.length !== 9) return null;
  return PLACED_BY_HAND.get(createHash("sha256").update(tail).digest("hex")) ?? null;
}
