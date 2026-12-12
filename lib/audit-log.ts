import { randomUUID } from "crypto";

import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";

export const AUDIT_LOG_MODULES = ["reports", "users", "roles", "orders", "contacts", "settings", "staff", "complaints", "academy", "products", "purchasing", "store-allocation", "material-transfer", "customer-insight", "merchant-dashboard", "consultation-insights", "shop-stock-locations"] as const;

export const AUDIT_LOG_ACTIONS = [
  "download",
  "invite_created",
  "invite_resent",
  "invite_cancelled",
  "user_deleted",
  "user_roles_updated",
  "user_company_assigned",
  "role_created",
  "role_updated",
  "role_deleted",
  "manual_order_created",
  "merchant_review_saved",
  "merchant_review_bulk_follow_up",
  "abandoned_order_follow_up_saved",
  "stock_request_updated",
  "stock_request_created",
  "returned_order_recorded",
  "returned_order_updated",
  "returned_order_solved",
  "returned_order_rearranged",
  "returned_order_cancel_requested",
  "returned_order_cancel_approved",
  "returned_order_cancel_rejected",
  "exchange_created",
  "exchange_updated",
  "exchange_solved",
  "fulfillment_updated",
  "order_cancelled",
  "order_replace_link_updated",
  "order_cancel_requested",
  "order_cancel_approved",
  "order_cancel_rejected",
  "order_payment_rejected",
  "order_payment_rejection_erp_cancel_failed",
  "payment_reverted_to_unpaid",
  "remark_created",
  "remark_updated",
  "remark_deleted",
  "contact_created",
  "contact_imported",
  "contact_follow_up_contacted",
  "contact_auto_created",
  "contact_auto_enriched",
  "contact_auto_sync_conflict",
  "contact_backfill_run",
  "contact_email_cleared",
  "contact_allocation_imported",
  "setting_created",
  "setting_updated",
  "setting_deleted",
  "staff_updated",
  "staff_resigned",
  "complaint_created",
  "complaint_updated",
  "academy_explanation_created",
  "academy_explanation_deleted",
  "storage_file_uploaded",
  "storage_file_deleted",
  "discontinue_continued",
  "material_transfer_submitted",
  "material_transfer_received",
  "material_transfer_confirmed",
  "contact_merged",
  "insight_contacted",
  "loyalty_responded",
  "loyalty_assigned",
  "loyalty_manual_assigned",
  "loyalty_push_retry",
  "merchant_loyalty_contacted",
  "call_queue_assign",
  "gift_voucher_group_created",
  "gift_voucher_group_updated",
  "gift_voucher_code_used",
  "consultation_created",
  "consultation_review_updated",
  "consultation_deleted",
  "rop_imported",
  "rop_updated",
  "rop_assist_updated",
  "shop_stock_location_created",
  "shop_stock_location_updated",
  "shop_stock_location_activated",
  "shop_stock_location_deactivated",
  "shop_stock_locations_reordered",
  "shop_stock_exclusion_added",
  "shop_stock_exclusion_removed",
] as const;

export type AuditLogModule = (typeof AUDIT_LOG_MODULES)[number];
export type AuditLogAction = (typeof AUDIT_LOG_ACTIONS)[number];

export const AUDIT_LOG_ACTION_GROUPS = [
  {
    key: "contacts",
    label: "Contacts",
    actions: [
      "contact_created",
      "contact_imported",
      "contact_follow_up_contacted",
      "contact_auto_created",
      "contact_auto_enriched",
      "contact_auto_sync_conflict",
      "contact_backfill_run",
      "contact_email_cleared",
      "contact_allocation_imported",
    ],
  },
  {
    key: "orders",
    label: "Orders",
    actions: [
      "manual_order_created",
      "merchant_review_saved",
      "merchant_review_bulk_follow_up",
      "abandoned_order_follow_up_saved",
      "stock_request_updated",
  "stock_request_created",
      "returned_order_recorded",
      "returned_order_updated",
      "returned_order_solved",
      "returned_order_rearranged",
      "exchange_created",
      "exchange_updated",
      "exchange_solved",
      "fulfillment_updated",
      "order_cancelled",
      "order_replace_link_updated",
      "order_payment_rejected",
      "order_payment_rejection_erp_cancel_failed",
      "remark_created",
      "remark_updated",
      "remark_deleted",
    ],
  },
  {
    key: "users",
    label: "Users",
    actions: [
      "invite_created",
      "invite_resent",
      "invite_cancelled",
      "user_deleted",
      "user_roles_updated",
    ],
  },
  {
    key: "roles",
    label: "Roles",
    actions: ["role_created", "role_updated", "role_deleted"],
  },
  {
    key: "settings",
    label: "Settings",
    actions: ["setting_created", "setting_updated", "setting_deleted"],
  },
  {
    key: "staff",
    label: "Staff",
    actions: ["staff_updated", "staff_resigned"],
  },
  {
    key: "complaints",
    label: "Complaints",
    actions: ["complaint_created", "complaint_updated"],
  },
  {
    key: "reports",
    label: "Reports",
    actions: ["download"],
  },
  {
    key: "academy",
    label: "Academy",
    actions: ["academy_explanation_created", "academy_explanation_deleted"],
  },
  {
    key: "products",
    label: "Products",
    actions: [
      "storage_file_uploaded",
      "storage_file_deleted",
      "gift_voucher_group_created",
      "gift_voucher_group_updated",
      "gift_voucher_code_used",
    ],
  },
  {
    key: "material-transfer",
    label: "Material transfer",
    actions: ["material_transfer_submitted", "material_transfer_received", "material_transfer_confirmed"],
  },
  {
    key: "customer-insight",
    label: "Customer Insight",
    actions: [
      "contact_merged",
      "insight_contacted",
      "loyalty_responded",
      "loyalty_assigned",
      "loyalty_manual_assigned",
      "loyalty_push_retry",
      "call_queue_assign",
    ],
  },
  {
    key: "merchant-dashboard",
    label: "Merchant Dashboard",
    actions: ["merchant_loyalty_contacted"],
  },
  {
    key: "consultation-insights",
    label: "Consultation Insights",
    actions: ["consultation_created", "consultation_review_updated", "consultation_deleted"],
  },
  {
    key: "purchasing",
    label: "Purchasing",
    actions: ["rop_imported", "rop_updated", "rop_assist_updated"],
  },
  {
    key: "shop-stock-locations",
    label: "Shop Stock Status locations",
    actions: [
      "shop_stock_location_created",
      "shop_stock_location_updated",
      "shop_stock_location_activated",
      "shop_stock_location_deactivated",
      "shop_stock_locations_reordered",
      "shop_stock_exclusion_added",
      "shop_stock_exclusion_removed",
    ],
  },
] as const;

export const AUDIT_LOG_ACTION_GROUP_PREFIX = "group:";

export function getAuditLogActionGroupActions(key: string | undefined) {
  const group = AUDIT_LOG_ACTION_GROUPS.find((item) => item.key === key);
  return group?.actions ?? null;
}

export type AuditLogEntry = {
  id: string;
  module: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  summary: string;
  actorUserId: string | null;
  actorUserName: string | null;
  actorUserEmail: string | null;
  beforeData: unknown;
  afterData: unknown;
  metadata: unknown;
  createdAt: string;
};

export const DEFAULT_AUDIT_EXCLUDED_ACTIONS = [
  "contact_auto_created",
  "contact_auto_enriched",
] as const;

type AuditLogWriteInput = {
  companyId?: string | null;
  actorUserId?: string | null;
  module: AuditLogModule;
  action: AuditLogAction;
  entityType?: string | null;
  entityId?: string | null;
  summary: string;
  beforeData?: unknown;
  afterData?: unknown;
  metadata?: unknown;
};

type AuditLogQueryInput = {
  companyId?: string | null;
  module?: string;
  action?: string;
  actions?: readonly string[];
  query?: string;
  excludeActions?: readonly string[];
  limit?: number;
  offset?: number;
};

const MASKED_KEY_PATTERN = /password|secret|token/i;

function isKnownMissingAuditTableError(error: unknown) {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      ["P2021", "P2022"].includes((error as { code?: string }).code ?? "")
  );
}

function sanitizeAuditValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value ?? null;
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditValue(item));
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(([key, entryValue]) => [
      key,
      MASKED_KEY_PATTERN.test(key) ? "[REDACTED]" : sanitizeAuditValue(entryValue),
    ]);

    return Object.fromEntries(entries);
  }

  return value;
}

function toJsonbValue(value: unknown) {
  if (value === undefined) {
    return null;
  }

  return JSON.stringify(sanitizeAuditValue(value));
}

/**
 * Deleting a user unlinks their history entries (actorUserId becomes null), so their name is saved
 * on those entries first. Call before the delete; entries without a name show as "System".
 */
export async function keepActorNameOnAuditLogs(userId: string) {
  try {
    await prisma.$executeRaw(
      Prisma.sql`
        UPDATE "AuditLog" a
        SET "metadata" =
          CASE WHEN jsonb_typeof(a."metadata") = 'object' THEN a."metadata" ELSE '{}'::jsonb END
          || jsonb_build_object('actorName', COALESCE(u."knownName", u."name", u."email"))
        FROM "User" u
        WHERE u."id" = ${userId} AND a."actorUserId" = u."id"
      `
    );
  } catch (error) {
    if (!isKnownMissingAuditTableError(error)) throw error;
  }
}

export async function writeAuditLog(input: AuditLogWriteInput) {
  try {
    await prisma.$executeRaw(
      Prisma.sql`
        INSERT INTO "AuditLog" (
          "id",
          "companyId",
          "actorUserId",
          "module",
          "action",
          "entityType",
          "entityId",
          "summary",
          "beforeData",
          "afterData",
          "metadata",
          "createdAt"
        )
        VALUES (
          ${randomUUID()},
          ${input.companyId ?? null},
          ${input.actorUserId ?? null},
          ${input.module},
          ${input.action},
          ${input.entityType ?? null},
          ${input.entityId ?? null},
          ${input.summary},
          ${toJsonbValue(input.beforeData)}::jsonb,
          ${toJsonbValue(input.afterData)}::jsonb,
          ${toJsonbValue(input.metadata)}::jsonb,
          NOW()
        )
      `
    );
  } catch (error) {
    if (!isKnownMissingAuditTableError(error)) {
      console.error("Failed to write audit log:", error);
    }
  }
}

export async function fetchAuditLogs(input: AuditLogQueryInput) {
  const safeLimit = Number.isFinite(input.limit) ? Math.max(1, Math.min(input.limit ?? 50, 100)) : 50;
  const safeOffset = Number.isFinite(input.offset)
    ? Math.max(0, input.offset ?? 0)
    : 0;
  const queryLike = input.query?.trim() ? `%${input.query.trim()}%` : null;
  const includedActions = input.actions ?? [];
  const excludedActions = input.excludeActions ?? [];

  try {
    const rows = await prisma.$queryRaw<Array<{
      id: string;
      module: string;
      action: string;
      entityType: string | null;
      entityId: string | null;
      summary: string;
      actorUserId: string | null;
      actorUserName: string | null;
      actorUserEmail: string | null;
      beforeData: unknown;
      afterData: unknown;
      metadata: unknown;
      createdAt: Date;
    }>>(
      Prisma.sql`
        SELECT
          a."id",
          a."module",
          a."action",
          a."entityType",
          a."entityId",
          a."summary",
          a."actorUserId",
          COALESCE(u."name", a."metadata"->>'actorName') AS "actorUserName",
          u."email" AS "actorUserEmail",
          a."beforeData",
          a."afterData",
          a."metadata",
          a."createdAt"
        FROM "AuditLog" a
        LEFT JOIN "User" u ON u."id" = a."actorUserId"
        WHERE (${input.companyId ?? null}::text IS NULL OR a."companyId" = ${input.companyId ?? null})
          AND (${input.module ?? null}::text IS NULL OR a."module" = ${input.module ?? null})
          AND (${input.action ?? null}::text IS NULL OR a."action" = ${input.action ?? null})
          AND (
            ${includedActions.length === 0}::boolean
            OR a."action" IN (${Prisma.join(includedActions.length ? includedActions : ["__none__"])})
          )
          AND (
            ${excludedActions.length === 0}::boolean
            OR a."action" NOT IN (${Prisma.join(excludedActions.length ? excludedActions : ["__none__"])})
          )
          AND (
            ${queryLike}::text IS NULL
            OR COALESCE(u."name", a."metadata"->>'actorName', '') ILIKE ${queryLike}
            OR COALESCE(u."email", '') ILIKE ${queryLike}
            OR a."summary" ILIKE ${queryLike}
            OR COALESCE(a."entityId", '') ILIKE ${queryLike}
        )
        ORDER BY a."createdAt" DESC
        LIMIT ${safeLimit}
        OFFSET ${safeOffset}
      `
    );

    return rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
    })) satisfies AuditLogEntry[];
  } catch (error) {
    if (!isKnownMissingAuditTableError(error)) {
      console.error("Failed to read audit logs:", error);
    }
    return [] satisfies AuditLogEntry[];
  }
}

export async function countAuditLogs(input: Omit<AuditLogQueryInput, "limit" | "offset">) {
  const queryLike = input.query?.trim() ? `%${input.query.trim()}%` : null;
  const includedActions = input.actions ?? [];
  const excludedActions = input.excludeActions ?? [];

  try {
    const rows = await prisma.$queryRaw<Array<{ count: bigint }>>(
      Prisma.sql`
        SELECT COUNT(*)::bigint AS "count"
        FROM "AuditLog" a
        LEFT JOIN "User" u ON u."id" = a."actorUserId"
        WHERE (${input.companyId ?? null}::text IS NULL OR a."companyId" = ${input.companyId ?? null})
          AND (${input.module ?? null}::text IS NULL OR a."module" = ${input.module ?? null})
          AND (${input.action ?? null}::text IS NULL OR a."action" = ${input.action ?? null})
          AND (
            ${includedActions.length === 0}::boolean
            OR a."action" IN (${Prisma.join(includedActions.length ? includedActions : ["__none__"])})
          )
          AND (
            ${excludedActions.length === 0}::boolean
            OR a."action" NOT IN (${Prisma.join(excludedActions.length ? excludedActions : ["__none__"])})
          )
          AND (
            ${queryLike}::text IS NULL
            OR COALESCE(u."name", a."metadata"->>'actorName', '') ILIKE ${queryLike}
            OR COALESCE(u."email", '') ILIKE ${queryLike}
            OR a."summary" ILIKE ${queryLike}
            OR COALESCE(a."entityId", '') ILIKE ${queryLike}
          )
      `
    );

    return Number(rows[0]?.count ?? 0);
  } catch (error) {
    if (!isKnownMissingAuditTableError(error)) {
      console.error("Failed to count audit logs:", error);
    }
    return 0;
  }
}

