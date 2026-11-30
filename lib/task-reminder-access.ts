import type { TaskReminderCategory } from "@/lib/task-reminders";
import { hasReminderPermission } from "@/lib/task-reminders";
import {
  reminderPermissionForCategory,
  type ReminderBubbleCategory,
} from "@/lib/reminder-permissions";

export type TaskReminderAudience = "admin" | "finance" | "merchant" | "store";

export type TaskReminderAccessContext = {
  permissionKeys: string[];
  roleNames: string[];
  userId?: string;
};

const OPS_ADMIN_ROLES = new Set(["super_admin", "admin", "manager"]);

const STORE_PERMISSION_PREFIXES = [
  "fulfillment.ready_dispatch.",
  "fulfillment.order_print.",
  "fulfillment.delivery_invoice.",
  "fulfillment.falcon_upload.",
  "fulfillment.waybill_lookup.",
] as const;

const SAMPLE_PERMISSION_KEYS = [
  "fulfillment.sample_free_issue.read",
  "fulfillment.sample_free_issue.manage",
] as const;

function hasStoreFulfillmentAccess(permissionKeys: string[]) {
  return permissionKeys.some((key) =>
    STORE_PERMISSION_PREFIXES.some((prefix) => key.startsWith(prefix)),
  );
}

function hasSampleFulfillmentAccess(permissionKeys: string[]) {
  return SAMPLE_PERMISSION_KEYS.some((key) => permissionKeys.includes(key));
}

function isFinanceRoleName(roleNames: string[]) {
  return roleNames.some(
    (role) => role === "finance" || role === "hod" || role.includes("finance"),
  );
}

function isMerchantRoleName(roleNames: string[]) {
  return roleNames.some(
    (role) => role === "merchant" || role.includes("merchant"),
  );
}

function isStoreRoleName(roleNames: string[]) {
  return roleNames.some(
    (role) =>
      role === "store" ||
      role.includes("store") ||
      role === "warehouse" ||
      role.includes("warehouse"),
  );
}

/**
 * Audience heuristics for merchant sample scoping only.
 * Bubble visibility is driven solely by explicit reminders.* grants.
 */
export function resolveTaskReminderAudiences(
  context: TaskReminderAccessContext,
): Set<TaskReminderAudience> {
  const { roleNames, permissionKeys } = context;

  if (roleNames.some((role) => OPS_ADMIN_ROLES.has(role))) {
    return new Set(["admin"]);
  }

  // Named roles stay exclusive for sample-scoping audience only.
  if (isFinanceRoleName(roleNames)) {
    return new Set(["finance"]);
  }

  if (isMerchantRoleName(roleNames)) {
    return new Set(["merchant"]);
  }

  if (isStoreRoleName(roleNames)) {
    return new Set(["store"]);
  }

  if (
    hasReminderPermission(context, "finance.approvals.manage") ||
    hasReminderPermission(context, "finance.approvals.read") ||
    hasReminderPermission(context, "reminders.finance_approval")
  ) {
    if (!hasStoreFulfillmentAccess(permissionKeys) && !hasSampleFulfillmentAccess(permissionKeys)) {
      return new Set(["finance"]);
    }
  }

  if (hasStoreFulfillmentAccess(permissionKeys)) {
    return new Set(["store"]);
  }

  if (hasSampleFulfillmentAccess(permissionKeys)) {
    return new Set(["merchant"]);
  }

  return new Set();
}

/**
 * Show a bubble whenever the user has an explicit reminders.* grant.
 * Uses permissionKeys directly (not hasReminderPermission) so admin/super_admin
 * also require a manual reminders.* tick.
 */
export function canSeeTaskReminderCategory(
  context: TaskReminderAccessContext,
  category: TaskReminderCategory,
): boolean {
  if (category === "item_creation") {
    return context.permissionKeys.some((key) => key.startsWith("item_creation.")) ||
      context.roleNames.some((role) => role === "admin" || role === "super_admin" || role === "manager");
  }
  if (category === "call_follow_up_mail_failed") {
    // Call Follow-up Mail card users (either permission), but never admin / super admin.
    const isAdmin = context.roleNames.some((role) => role === "admin" || role === "super_admin");
    return (
      !isAdmin &&
      (context.permissionKeys.includes("settings.call_follow_up_mail") ||
        context.permissionKeys.includes("settings.email_templates"))
    );
  }
  if (category === "shop_to_main") {
    return (
      context.roleNames.includes("admin") ||
      context.roleNames.includes("super_admin") ||
      context.permissionKeys.includes("store.material_transfer.write")
    );
  }
  const reminderKey = reminderPermissionForCategory(
    category as ReminderBubbleCategory,
  );
  return context.permissionKeys.includes(reminderKey);
}

const ALL_TASK_REMINDER_CATEGORIES = [
  "erp_sync_warning",
  "finance_approval",
  "merchant_payment_approval",
  "merchant_dispatch_pending",
  "add_samples",
  "print",
  "ready_dispatch",
  "rearrange_dispatch",
  "delivery_pending",
  "invoice_complete",
  "return_action",
  "purchasing_rop_threshold",
  "stock_request_restocked",
  "item_creation",
  "grn_storage_cleanup",
  "shop_to_main",
  "citypak_delivery_failed",
  "discontinued_pending",
  "discontinued_shopify_draft",
  "call_follow_up_mail_failed",
] as const satisfies readonly TaskReminderCategory[];

export function listVisibleTaskReminderCategories(
  context: TaskReminderAccessContext,
): TaskReminderCategory[] {
  return ALL_TASK_REMINDER_CATEGORIES.filter((category) =>
    canSeeTaskReminderCategory(context, category),
  );
}

export function shouldScopeSampleRemindersToMerchant(
  context: TaskReminderAccessContext,
): boolean {
  const audiences = resolveTaskReminderAudiences(context);
  return audiences.has("merchant") && !audiences.has("admin") && !audiences.has("store");
}
