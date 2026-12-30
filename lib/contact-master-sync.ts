import type { ShopifyOrderWebhookPayload } from "@/lib/validation/shopify-order";

import { writeAuditLog } from "@/lib/audit-log";
import { isSharedMerchantEmail } from "@/lib/adapt-import/shared-emails";
import {
  ensureSecondaryContactIdentifiers,
  findMatchingContacts,
  normalizeContactEmail,
  normalizeContactPhone,
} from "@/lib/contact-identifiers";
import { shouldPreferIncomingContactName } from "@/lib/contact-master-name";
import {
  WHOLESALE_ASSIGNED_MERCHANT,
  WHOLESALE_DISPLAY_LABEL,
} from "@/lib/contacts/staff-sales-allocation";
import { orderUsesWholesaleCoupon } from "@/lib/contacts/wholesale-order-allocation";
import {
  resolveSyncedContactAllocation,
  shopifyUnallocatedMerchantLabel,
} from "@/lib/customer-insight/auto-allocate";
import { buildPhoneLookupVariants } from "@/lib/phone-lookup";
import { prisma } from "@/lib/prisma";
import { LIMITS } from "@/lib/validation";

export type ContactMasterSyncSourceType =
  | "shopify_order"
  | "order_backfill"
  | "manual_order"
  | "erpnext_si"
  | "erp_customer_backfill";

type SyncContactMasterInput = {
  companyId: string;
  sourceLabel: string;
  sourceType?: ContactMasterSyncSourceType;
  /** ContactMaster.source value on create (e.g. erp1 / erp2). Only set when blank. */
  source?: string | null;
  sourceId: string;
  orderNumber?: string | null;
  occurredAt: Date;
  email?: string | null;
  phoneNumber?: string | null;
  name?: string | null;
  recentMerchant?: string | null;
  /**
   * When provided explicitly, `assignedMerchant` auto-allocation uses this MER code.
   * - `assignedMerchantMer === null` means: do not allocate (keep unassigned).
   * - `assignedMerchantMer === undefined` means legacy behavior: allocate using `recentMerchant`.
   */
  assignedMerchantMer?: string | null;
  /** WH-coupon orders move the contact into the WholeSale allocation bucket. */
  wholesaleOrder?: boolean;
  auditBehavior?: "full" | "summary_only";
};

type SyncContactMasterResult =
  | { status: "created"; contactId: string }
  | { status: "enriched"; contactId: string }
  | { status: "unchanged"; contactId: string }
  | { status: "conflict" }
  | { status: "skipped_no_identifier" };

type SyncContactMasterFromOrderInput = {
  companyId: string;
  shopifyOrderId: string;
  orderNumber: string | null;
  orderCreatedAt: Date;
  order: ShopifyOrderWebhookPayload;
  recentMerchant?: string | null;
};

function normalizeEmail(value: string | null | undefined) {
  return normalizeContactEmail(value);
}

function normalizePhone(value: string | null | undefined) {
  return normalizeContactPhone(value);
}

function normalizeName(value: string | null | undefined) {
  const trimmed = value?.trim() ?? "";
  return trimmed ? trimmed.slice(0, LIMITS.name.max) : null;
}

function normalizeMerchant(value: string | null | undefined) {
  const trimmed = value?.trim() ?? "";
  return trimmed ? trimmed.slice(0, LIMITS.name.max) : null;
}

function isBlank(value: string | null | undefined) {
  return !value || !value.trim();
}

/** True when either side is blank, or both resolve to the same phone via lookup variants. */
function phonesCompatible(left: string | null | undefined, right: string | null | undefined) {
  const a = normalizePhone(left);
  const b = normalizePhone(right);
  if (!a || !b) return true;
  const leftVariants = new Set(buildPhoneLookupVariants(a));
  return buildPhoneLookupVariants(b).some((variant) => leftVariants.has(variant));
}

type IdentityContact = {
  id: string;
  name: string;
  email: string | null;
  phoneNumber: string | null;
  recentMerchant: string | null;
  assignedMerchant: string | null;
  lastPurchaseAt: Date | null;
  source: string | null;
};

/**
 * Phone is primary identity. A shared checkout email (staff/store) must not merge
 * different customer phones onto one Contact Master row, and must not conflict when
 * the same phone reorders using that shared email.
 */
function resolveIdentityMatch(
  emailMatch: IdentityContact | null,
  phoneMatch: IdentityContact | null,
  incomingPhone: string | null
): { status: "match"; contact: IdentityContact } | { status: "conflict" } | { status: "none" } {
  if (phoneMatch) {
    return { status: "match", contact: phoneMatch };
  }
  if (emailMatch && phonesCompatible(emailMatch.phoneNumber, incomingPhone)) {
    return { status: "match", contact: emailMatch };
  }
  return { status: "none" };
}

/** Keep shared emails from being copied onto a different phone's contact. */
function emailSafeForContact(
  email: string | null,
  matchedContact: IdentityContact,
  emailMatch: IdentityContact | null,
  emailMatchCount = emailMatch ? 1 : 0
) {
  if (!email || isSharedMerchantEmail(email)) return null;
  if (emailMatchCount > 1) return null;
  if (emailMatch && emailMatch.id !== matchedContact.id) return null;
  return email;
}

function emailForCreate(
  email: string | null,
  emailMatch: IdentityContact | null,
  incomingPhone: string | null,
  emailMatchCount = emailMatch ? 1 : 0
) {
  if (!email || isSharedMerchantEmail(email)) return null;
  // Shared/ambiguous email already on multiple contacts → create phone-only.
  if (emailMatchCount > 1) return null;
  // Shared email already owned by a different phone → create phone-only contact.
  if (emailMatch && !phonesCompatible(emailMatch.phoneNumber, incomingPhone)) {
    return null;
  }
  return email;
}

/**
 * Duplicate emails are common (POS/staff checkout). Only hard-conflict when we
 * cannot safely identify by phone.
 */
function shouldHardConflictOnDuplicates(
  emailMatches: IdentityContact[],
  phoneMatches: IdentityContact[],
  phoneNumber: string | null
) {
  if (phoneMatches.length > 1) return true;
  if (emailMatches.length > 1 && !phoneNumber) return true;
  return false;
}

function pickEmailMatchForIdentity(emailMatches: IdentityContact[], phoneNumber: string | null) {
  if (emailMatches.length === 0) return null;
  if (emailMatches.length === 1) return emailMatches[0] ?? null;
  // Ambiguous shared email: only keep it if one row is phone-compatible.
  if (!phoneNumber) return null;
  return (
    emailMatches.find((contact) => phonesCompatible(contact.phoneNumber, phoneNumber)) ?? null
  );
}

/**
 * Secondary ContactPhone rows can falsely link unrelated numbers onto one contact.
 * Only treat a phone match as identity when the contact's primary phone is blank or compatible.
 */
function pickPhoneMatchForIdentity(phoneMatches: IdentityContact[], phoneNumber: string | null) {
  if (phoneMatches.length === 0) return null;
  if (phoneMatches.length > 1) return null;
  const match = phoneMatches[0] ?? null;
  if (!match) return null;
  if (!phoneNumber) return match;
  if (!match.phoneNumber || phonesCompatible(match.phoneNumber, phoneNumber)) {
    return match;
  }
  return null;
}

/** Sources whose occurredAt is an actual sale. */
const PURCHASE_SOURCE_TYPES: ReadonlySet<ContactMasterSyncSourceType> = new Set([
  "shopify_order",
  "order_backfill",
  "manual_order",
  "erpnext_si",
]);

/**
 * An ERP Customer record is a profile, not a sale. Its `creation` timestamp is the
 * moment the customer was added to ERP, so letting it date a purchase puts a
 * last-purchase date on contacts that have no invoice behind it.
 */
function datesPurchase(sourceType: ContactMasterSyncSourceType | undefined): boolean {
  return sourceType === undefined || PURCHASE_SOURCE_TYPES.has(sourceType);
}

/**
 * lastPurchaseAt is phone-keyed only, and only a purchase may set it. Shared checkout
 * emails must never bump purchase dates on unrelated contacts that happen to share
 * that email.
 */
function canUpdateLastPurchaseAt(input: {
  phoneNumber: string | null;
  phoneMatchedContactId: string | null;
  contactId: string;
  currentLastPurchaseAt: Date | null;
  occurredAt: Date;
  sourceType: ContactMasterSyncSourceType | undefined;
}) {
  if (!datesPurchase(input.sourceType)) return false;
  if (!input.phoneNumber || !input.phoneMatchedContactId) return false;
  if (input.phoneMatchedContactId !== input.contactId) return false;
  return !input.currentLastPurchaseAt || input.occurredAt > input.currentLastPurchaseAt;
}

async function updatePurchaseSnapshotForContacts(input: {
  contactIds: string[];
  occurredAt: Date;
  recentMerchant: string | null;
  assignedMerchantMer?: string | null;
  wholesaleOrder?: boolean;
}) {
  const uniqueIds = [...new Set(input.contactIds)];
  if (uniqueIds.length === 0) return 0;

  const purchaseDateResult = await prisma.contactMaster.updateMany({
    where: {
      id: { in: uniqueIds },
      OR: [
        { lastPurchaseAt: null },
        { lastPurchaseAt: { lt: input.occurredAt } },
      ],
    },
    data: {
      ...(input.recentMerchant ? { recentMerchant: input.recentMerchant } : {}),
      lastPurchaseAt: input.occurredAt,
    },
  });

  // MER allocation can be disabled explicitly by passing assignedMerchantMer === null.
  const allocationValue =
    input.assignedMerchantMer === undefined ? input.recentMerchant : input.assignedMerchantMer;

  let merchantResultCount = 0;
  if (input.recentMerchant) {
    const merchantResult = await prisma.contactMaster.updateMany({
      where: {
        id: { in: uniqueIds },
        recentMerchant: null,
      },
      data: {
        recentMerchant: input.recentMerchant,
      },
    });
    merchantResultCount = merchantResult.count;
  }

  let allocateResultCount = 0;
  if (input.wholesaleOrder) {
    const wholesaleLabel = resolveSyncedContactAllocation({
      assignedMerchant: null,
      purchaseMerchantLabel: null,
      wholesaleOrder: true,
    });
    if (wholesaleLabel) {
      const allocateResult = await prisma.contactMaster.updateMany({
        where: {
          id: { in: uniqueIds },
          OR: [
            { assignedMerchant: null },
            { assignedMerchant: "" },
            {
              assignedMerchant: {
                notIn: [
                  WHOLESALE_ASSIGNED_MERCHANT,
                  WHOLESALE_DISPLAY_LABEL,
                  "WholeSale",
                  "Wholesale",
                ],
              },
            },
          ],
        },
        data: { assignedMerchant: wholesaleLabel },
      });
      allocateResultCount = allocateResult.count;
    }
  } else if (allocationValue) {
    const allocateResult = await prisma.contactMaster.updateMany({
      where: {
        id: { in: uniqueIds },
        OR: [{ assignedMerchant: null }, { assignedMerchant: "" }],
      },
      data: {
        assignedMerchant: allocationValue,
      },
    });
    allocateResultCount = allocateResult.count;
  }

  return purchaseDateResult.count + merchantResultCount + allocateResultCount;
}

function pickBestCustomerName(order: ShopifyOrderWebhookPayload) {
  const shippingName = normalizeName(order.shipping_address?.name);
  if (shippingName) return shippingName;

  const shippingParts = [
    normalizeName(order.shipping_address?.first_name),
    normalizeName(order.shipping_address?.last_name),
  ]
    .filter(Boolean)
    .join(" ")
    .trim();
  if (shippingParts) return shippingParts.slice(0, LIMITS.name.max);

  const customerParts = [
    normalizeName(order.customer?.first_name),
    normalizeName(order.customer?.last_name),
  ]
    .filter(Boolean)
    .join(" ")
    .trim();
  if (customerParts) return customerParts.slice(0, LIMITS.name.max);

  return null;
}

function buildSourceLabel(sourceId: string, orderNumber?: string | null) {
  return orderNumber?.trim() || sourceId;
}

function buildContactSyncLockKey(companyId: string, email: string | null, phoneNumber: string | null) {
  return `contact-sync:${companyId}:${email ?? ""}:${phoneNumber ?? ""}`;
}

function defaultContactName(input: SyncContactMasterInput) {
  const isErp =
    input.sourceType === "erpnext_si" || input.sourceType === "erp_customer_backfill";
  return isErp ? "ERP Contact" : "Shopify Contact";
}

function normalizeSource(value: string | null | undefined) {
  const trimmed = value?.trim() ?? "";
  return trimmed ? trimmed.slice(0, LIMITS.name.max) : null;
}

async function syncContactMasterPrimaryOnly(input: SyncContactMasterInput): Promise<SyncContactMasterResult> {
  const email = normalizeEmail(input.email ?? null);
  const phoneNumber = normalizePhone(input.phoneNumber ?? null);

  if (!email && !phoneNumber) {
    return { status: "skipped_no_identifier" };
  }

  const name = normalizeName(input.name ?? null);
  const recentMerchant = normalizeMerchant(input.recentMerchant);
  const assignedMerchantMer =
    input.assignedMerchantMer === undefined
      ? undefined
      : normalizeMerchant(input.assignedMerchantMer);
  const allocationMerchantLabel =
    input.assignedMerchantMer === undefined ? recentMerchant : assignedMerchantMer ?? null;
  const wholesaleOrder = Boolean(input.wholesaleOrder);
  const source = normalizeSource(input.source);
  const sourceType = input.sourceType ?? "shopify_order";

  const candidates = await prisma.contactMaster.findMany({
    where: {
      companyId: input.companyId,
      OR: [
        ...(email ? [{ email: { equals: email, mode: "insensitive" as const } }] : []),
        ...(phoneNumber ? [{ phoneNumber }] : []),
      ],
    },
    select: {
      id: true,
      name: true,
      email: true,
      phoneNumber: true,
      recentMerchant: true,
      assignedMerchant: true,
      lastPurchaseAt: true,
      source: true,
    },
  });

  const emailMatches = email
    ? candidates.filter((contact) => contact.email?.trim().toLowerCase() === email)
    : [];
  const phoneMatches = phoneNumber
    ? candidates.filter((contact) => contact.phoneNumber?.trim() === phoneNumber)
    : [];

  if (shouldHardConflictOnDuplicates(emailMatches, phoneMatches, phoneNumber)) {
    return { status: "conflict" };
  }

  const emailMatch = pickEmailMatchForIdentity(emailMatches, phoneNumber);
  const phoneMatch = pickPhoneMatchForIdentity(phoneMatches, phoneNumber);

  const identity = resolveIdentityMatch(emailMatch, phoneMatch, phoneNumber);
  if (identity.status === "conflict") {
    return { status: "conflict" };
  }
  const matchedContact = identity.status === "match" ? identity.contact : null;

  if (!matchedContact) {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${buildContactSyncLockKey(input.companyId, email, phoneNumber)}))`;
      const existingCandidates = await tx.contactMaster.findMany({
        where: {
          companyId: input.companyId,
          OR: [
            ...(email ? [{ email: { equals: email, mode: "insensitive" as const } }] : []),
            ...(phoneNumber ? [{ phoneNumber }] : []),
          ],
        },
        select: {
          id: true,
          name: true,
          email: true,
          phoneNumber: true,
          recentMerchant: true,
          assignedMerchant: true,
          lastPurchaseAt: true,
          source: true,
        },
      });
      const recheckedEmailMatches = email
        ? existingCandidates.filter((c) => c.email?.trim().toLowerCase() === email)
        : [];
      const recheckedPhoneMatches = phoneNumber
        ? existingCandidates.filter((c) => c.phoneNumber?.trim() === phoneNumber)
        : [];
      if (shouldHardConflictOnDuplicates(recheckedEmailMatches, recheckedPhoneMatches, phoneNumber)) {
        return { status: "conflict" as const };
      }
      const recheckedEmail = pickEmailMatchForIdentity(recheckedEmailMatches, phoneNumber);
      const recheckedPhone = pickPhoneMatchForIdentity(recheckedPhoneMatches, phoneNumber);
      const recheckedIdentity = resolveIdentityMatch(recheckedEmail, recheckedPhone, phoneNumber);
      if (recheckedIdentity.status === "conflict") {
        return { status: "conflict" as const };
      }
      if (recheckedIdentity.status === "match") {
        return { status: "unchanged" as const, contactId: recheckedIdentity.contact.id };
      }

      const autoAssigned = resolveSyncedContactAllocation({
        assignedMerchant: null,
        purchaseMerchantLabel: allocationMerchantLabel,
        wholesaleOrder,
      });

      const created = await tx.contactMaster.create({
        data: {
          companyId: input.companyId,
          name: name ?? email ?? phoneNumber ?? defaultContactName(input),
          email: emailForCreate(email, recheckedEmail, phoneNumber, recheckedEmailMatches.length),
          phoneNumber,
          recentMerchant,
          ...(autoAssigned ? { assignedMerchant: autoAssigned } : {}),
          // Phone-only, purchase-only: an email-only create, or an ERP customer
          // record, must not invent a purchase date.
          ...(phoneNumber && datesPurchase(input.sourceType)
            ? { lastPurchaseAt: input.occurredAt }
            : {}),
          ...(source ? { source } : {}),
        },
        select: { id: true },
      });
      return { status: "created" as const, contactId: created.id };
    });
    return result;
  }

  const updateData: {
    name?: string;
    email?: string | null;
    phoneNumber?: string;
    recentMerchant?: string;
    assignedMerchant?: string;
    lastPurchaseAt?: Date;
    source?: string;
  } = {};

  const safeEmail = emailSafeForContact(email, matchedContact, emailMatch, emailMatches.length);
  const phoneMatched = Boolean(phoneMatch && phoneMatch.id === matchedContact.id);
  if (
    shouldPreferIncomingContactName({
      existingName: matchedContact.name,
      incomingName: name,
      phoneMatched,
      sourceType,
    })
  ) {
    updateData.name = name!;
  }
  if (matchedContact.email && isSharedMerchantEmail(matchedContact.email)) {
    updateData.email = null;
  } else if (isBlank(matchedContact.email) && safeEmail) {
    updateData.email = safeEmail;
  }
  if (isBlank(matchedContact.phoneNumber) && phoneNumber) updateData.phoneNumber = phoneNumber;
  if (isBlank(matchedContact.recentMerchant) && recentMerchant) updateData.recentMerchant = recentMerchant;
  if (isBlank(matchedContact.source) && source) updateData.source = source;
  if (
    canUpdateLastPurchaseAt({
      phoneNumber,
      phoneMatchedContactId: phoneMatch?.id ?? null,
      contactId: matchedContact.id,
      currentLastPurchaseAt: matchedContact.lastPurchaseAt,
      occurredAt: input.occurredAt,
      sourceType: input.sourceType,
    })
  ) {
    updateData.lastPurchaseAt = input.occurredAt;
  }
  const autoAssigned = resolveSyncedContactAllocation({
    assignedMerchant: matchedContact.assignedMerchant,
    purchaseMerchantLabel: allocationMerchantLabel,
    wholesaleOrder,
  });
  if (autoAssigned) updateData.assignedMerchant = autoAssigned;

  if (Object.keys(updateData).length === 0) {
    return { status: "unchanged", contactId: matchedContact.id };
  }

  const updated = await prisma.contactMaster.update({
    where: { id: matchedContact.id },
    data: updateData,
    select: { id: true },
  });
  return { status: "enriched", contactId: updated.id };
}

export async function syncContactMaster(input: SyncContactMasterInput): Promise<SyncContactMasterResult> {
  const auditBehavior = input.auditBehavior ?? "full";
  const email = normalizeEmail(input.email ?? null);
  const phoneNumber = normalizePhone(input.phoneNumber ?? null);

  if (!email && !phoneNumber) {
    return { status: "skipped_no_identifier" };
  }

  const name = normalizeName(input.name ?? null);
  const recentMerchant = normalizeMerchant(input.recentMerchant);
  const assignedMerchantMer =
    input.assignedMerchantMer === undefined
      ? undefined
      : normalizeMerchant(input.assignedMerchantMer);
  const allocationMerchantLabel =
    input.assignedMerchantMer === undefined ? recentMerchant : assignedMerchantMer ?? null;
  const wholesaleOrder = Boolean(input.wholesaleOrder);
  const source = normalizeSource(input.source);
  const orderLabel = buildSourceLabel(input.sourceId, input.orderNumber);
  const { emailMatches, phoneMatches } = await findMatchingContacts(input.companyId, email, phoneNumber);

  if (shouldHardConflictOnDuplicates(emailMatches, phoneMatches, phoneNumber)) {
    // Phone-only snapshot: never fan-out lastPurchaseAt across shared-email matches,
    // and never from a source that is not a purchase.
    const purchaseSnapshotContactIds = datesPurchase(input.sourceType)
      ? phoneMatches.map((contact) => contact.id)
      : [];
    const purchaseSnapshotUpdatedCount = await updatePurchaseSnapshotForContacts({
      contactIds: purchaseSnapshotContactIds,
      occurredAt: input.occurredAt,
      recentMerchant,
      assignedMerchantMer,
      wholesaleOrder,
    });

    if (auditBehavior === "full") {
      await writeAuditLog({
        companyId: input.companyId,
        module: "contacts",
        action: "contact_auto_sync_conflict",
        entityType: "ContactMaster",
        entityId: null,
        summary: `Skipped contact identity sync for ${input.sourceLabel} ${orderLabel} due to duplicate contact matches`,
        metadata: {
          sourceType: input.sourceType ?? "shopify_order",
          sourceId: input.sourceId,
          orderNumber: input.orderNumber,
          email,
          phoneNumber,
          emailMatchIds: emailMatches.map((contact) => contact.id),
          phoneMatchIds: phoneMatches.map((contact) => contact.id),
          purchaseSnapshotContactIds: [...new Set(purchaseSnapshotContactIds)],
          purchaseSnapshotUpdatedCount,
          reason: "duplicate_matches",
        },
      });
    }
    return { status: "conflict" };
  }

  const emailMatch = pickEmailMatchForIdentity(emailMatches, phoneNumber);
  const phoneMatch = pickPhoneMatchForIdentity(phoneMatches, phoneNumber);

  const identity = resolveIdentityMatch(emailMatch, phoneMatch, phoneNumber);
  if (identity.status === "conflict") {
    return { status: "conflict" };
  }
  const matchedContact = identity.status === "match" ? identity.contact : null;

  if (!matchedContact) {
    const createResult = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${buildContactSyncLockKey(input.companyId, email, phoneNumber)}))`;
      const rechecked = await findMatchingContacts(input.companyId, email, phoneNumber, tx as never);
      if (shouldHardConflictOnDuplicates(rechecked.emailMatches, rechecked.phoneMatches, phoneNumber)) {
        return { status: "conflict" as const };
      }

      const recheckedEmailMatch = pickEmailMatchForIdentity(rechecked.emailMatches, phoneNumber);
      const recheckedPhoneMatch = pickPhoneMatchForIdentity(rechecked.phoneMatches, phoneNumber);
      const recheckedIdentity = resolveIdentityMatch(
        recheckedEmailMatch,
        recheckedPhoneMatch,
        phoneNumber
      );
      if (recheckedIdentity.status === "conflict") {
        return { status: "conflict" as const };
      }
      if (recheckedIdentity.status === "match") {
        return { status: "unchanged" as const, contactId: recheckedIdentity.contact.id };
      }

      const autoAssigned = resolveSyncedContactAllocation({
        assignedMerchant: null,
        purchaseMerchantLabel: allocationMerchantLabel,
        wholesaleOrder,
      });

      const createdEmail = emailForCreate(
        email,
        recheckedEmailMatch,
        phoneNumber,
        rechecked.emailMatches.length
      );
      const created = await tx.contactMaster.create({
        data: {
          companyId: input.companyId,
          name: name ?? createdEmail ?? phoneNumber ?? defaultContactName(input),
          email: createdEmail,
          phoneNumber,
          recentMerchant,
          ...(autoAssigned ? { assignedMerchant: autoAssigned } : {}),
          // Phone-only, purchase-only: an email-only create, or an ERP customer
          // record, must not invent a purchase date.
          ...(phoneNumber && datesPurchase(input.sourceType)
            ? { lastPurchaseAt: input.occurredAt }
            : {}),
          ...(source ? { source } : {}),
        },
        select: {
          id: true,
          name: true,
          email: true,
          phoneNumber: true,
          recentMerchant: true,
          assignedMerchant: true,
          lastPurchaseAt: true,
        },
      });
      return { status: "created" as const, contact: created };
    });

    if (createResult.status === "conflict") {
      return { status: "conflict" };
    }
    if (createResult.status === "unchanged") {
      return { status: "unchanged", contactId: createResult.contactId };
    }

    const created = createResult.contact;

    if (auditBehavior === "full") {
      await writeAuditLog({
        companyId: input.companyId,
        module: "contacts",
        action: "contact_auto_created",
        entityType: "ContactMaster",
        entityId: created.id,
        summary: `Auto-created contact ${created.name} from ${input.sourceLabel} ${orderLabel}`,
        afterData: {
          name: created.name,
          email: created.email,
          phoneNumber: created.phoneNumber,
          recentMerchant: created.recentMerchant,
          assignedMerchant: created.assignedMerchant,
          lastPurchaseAt: created.lastPurchaseAt,
        },
        metadata: {
          sourceType: input.sourceType ?? "shopify_order",
          sourceId: input.sourceId,
          orderNumber: input.orderNumber,
        },
      });
    }
    return { status: "created", contactId: created.id };
  }

  const safeEmail = emailSafeForContact(email, matchedContact, emailMatch, emailMatches.length);
  const safePhone =
    !matchedContact.phoneNumber || phonesCompatible(matchedContact.phoneNumber, phoneNumber)
      ? phoneNumber
      : null;

  await ensureSecondaryContactIdentifiers({
    contactId: matchedContact.id,
    primaryEmail: matchedContact.email,
    primaryPhoneNumber: matchedContact.phoneNumber,
    email: safeEmail,
    phoneNumber: safePhone,
  });

  const updateData: {
    name?: string;
    email?: string | null;
    phoneNumber?: string;
    recentMerchant?: string;
    assignedMerchant?: string;
    lastPurchaseAt?: Date;
    source?: string;
  } = {};

  const phoneMatched = Boolean(phoneMatch && phoneMatch.id === matchedContact.id);
  if (
    shouldPreferIncomingContactName({
      existingName: matchedContact.name,
      incomingName: name,
      phoneMatched,
      sourceType: input.sourceType ?? "shopify_order",
    })
  ) {
    updateData.name = name!;
  }
  if (matchedContact.email && isSharedMerchantEmail(matchedContact.email)) {
    updateData.email = null;
  } else if (isBlank(matchedContact.email) && safeEmail) {
    updateData.email = safeEmail;
  }
  if (isBlank(matchedContact.phoneNumber) && phoneNumber) {
    updateData.phoneNumber = phoneNumber;
  }
  if (isBlank(matchedContact.recentMerchant) && recentMerchant) {
    updateData.recentMerchant = recentMerchant;
  }
  if (isBlank(matchedContact.source) && source) {
    updateData.source = source;
  }
  if (
    canUpdateLastPurchaseAt({
      phoneNumber,
      phoneMatchedContactId: phoneMatch?.id ?? null,
      contactId: matchedContact.id,
      currentLastPurchaseAt: matchedContact.lastPurchaseAt,
      occurredAt: input.occurredAt,
      sourceType: input.sourceType,
    })
  ) {
    updateData.lastPurchaseAt = input.occurredAt;
  }
  const autoAssigned = resolveSyncedContactAllocation({
    assignedMerchant: matchedContact.assignedMerchant,
    purchaseMerchantLabel: allocationMerchantLabel,
    wholesaleOrder,
  });
  if (autoAssigned) {
    updateData.assignedMerchant = autoAssigned;
  }

  if (Object.keys(updateData).length === 0) {
    return { status: "unchanged", contactId: matchedContact.id };
  }

  const updated = await prisma.contactMaster.update({
    where: { id: matchedContact.id },
    data: updateData,
    select: {
      id: true,
      name: true,
      email: true,
      phoneNumber: true,
      recentMerchant: true,
      lastPurchaseAt: true,
    },
  });

  if (auditBehavior === "full") {
    await writeAuditLog({
      companyId: input.companyId,
      module: "contacts",
      action: "contact_auto_enriched",
      entityType: "ContactMaster",
      entityId: updated.id,
      summary: `Auto-enriched contact ${updated.name} from ${input.sourceLabel} ${orderLabel}`,
      beforeData: {
        name: matchedContact.name,
        email: matchedContact.email,
        phoneNumber: matchedContact.phoneNumber,
        recentMerchant: matchedContact.recentMerchant,
        lastPurchaseAt: matchedContact.lastPurchaseAt,
      },
      afterData: {
        name: updated.name,
        email: updated.email,
        phoneNumber: updated.phoneNumber,
        recentMerchant: updated.recentMerchant,
        lastPurchaseAt: updated.lastPurchaseAt,
      },
      metadata: {
        sourceType: input.sourceType ?? "shopify_order",
        sourceId: input.sourceId,
        orderNumber: input.orderNumber,
        updatedFields: Object.keys(updateData),
      },
    });
  }
  return { status: "enriched", contactId: updated.id };
}

export async function syncContactMasterFromShopifyOrder(input: SyncContactMasterFromOrderInput) {
  const recentMerchant = input.recentMerchant ?? null;
  const syncInput: SyncContactMasterInput = {
    companyId: input.companyId,
    sourceLabel: "Shopify order",
    sourceType: "shopify_order",
    sourceId: input.shopifyOrderId,
    orderNumber: input.orderNumber,
    occurredAt: input.orderCreatedAt,
    email: input.order.contact_email ?? input.order.email ?? input.order.customer?.email ?? null,
    phoneNumber: input.order.phone ?? input.order.customer?.phone ?? null,
    name: pickBestCustomerName(input.order),
    recentMerchant,
    assignedMerchantMer: shopifyUnallocatedMerchantLabel(recentMerchant),
    wholesaleOrder: orderUsesWholesaleCoupon({
      sourceName: "web",
      discountCodes: input.order.discount_codes,
      rawPayload: input.order,
    }),
    auditBehavior: "full",
  };

  try {
    return await syncContactMaster(syncInput);
  } catch (error) {
    console.error("[contact sync] Shopify primary sync fallback triggered:", error);
    return syncContactMasterPrimaryOnly(syncInput);
  }
}

export async function syncContactMasterSafely(input: SyncContactMasterInput) {
  try {
    return await syncContactMaster(input);
  } catch (error) {
    console.error("[contact sync] Primary sync fallback triggered:", error);
    return syncContactMasterPrimaryOnly(input);
  }
}

export type { SyncContactMasterInput, SyncContactMasterResult };
