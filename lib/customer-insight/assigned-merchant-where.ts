import { cache } from "react";
import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";

const NO_ASSIGNED_MERCHANT_MATCH = "__no_assigned_merchant_match__";

const loadStoredAssignedMerchantLabels = cache(async (companyId: string) => {
  const rows = await prisma.$queryRaw<Array<{ assignedMerchant: string | null }>>`
    SELECT DISTINCT "assignedMerchant"
    FROM "ContactMaster"
    WHERE "companyId" = ${companyId}
      AND "assignedMerchant" IS NOT NULL
  `;
  return rows
    .map((row) => row.assignedMerchant)
    .filter((label): label is string => Boolean(label && label.trim()));
});

/** Keep every stored casing. Prod has Ridmi/ridmi, Sachini/sachini, Nirukshi/nirukshi. */
export function matchStoredAssignedMerchantLabels(
  stored: string[],
  wanted: string[],
): string[] {
  const keys = new Set(
    wanted.map((label) => label.trim().toLowerCase()).filter(Boolean),
  );
  if (keys.size === 0) return [];

  const matched: string[] = [];
  const seen = new Set<string>();
  for (const label of stored) {
    if (!keys.has(label.toLowerCase()) || seen.has(label)) continue;
    seen.add(label);
    matched.push(label);
  }
  return matched;
}

export async function resolveStoredAssignedMerchantLabels(
  companyId: string,
  wanted: string[],
): Promise<string[]> {
  const stored = await loadStoredAssignedMerchantLabels(companyId);
  return matchStoredAssignedMerchantLabels(stored, wanted);
}

/** Exact stored labels so ContactMaster_companyId_assignedMerchant_idx can be used. */
export async function assignedMerchantExactWhere(
  companyId: string,
  wanted: string[],
): Promise<Prisma.ContactMasterWhereInput> {
  const matched = await resolveStoredAssignedMerchantLabels(companyId, wanted);
  if (matched.length === 0) {
    return { assignedMerchant: NO_ASSIGNED_MERCHANT_MATCH };
  }
  if (matched.length === 1) {
    return { assignedMerchant: matched[0] };
  }
  return { assignedMerchant: { in: matched } };
}
