import { getLastContactedAt } from "@/lib/customer-insight/contacted";
import { lifetimeTotalsByContactId } from "@/lib/customer-insight/lifetime-totals-batch";
import {
  LOYALTY_OUTREACH_QUEUE_STATUSES,
  pendingLoyaltySuggestion,
} from "@/lib/customer-insight/loyalty-outreach";
import {
  LOYALTY_GOLD_MIN,
  LOYALTY_PLATINUM_MIN,
} from "@/lib/customer-insight/loyalty-tier";
import { getLoyaltyProfileMissingFields } from "@/lib/customer-insight/loyalty-profile-complete";
import { assignedMerchantExactWhere } from "@/lib/customer-insight/assigned-merchant-where";
import { merchantMatchKeysForUser } from "@/lib/customer-insight/ownership";
import { prisma } from "@/lib/prisma";

export type MerchantLoyaltyOutreachItem = {
  contactId: string;
  name: string;
  phoneNumber: string | null;
  lifetimeTotal: number;
  /** Computed Gold/Platinum from spend. */
  suggestedTier: "gold" | "platinum";
  /** new = still Standard; upgrade = assigned Gold, spend now Platinum. */
  suggestionKind: "new" | "upgrade";
  currentAssignedTier: "gold" | "platinum" | null;
  status: string;
  lastContactedAt: string | null;
  /** Empty when profile is complete enough for Responded / loyalty send. */
  missingProfileFields: string[];
};

/**
 * Use cached purchaseTotalValue as a pre-filter to keep lifetimeTotals
 * computation small.
 *
 * Use exact thresholds (no buffer) to avoid subtle lifetimeTotals attribution
 * differences caused by including extra borderline contacts.
 */
const GOLD_MIN_APPROX = LOYALTY_GOLD_MIN;
const PLATINUM_MIN_APPROX = LOYALTY_PLATINUM_MIN;


/**
 * Allocated customers with a pending Gold/Platinum action:
 * - still Standard and spend ≥ Gold, or
 * - assigned Gold and spend ≥ Platinum (upgrade).
 */
export type MerchantLoyaltyOutreachResult = {
  items: MerchantLoyaltyOutreachItem[];
  totalCount: number;
};

export async function fetchMerchantLoyaltyOutreach(input: {
  companyId: string;
  viewer: {
    knownName?: string | null;
    name?: string | null;
    email?: string | null;
    couponCodes?: string[] | null;
    roleNames?: string[];
  };
  take?: number;
}): Promise<MerchantLoyaltyOutreachResult> {
  const labels = merchantMatchKeysForUser(input.viewer);
  if (labels.length === 0) return { items: [], totalCount: 0 };

  const limit = input.take ?? 25;
  const allocatedOr = await assignedMerchantExactWhere(input.companyId, labels);

  const [unassigned, goldAssigned] = await Promise.all([
    prisma.contactMaster.findMany({
      where: {
        companyId: input.companyId,
        loyaltyAssignedTier: null,
        AND: [
          allocatedOr,
          {
            OR: [
              {
                loyaltyOutreachStatus: {
                  in: [...LOYALTY_OUTREACH_QUEUE_STATUSES],
                },
              },
              { loyaltyOutreachStatus: null },
            ],
          },
          // Exact eligibility check happens later after lifetimeTotalsByContactId.
          { purchaseTotalValue: { gte: GOLD_MIN_APPROX } },
        ],
      },
      select: {
        id: true,
        name: true,
        phoneNumber: true,
        email: true,
        gender: true,
        language: true,
        birthMonth: true,
        birthDay: true,
        city: true,
        address: true,
        loyaltyAssignedTier: true,
        loyaltyOutreachStatus: true,
        emails: { select: { email: true } },
        phones: { select: { phoneNumber: true } },
      },
    }),
    prisma.contactMaster.findMany({
      where: {
        companyId: input.companyId,
        loyaltyAssignedTier: "gold",
        ...allocatedOr,
        purchaseTotalValue: { gte: PLATINUM_MIN_APPROX },
      },
      select: {
        id: true,
        name: true,
        phoneNumber: true,
        email: true,
        gender: true,
        language: true,
        birthMonth: true,
        birthDay: true,
        city: true,
        address: true,
        loyaltyAssignedTier: true,
        loyaltyOutreachStatus: true,
        emails: { select: { email: true } },
        phones: { select: { phoneNumber: true } },
      },
    }),
  ]);

  const byId = new Map<string, (typeof unassigned)[number]>();
  for (const row of [...unassigned, ...goldAssigned]) {
    if (!byId.has(row.id)) byId.set(row.id, row);
  }
  const rows = [...byId.values()];
  if (rows.length === 0) return { items: [], totalCount: 0 };

  const lifetimeById = await lifetimeTotalsByContactId(input.companyId, rows);

  const eligible: Array<{
    contactId: string;
    name: string;
    phoneNumber: string | null;
    lifetimeTotal: number;
    suggestedTier: "gold" | "platinum";
    suggestionKind: "new" | "upgrade";
    currentAssignedTier: "gold" | "platinum" | null;
    status: string;
    missingProfileFields: string[];
  }> = [];

  const markEligibleIds: string[] = [];

  for (const c of rows) {
    const lifetimeTotal = lifetimeById.get(c.id) ?? 0;
    const pending = pendingLoyaltySuggestion(c.loyaltyAssignedTier, lifetimeTotal);
    if (!pending) continue;

    let status = c.loyaltyOutreachStatus;
    if (pending.kind === "upgrade" && (status === "assigned" || !status)) {
      status = "eligible";
    } else if (!status || status === "eligible") {
      if (!status && pending.kind === "new") markEligibleIds.push(c.id);
      status = "eligible";
    } else if (
      status !== "contacted" &&
      status !== "responded" &&
      status !== "not_responded"
    ) {
      continue;
    }

    eligible.push({
      contactId: c.id,
      name: c.name,
      phoneNumber: c.phoneNumber,
      lifetimeTotal,
      suggestedTier: pending.suggestedTier,
      suggestionKind: pending.kind,
      currentAssignedTier: pending.currentAssigned,
      status,
      missingProfileFields: getLoyaltyProfileMissingFields({
        name: c.name,
        email: c.email,
        phoneNumber: c.phoneNumber,
        phones: c.phones.map((p) => p.phoneNumber),
        gender: c.gender,
        language: c.language,
        birthMonth: c.birthMonth,
        birthDay: c.birthDay,
        city: c.city,
        address: c.address,
      }),
    });
  }

  eligible.sort((a, b) => b.lifetimeTotal - a.lifetimeTotal);
  const top = eligible.slice(0, limit);

  const now = new Date();
  if (markEligibleIds.length > 0) {
    const toMark = markEligibleIds.filter((id) =>
      top.some((t) => t.contactId === id)
    );
    if (toMark.length > 0) {
      await prisma.contactMaster.updateMany({
        where: {
          id: { in: toMark },
          loyaltyOutreachStatus: null,
          loyaltyEligibleAt: null,
        },
        data: {
          loyaltyOutreachStatus: "eligible",
          loyaltyEligibleAt: now,
          loyaltyOutreachUpdatedAt: now,
        },
      });
      await prisma.contactMaster.updateMany({
        where: {
          id: { in: toMark },
          loyaltyOutreachStatus: null,
          loyaltyEligibleAt: { not: null },
        },
        data: {
          loyaltyOutreachStatus: "eligible",
          loyaltyOutreachUpdatedAt: now,
        },
      });
    }
  }

  const items: MerchantLoyaltyOutreachItem[] = [];
  for (const row of top) {
    const lastContactedAt = await getLastContactedAt({
      companyId: input.companyId,
      contactId: row.contactId,
    });
    items.push({
      ...row,
      lastContactedAt,
    });
  }

  return { items, totalCount: eligible.length };
}
