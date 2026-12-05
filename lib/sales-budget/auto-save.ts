import "server-only";

import { prisma } from "@/lib/prisma";
import { budgetTargetMonth, colomboMonth } from "@/lib/sales-budget/budget-month";
import {
  SALES_BUDGET_AUTO_SAVE_LABEL,
  saveSalesBudget,
} from "@/lib/sales-budget/saved-budget";

/**
 * Month-end auto-save. A budget can only be saved during the month before it, so a month nobody
 * saved would never reach Saved Budgets. On the last day of each Colombo month this saves next
 * month's budget for every company that has none yet: the full calculated budget, no edits, the
 * same as a Save click with nothing changed. A month someone already saved is left untouched.
 */

/** True on the last day of the Colombo month (tomorrow, same time, is a new month). */
export function isLastDayOfColomboMonth(now: Date = new Date()): boolean {
  return colomboMonth(new Date(now.getTime() + 24 * 60 * 60 * 1000)) !== colomboMonth(now);
}

export type SalesBudgetAutoSaveResult = {
  targetMonth: string;
  companies: number;
  saved: string[];
  alreadySaved: string[];
  failed: Array<{ companyId: string; error: string }>;
};

export async function autoSaveMissingSalesBudgets(
  now: Date = new Date(),
): Promise<SalesBudgetAutoSaveResult> {
  const targetMonth = budgetTargetMonth(now);
  // Same companies the ERP-backed Sales Budget can be built for.
  const companies = await prisma.company.findMany({
    where: { erpnextInstances: { some: {} } },
    select: { id: true },
  });
  const existing = new Set(
    (
      await prisma.salesBudgetSnapshot.findMany({
        where: { targetMonth, companyId: { in: companies.map((c) => c.id) } },
        select: { companyId: true },
      })
    ).map((s) => s.companyId),
  );

  const result: SalesBudgetAutoSaveResult = {
    targetMonth,
    companies: companies.length,
    saved: [],
    alreadySaved: [],
    failed: [],
  };
  for (const { id: companyId } of companies) {
    if (existing.has(companyId)) {
      result.alreadySaved.push(companyId);
      continue;
    }
    try {
      const saved = await saveSalesBudget({
        companyId,
        userId: null,
        userLabel: SALES_BUDGET_AUTO_SAVE_LABEL,
        onlyIfMissing: true,
        targetMonth,
        view: null,
        changes: [],
        prices: "keep",
        targets: "keep",
      });
      // Null: a user saved it while this ran.
      (saved ? result.saved : result.alreadySaved).push(companyId);
    } catch (error) {
      result.failed.push({
        companyId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return result;
}
