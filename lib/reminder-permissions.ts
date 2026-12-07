/** Explicit RBAC keys for reminder bubbles (Roles UI — must be ticked manually). */
export const REMINDER_BUBBLE_PERMISSIONS = [
  {
    key: "reminders.erp_sync_warning",
    category: "erp_sync_warning" as const,
  },
  {
    key: "reminders.finance_approval",
    category: "finance_approval" as const,
  },
  {
    key: "reminders.merchant_payment_approval",
    category: "merchant_payment_approval" as const,
  },
  {
    key: "reminders.merchant_dispatch_pending",
    category: "merchant_dispatch_pending" as const,
  },
  {
    key: "reminders.add_samples",
    category: "add_samples" as const,
  },
  {
    key: "reminders.print",
    category: "print" as const,
  },
  {
    key: "reminders.ready_dispatch",
    category: "ready_dispatch" as const,
  },
  {
    key: "reminders.rearrange_dispatch",
    category: "rearrange_dispatch" as const,
  },
  {
    key: "reminders.delivery_pending",
    category: "delivery_pending" as const,
  },
  {
    key: "reminders.invoice_complete",
    category: "invoice_complete" as const,
  },
  {
    key: "reminders.return_action",
    category: "return_action" as const,
  },
  {
    key: "reminders.purchasing_rop_threshold",
    category: "purchasing_rop_threshold" as const,
  },
  {
    key: "reminders.stock_request_restocked",
    category: "stock_request_restocked" as const,
  },
  {
    key: "reminders.item_creation",
    category: "item_creation" as const,
  },
  {
    key: "reminders.citypak_delivery_failed",
    category: "citypak_delivery_failed" as const,
  },
  {
    key: "reminders.discontinued_pending",
    category: "discontinued_pending" as const,
  },
  {
    key: "reminders.discontinued_shopify_draft",
    category: "discontinued_shopify_draft" as const,
  },
  {
    key: "reminders.grn_storage_cleanup",
    category: "grn_storage_cleanup" as const,
  },
] as const;

export type ReminderBubbleCategory =
  (typeof REMINDER_BUBBLE_PERMISSIONS)[number]["category"];

export type ReminderBubblePermissionKey =
  (typeof REMINDER_BUBBLE_PERMISSIONS)[number]["key"];

export const ALL_REMINDER_BUBBLE_PERMISSION_KEYS: ReminderBubblePermissionKey[] =
  REMINDER_BUBBLE_PERMISSIONS.map((p) => p.key);

const REMINDER_BUBBLE_LABELS: Record<ReminderBubbleCategory, string> = {
  erp_sync_warning: "ERP sync warnings",
  finance_approval: "Finance approvals",
  merchant_payment_approval: "My payment approvals",
  merchant_dispatch_pending: "My dispatch pending orders",
  add_samples: "Samples / free issue",
  print: "Print",
  ready_dispatch: "Ready to dispatch",
  rearrange_dispatch: "Rearrange dispatch",
  delivery_pending: "Delivery pending",
  invoice_complete: "Invoice complete",
  return_action: "Returned orders",
  purchasing_rop_threshold: "Purchasing ROP threshold",
  stock_request_restocked: "Wishlist items back in stock",
  item_creation: "Item creation workflow",
  citypak_delivery_failed: "City Pack Overdue (5+ days)",
  discontinued_pending: "Discontinued Items pending (+ bell notification)",
  discontinued_shopify_draft: "Discontinued Items for Shopify draft (+ bell notification)",
  grn_storage_cleanup: "GRN Storage cleanup",
};

export function buildReminderBubblePermissionDescription(
  category: ReminderBubbleCategory,
): string {
  const label = REMINDER_BUBBLE_LABELS[category];
  return `Show ${label} reminder bubble (must be granted explicitly)`;
}

export function reminderPermissionForCategory(
  category: ReminderBubbleCategory,
): ReminderBubblePermissionKey {
  return `reminders.${category}` as ReminderBubblePermissionKey;
}
