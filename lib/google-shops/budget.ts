import { prisma } from "@/lib/prisma";
import { ShopError } from "./google";

type Counter =
  "textSearchCalls" | "textSearchEssentialsCalls" | "nearbySearchCalls" | "geminiSearchGroundingPrompts";
const limit = 5000;
const currentMonth = () => new Date().toISOString().slice(0, 7);

export async function budget(month = currentMonth()) {
  const row = await prisma.googleShopBudget.findUnique({ where: { month } });
  const remaining = (key: Counter) => Math.max(0, limit - (row?.[key] ?? 0));
  const left = remaining("geminiSearchGroundingPrompts");
  return {
    month,
    textSearchRemaining: remaining("textSearchCalls"),
    nearbySearchRemaining: remaining("nearbySearchCalls"),
    textSearchEssentialsUnlimited: true,
    textSearchEssentialsCalls: row?.textSearchEssentialsCalls ?? 0,
    grounding: { remaining: left, limit, blocked: left === 0 },
  };
}

// Reserve the full scan atomically before making any provider calls.
export async function reserve(key: Counter, count: number) {
  const month = currentMonth();
  await prisma.googleShopBudget.upsert({ where: { month }, create: { month }, update: { month } });
  const condition = key === "textSearchEssentialsCalls" ? {} : { [key]: { lte: limit - count } };
  const result = await prisma.googleShopBudget.updateMany({
    where: { month, ...condition },
    data: { [key]: { increment: count } },
  });
  if (!result.count)
    throw new ShopError("Monthly usage limit reached. Reduce the request or try next month.", 429);
  return async (used: number) => {
    if (used < count)
      await prisma.googleShopBudget.update({
        where: { month },
        data: { [key]: { decrement: count - used } },
      });
  };
}
