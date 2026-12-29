import "server-only";
import { cache } from "react";
import { auth0 } from "@/lib/auth0";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { isDatabaseUnavailableError } from "@/lib/dbObservability";
import { DASHBOARD_DATE_TYPE_PERMISSIONS } from "@/lib/dashboard-date-type-permissions";
import { createPerfLogger } from "@/lib/perf";
import { prisma } from "@/lib/prisma";
import { REPORT_DUMP_PERMISSIONS } from "@/lib/report-permissions";
import {
  buildReminderBubblePermissionDescription,
  REMINDER_BUBBLE_PERMISSIONS,
} from "@/lib/reminder-permissions";

const DEFAULT_PERMISSIONS = [
  ...(!isVaultOsDeployment() ? [
    { key: "google_shops.read", description: "View Google shops, scans, reviews, posts and reports" },
    { key: "google_shops.manage", description: "Run scans, publish posts and replies, manage reports and use Google shops AI" },
    { key: "settings.google_shops", description: "Connect Google accounts and manage Google shops locations" },
  ] : []),
  {
    key: "users.read",
    description: "View users and their roles",
  },
  {
    key: "users.manage",
    description: "Assign roles to users",
  },
  {
    key: "staff.read",
    description: "View staff list and employee profiles",
  },
  {
    key: "staff.manage",
    description: "Edit staff details and process resignations",
  },
  {
    key: "riders.read",
    description:
      "View rider management: roster, assigned orders, location cash totals",
  },
  {
    key: "riders.performance.read",
    description: "View rider performance and delivery incentive totals",
  },
  {
    key: "riders.performance.manage",
    description: "Set manual district or rider pay for unmatched incentives",
  },
  {
    key: "riders.incentive.export",
    description:
      "Open a rider incentive breakdown by company and export it after unmatched orders are set",
  },
  {
    key: "riders.handover.summary",
    description: "Generate and print the rider company cash handover slip",
  },
  {
    key: "riders.handover.receive",
    description:
      "Mark rider cash received for an assigned company, load that company's delivery orders, set the ERP payment type, and mark those invoices completed",
  },
  {
    key: "riders.handover.export",
    description: "Export rider cash handover status for admins",
  },
  {
    key: "roles.read",
    description: "View roles and permissions",
  },
  {
    key: "roles.manage",
    description: "Create and delete roles",
  },
  {
    key: "seo.welcome",
    description: "View SEO team welcome page only",
  },
  {
    key: "settings.company",
    description: "View and edit company information",
  },
  {
    key: "settings.suppliers",
    description: "Add and manage suppliers on the settings page",
  },
  {
    key: "settings.email_templates",
    description: "View and edit email notification templates",
  },
  {
    key: "settings.call_follow_up_mail",
    description:
      "View and edit the Call Follow-up Mail only (Email Templates page shows just that card)",
  },
  {
    key: "logs.call_follow_up_mail",
    description:
      "View the Call Follow-up Mail send log and Resend only (Email Logs shows just that tab)",
  },
  {
    key: "settings.sms_portal",
    description: "View and edit SMS portal configuration",
  },
  {
    key: "products.read",
    description: "View product items, vendors, and categories",
  },
  {
    key: "products.manage",
    description: "Manage vendors and categories",
  },
  {
    key: "products.vat_status.read",
    description: "Search a SKU and view live VAT tax status from ERP1 and ERP2",
  },
  {
    key: "products.order_availability.read",
    description:
      "Check live ERP2 main-warehouse availability for multiple SKUs and see suggested companies within the monthly cap",
  },
  {
    key: "products.order_availability.manage",
    description:
      "Mark up to 4 ERP2 main warehouses as priority 1–4 for order availability. Those warehouses skip the monthly cap and rank first in merchant search",
  },
  {
    key: "products.gift_vouchers.read",
    description:
      "View the full gift voucher code table (including order no, used date, phone no) and check codes",
  },
  {
    key: "products.gift_vouchers.manage",
    description:
      "Create gift voucher groups (includes everything in products.gift_vouchers.read)",
  },
  {
    key: "item_creation.admin.manage",
    description: "Create Item Creation requests",
  },
  {
    key: "item_creation.admin.view",
    description: "View every Item Creation stage without edit access",
  },
  {
    key: "item_creation.admin.manage_all",
    description: "Manage all Item Creation teams and actions",
  },
  {
    key: "item_creation.seo.manage",
    description: "Manage SEO Item Creation steps and final activation",
  },
  {
    key: "item_creation.digital_marketing.manage",
    description: "Manage Item Creation image and Google Drive steps",
  },
  {
    key: "item_creation.digital_marketing.admin",
    description: "Manage Digital Marketing brand allocations and request assignments",
  },
  {
    key: "item_creation.purchasing.manage",
    description: "Manage Item Creation purchasing price checks",
  },
  {
    key: "item_creation.stores.manage",
    description: "Manage Item Creation store transfer and stock steps",
  },
  {
    key: "purchasing.osf.read",
    description: "Generate Order Support File and view OSF profiles",
  },
  {
    key: "purchasing.osf.manage",
    description:
      "Edit OSF Shop Availability, ROP, OGF Price, Target Purchase Rate, and column mappings",
  },
  {
    key: "purchasing.osf.permission",
    description:
      "Assign which OSF Excel columns other purchasing users may download",
  },
  {
    key: "reports.stock_comparer",
    description: "Use Cosmetics Stock Comparer upload and export",
  },
  {
    key: "purchasing.tools.read",
    description:
      "Use purchasing calculator, price compare, and filtered reorder OSF",
  },
  {
    key: "purchasing.tools.manage",
    description: "Edit SKU reorder threshold % and purchasing tool settings",
  },
  {
    key: "purchasing.purchase_history.read",
    description: "View the Purchase History dashboard",
  },
  {
    key: "purchasing.high_risk.read",
    description: "View High Risk Items in Purchase History",
  },
  {
    key: "purchasing.high_risk.manage",
    description: "Update High Risk Item order and reason details",
  },
  {
    key: "purchasing.item_trends.read",
    description:
      "View Item Trends super dashboard (movement, outlets, ROP suggestions, districts)",
  },
  {
    key: "purchasing.sales_budget.read",
    description:
      "View the Sales Budget: budgets per merchant / shop, Export, Save and Saved Budgets",
  },
  {
    key: "purchasing.stock_health.read",
    description: "View Stock Health: Summary and Out of Stock tabs",
  },
  {
    key: "purchasing.stock_health.manage",
    description: "Add / remove the SKUs excluded from Stock Health",
  },
  // Discontinued Items → Item Drafting
  {
    key: "discontinued_items.purchasing_approval.read",
    description:
      "Discontinued Items → Item Drafting: use the Purchasing Approval tab (purchasing team)",
  },
  {
    key: "discontinued_items.shopify_draft.read",
    description:
      "Discontinued Items → Item Drafting: use the Shopify Draft tab (SEO team)",
  },
  {
    key: "discontinued_items.manager",
    description:
      "Discontinued Items → Item Drafting manager: view every tab and download the data",
  },
  {
    key: "purchasing.market_prices.read",
    description:
      "View Market Price Compare dashboard and competitor price data",
  },
  {
    key: "purchasing.market_prices.manage",
    description:
      "Add/edit competitor product links and import competitor price spreadsheets",
  },
  ...(!isVaultOsDeployment() ? [{
    key: "price_updates.read",
    description: "Price Updates: Admin Read - view all requests, outlets and stages without editing",
  },
  {
    key: "price_updates.manage",
    description: "Price Updates: Admin Manage - perform all Price Updates actions",
  },
  {
    key: "price_updates.create",
    description: "Price Updates: Updates Create - view, create, edit drafts and submit updates",
  },
  {
    key: "price_updates.purchasing",
    description: "Price Updates: Updates Purchasing - update and verify ERP prices",
  },
  {
    key: "price_updates.stores",
    description: "Price Updates: Updates Stores - print and dispatch sticker batches",
  },
  {
    key: "price_updates.complete",
    description: "Price Updates: Updates Merchants - create batches and complete assigned outlet tasks",
  }] : []),
  {
    key: "purchasing.grn.read",
    description: "View Goods Received Note (GRN) purchasing page",
  },
  { key: "purchasing.grn_storage.read", description: "Read GRN Storage within assigned financial scope" },
  { key: "purchasing.grn_storage.read_all", description: "Read GRN Storage across all company locations" },
  { key: "purchasing.grn_storage.manage", description: "Manage GRN Storage folders and files across all company locations" },
  {
    key: "purchasing.grn.match_ssr",
    description: "Match supplier stock returns to GRN purchase receipts",
  },
  {
    key: "purchasing.grn.view_handover",
    description: "View GRN handover stage status",
  },
  {
    key: "purchasing.grn.mark_handover",
    description: "Mark GRN purchase receipts as handed over",
  },
  {
    key: "purchasing.grn.view_valued",
    description: "View GRN valued stage status",
  },
  {
    key: "purchasing.grn.mark_valued",
    description: "Mark GRN purchase receipts as valued",
  },
  {
    key: "purchasing.grn.view_received",
    description: "View GRN received stage status",
  },
  {
    key: "purchasing.grn.mark_received",
    description: "Mark GRN purchase receipts as received",
  },
  {
    key: "purchasing.grn.margin_approval",
    description: "Approve GRN item margins after receipt",
  },
  {
    key: "purchasing.grn.payment_approval.read",
    description: "View company-scoped GRN payment approvals and mark approved payments as paid",
  },
  {
    key: "purchasing.grn.payment_approval.manage",
    description: "View and approve GRN payments across all companies",
  },
  {
    key: "store.allocation.read",
    description:
      "Use store location allocation advisor (SKU/barcode take-qty split)",
  },
  {
    key: "store.stock_count.read",
    description:
      "Use store stock count worksheet (ERP live stock vs scanned count)",
  },
  {
    key: "store.shop_stock_status.read",
    description: "View Shop Stock Status (stock vs ROP per shop and Online)",
  },
  {
    key: "store.shop_stock_locations.manage",
    description:
      "Shop Stock Status → Locations: add, edit, reorder and switch off locations (cards), edit the excluded warehouses, see the 'not on any card' warning",
  },
  {
    key: "store.material_transfer.write",
    description:
      "Stores only. Send main-to-shop, see every shop's receipt status, and confirm shop returns",
  },
  {
    key: "store.material_transfer.shop_return",
    description:
      "Merchant only. Send shop-to-main from the staff outlet. Does not post an ERP transfer and cannot send main-to-shop",
  },
  {
    key: "academy.learn",
    description: "View Cosmo Academy lessons and update own learning progress",
  },
  {
    key: "academy.manage",
    description: "Create and manage Cosmo Academy product explanations",
  },
  // Products - Storage
  {
    key: "products.storage.read",
    description:
      "View product item file storage (photos, audio, video, documents)",
  },
  {
    key: "products.storage.manage",
    description: "Upload and delete files in product item storage",
  },
  {
    key: "products.seo.read",
    description:
      "View the SEO content dashboard (photo, video and voice coverage per product, team upload activity)",
  },
  // Contacts
  {
    key: "contacts.read",
    description:
      "Legacy broad contact access: view contact master, updates, allocation, and performance",
  },
  {
    key: "contacts.manage",
    description:
      "Legacy broad contact management: create, import, backfill, update, and allocate contacts",
  },
  {
    key: "contacts.master.read",
    description: "View Contact Master",
  },
  {
    key: "contacts.master.manage",
    description: "Create, import, backfill, and edit Contact Master records",
  },
  {
    key: "contacts.insight.read",
    description:
      "Open Customer Insight: search by phone, view purchase insight and filters; allocated merchants and admins can edit profile (no Contact Master list/export)",
  },
  {
    key: "contacts.insight.admin_view",
    description:
      "Customer Insight admin view: filter all company contacts, full owner insight on any customer (same as company admin on Insight)",
  },
  {
    key: "contacts.customer_map.read",
    description:
      "Customer Analysis → Customer Map: customer counts by district (company-wide numbers)",
  },
  {
    key: "contacts.merge",
    description:
      "Customer Insight: add/link a new phone number (keeps previous numbers for search and purchase history)",
  },
  {
    key: "contacts.loyalty.manual_assign",
    description:
      "Customer Insight: mark Gold or Platinum on contacts who do not meet the spend limit, with a required reason",
  },
  {
    key: "contacts.updates.read",
    description: "View Contact Updates",
  },
  {
    key: "contacts.updates.manage",
    description: "Update contacts and follow-up status from Contact Updates",
  },
  {
    key: "contacts.allocation.read",
    description: "View Contact Allocation",
  },
  {
    key: "contacts.allocation.manage",
    description: "Allocate contacts to assigned merchants",
  },
  {
    key: "contacts.allocation.settings",
    description: "Manage contact allocation option types in Settings",
  },
  {
    key: "contacts.register",
    description:
      "Open Register new users workbook, save contacts, and create registration QR (not Contact Master directory)",
  },
  {
    key: "orders.read",
    description: "View received orders from Shopify",
  },
  {
    key: "orders.manage",
    description: "Retry failed order webhooks and manage order fulfillment",
  },
  {
    key: "orders.cancel",
    description: "Cancel non-POS orders before dispatch. POS cancel is requested by the user who created that order.",
  },
  {
    key: "orders.update_payment_method",
    description: "Change order payment method from COD to Bank Transfer",
  },
  {
    key: "orders.create_manual",
    description: "Create manual (non-Shopify) orders from the item master",
  },
  {
    key: "citypak.overdue.merchant",
    description: "View own overdue CityPak orders and submit follow-up updates",
  },
  {
    key: "returns.read",
    description: "View returned order tracking",
  },
  {
    key: "returns.manage",
    description: "Update returned order tracking",
  },
  {
    key: "exchanges.read",
    description: "View exchange order tracking",
  },
  {
    key: "exchanges.manage",
    description: "Create and update exchange order tracking",
  },
  {
    key: "orders.view_timeline",
    description: "View order fulfillment timeline in modal",
  },
  {
    key: "failed_webhooks.read",
    description: "View failed Shopify order webhooks",
  },
  {
    key: "failed_webhooks.retry",
    description: "Retry failed Shopify order webhooks",
  },
  {
    key: "complaints.create",
    description: "Create merchant complaints",
  },
  {
    key: "complaints.read",
    description: "View merchant complaints",
  },
  {
    key: "complaints.manage",
    description: "Update complaint status and resolution",
  },
  {
    key: "merchant_reviews.read",
    description: "View and export merchant reviews",
  },
  {
    key: "merchant_reviews.manage",
    description: "Create and update merchant reviews",
  },
  {
    key: "merchant_reviews.approve_claims",
    description: "Review and approve or reject mismatched TrustShop review claims",
  },
  {
    key: "abandoned_orders.read",
    description: "View abandoned orders from Shopify (list and export)",
  },
  {
    key: "abandoned_orders.manage",
    description:
      "Update abandoned order follow-up status, customer response, and remarks",
  },
  {
    key: "stock_requests.read",
    description:
      "View Wishlist Buddy stock requests (sold-out notify-me requests) and re-check ERP stock",
  },
  {
    key: "stock_requests.manage",
    description:
      "Update stock request status, remarks, and the warehouse the sale came from. Export Website requests, My requests, and All staff requests",
  },
  {
    key: "stock_requests.create",
    description:
      "Create stock requests (wishlist) for customers in Cosmo OS and manage your own under My requests",
  },
  {
    key: "stock_requests.read_all",
    description:
      "View all staff-created stock requests, grouped by the user who created them. Does not allow editing other people's requests",
  },
  {
    key: "finance.approvals.read",
    description: "View finance approval requests",
  },
  {
    key: "finance.approvals.manage",
    description: "Approve or reject finance approval requests",
  },
  {
    key: "finance.approvals.cancel_koko_duplicate",
    description:
      "Cancel duplicate KOKO orders from finance approvals (OS + ERP)",
  },
  {
    key: "finance.hod.revert_paid_to_unpaid",
    description: "Revert a paid order to unpaid (requires HOD password)",
  },
  {
    key: "finance.supplier_payables.read",
    description: "View Supplier Payable Outstanding report",
  },
  {
    key: "finance.receivable_outstanding.read",
    description: "View Receivable Outstanding report",
  },
  {
    key: "finance.sales_report.read",
    description: "View Sales Report",
  },
  {
    key: "finance.sales_report.manage",
    description: "Edit Sales Report template and settings",
  },
  { key: "reports.meta_ads.read", description: "View Meta Ads Reports" },
  { key: "reports.meta_ads.generate", description: "Generate Meta Ads Reports" },
  // Reminder bubbles — auto-granted to admin/super_admin; other roles tick in Roles UI
  ...REMINDER_BUBBLE_PERMISSIONS.map((p) => ({
    key: p.key,
    description: buildReminderBubblePermissionDescription(p.category),
  })),
  // Reports - Dump downloads
  {
    key: REPORT_DUMP_PERMISSIONS.contactListPart1,
    description: "Download Dump 1 contact list part 1",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.contactListPart1_1,
    description: "Download Dump 1 contact list part 1_1",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.contactListPart2,
    description: "Download Dump 1 contact list part 2",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.contactListAll,
    description: "Download all contact dump records",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.invoice90,
    description: "Download Dump 2 invoice-wise last 90 days",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.invoiceItem90,
    description: "Download Dump 3 invoice item-wise last 90 days",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.utilityInvoice90,
    description: "Download Utility Dump 2 invoice-wise last 90 days",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.utilityInvoiceItem90,
    description: "Download Utility Dump 3 invoice item-wise last 90 days",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.contactLastPurchased,
    description: "Download Dump 4 contacts with last purchased date",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.contactLog,
    description: "Download Dump 5 contact log details",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.loyaltyCustomers,
    description: "Download loyalty customer list",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.warehouseInvoice,
    description: "Download warehouse invoice-wise 360 day dump",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.warehouseInvoiceItem,
    description: "Download warehouse invoice item-wise 360 day dump",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.historicalInvoice,
    description: "Download historical invoice details by year",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.historicalInvoiceItem,
    description: "Download historical invoice item details by year",
  },
  {
    key: REPORT_DUMP_PERMISSIONS.master,
    description: "Download the finance master dump (live order line detail)",
  },
  {
    key: "settings.fulfillment",
    description:
      "Manage samples, free issues, hold reasons, and courier services",
  },
  // Dashboard
  {
    key: "dashboard.view",
    description: "View dashboard overview analytics",
  },
  {
    key: "dashboard.merchant_view",
    description:
      "View personalized merchant dashboard (own slice, or any merchant if admin)",
  },
  {
    key: "dashboard.merchant_admin_view",
    description:
      "Merchant dashboard admin view: pick any merchant, company-wide merchant overview (same as company admin on Merchant dashboard)",
  },
  {
    key: "dashboard.merchant_targets.manage",
    description: "Assign and update merchant monthly sales targets",
  },
  {
    key: "dashboard.edit",
    description:
      "Edit dashboard brand configuration (add/remove brands, change selection)",
  },
  {
    key: DASHBOARD_DATE_TYPE_PERMISSIONS.placedAll,
    description: "Use dashboard Placed - all date view",
  },
  {
    key: DASHBOARD_DATE_TYPE_PERMISSIONS.placedBreakdown,
    description: "Use dashboard placed breakdown date views",
  },
  {
    key: DASHBOARD_DATE_TYPE_PERMISSIONS.otherClocks,
    description: "Use dashboard closed and delivered period date views",
  },
  // Stickers
  {
    key: "stickers.batch.read",
    description: "View sticker batches",
  },
  {
    key: "stickers.batch.manage",
    description: "Create and edit sticker batches",
  },
  {
    key: "stickers.print.read",
    description: "View sticker print preview",
  },
  {
    key: "stickers.print.print",
    description: "Print stickers",
  },
  // Fulfillment - Sample/Free Issue
  {
    key: "fulfillment.sample_free_issue.read",
    description: "View sample-free-issue page and add sample UI",
  },
  {
    key: "fulfillment.sample_free_issue.manage",
    description: "Add samples and advance to print",
  },
  {
    key: "fulfillment.sample_free_issue.manage_remarks",
    description: "Add/edit/delete remarks at sample stage",
  },
  // Fulfillment - Order Print
  {
    key: "fulfillment.order_print.read",
    description: "View print page and print count",
  },
  {
    key: "fulfillment.order_print.print",
    description: "Print invoice (increments print count)",
  },
  // Fulfillment - Ready & Dispatch
  {
    key: "fulfillment.ready_dispatch.read",
    description: "View ready & dispatch page",
  },
  {
    key: "fulfillment.ready_dispatch.put_on_hold",
    description: "Put package on hold",
  },
  {
    key: "fulfillment.ready_dispatch.package_ready",
    description: "Mark package ready",
  },
  {
    key: "fulfillment.ready_dispatch.revert_hold",
    description: "Revert hold",
  },
  {
    key: "fulfillment.ready_dispatch.dispatch",
    description: "Dispatch order (rider/courier)",
  },
  {
    key: "fulfillment.ready_dispatch.manage_remarks",
    description: "Add/edit/delete remarks at dispatch stage",
  },
  // Fulfillment - Delivery & Invoice
  {
    key: "fulfillment.delivery_invoice.read",
    description: "View delivery page",
  },
  {
    key: "fulfillment.delivery_invoice.mark_delivered",
    description: "Mark delivery complete",
  },
  {
    key: "fulfillment.delivery_invoice.mark_complete",
    description: "Mark invoice complete",
  },
  {
    key: "fulfillment.invoice_complete.read",
    description: "View invoice complete page",
  },
  // Fulfillment - Falcon Upload
  {
    key: "fulfillment.falcon_upload.read",
    description: "View Falcon upload page",
  },
  {
    key: "fulfillment.falcon_upload.export",
    description: "Generate Falcon upload files",
  },
  // Fulfillment - Waybill Lookup
  {
    key: "fulfillment.waybill_lookup.read",
    description: "Search order waybills by invoice number",
  },
  {
    key: "fulfillment.waybill_lookup.import",
    description: "Import and save order waybills from CSV",
  },
  // Fulfillment - Remarks (all stages)
  {
    key: "fulfillment.remarks.manage",
    description: "Add/edit/delete order remarks",
  },
  // Fulfillment - Revert to stage (per-stage, cascading)
  {
    key: "fulfillment.revert_to.order_received",
    description: "Revert order to Order Received",
  },
  {
    key: "fulfillment.revert_to.sample_free_issue",
    description: "Revert order to Sample/Free Issue",
  },
  {
    key: "fulfillment.revert_to.print",
    description: "Revert order to Print",
  },
  {
    key: "fulfillment.revert_to.ready_dispatch",
    description: "Revert order to Ready to Dispatch",
  },
  {
    key: "fulfillment.revert_to.dispatched",
    description: "Revert order to Dispatched",
  },
  {
    key: "fulfillment.revert_to.delivery_complete",
    description: "Revert order to Delivery Complete",
  },
  // Outlets
  {
    key: "outlets.manage",
    description: "Create, edit, and delete outlets; assign users to outlets",
  },
  {
    key: "outlets.read.all",
    description: "View and export outlet reviews for all outlets",
  },
  {
    key: "outlets.read.assigned",
    description: "View and edit outlet reviews for assigned outlets only",
  },
  {
    key: "consultation_insights.access",
    description:
      "Consultation Insights — open the physical consultation log (add, edit review, delete, export)",
  },
  {
    key: "book_notes.manage",
    description:
      "Book Notes — merchant entry. Save daily sheets (TEMP: also past dates). Does not open Book Notes (Finance).",
  },
  {
    key: "book_notes.admin",
    description:
      "Book Notes — see every merchant's sheets, delete others' sheets, bulk ERP sync. Not the finance review page.",
  },
  {
    key: "book_notes.read",
    description:
      "Book Notes (Finance) — review every shop's sheets. Finance only; does not open merchant Book Notes.",
  },
  {
    key: "new_item_requests.manage",
    description: "Create new item requests and read own requests",
  },
  {
    key: "new_item_requests.admin",
    description:
      "See all new item requests, export, and mark already have, ordered, or closed. Also opens Website requests (view) and My requests",
  },
] as const;

const ALL_DEFAULT_PERMISSION_KEYS = DEFAULT_PERMISSIONS.map((p) => p.key);

/** Admin keeps merchant Book Notes; finance review stays on finance / hod. */
const ADMIN_PERMISSION_KEYS = ALL_DEFAULT_PERMISSION_KEYS.filter(
  (key) => key !== "book_notes.read",
);

const DEFAULT_ROLES = [
  {
    name: "super_admin",
    description: "Full system access including company setup",
    // All default permissions except Book Notes (Finance), which is finance/hod only.
    permissionKeys: ADMIN_PERMISSION_KEYS,
  },
  {
    name: "admin",
    description: "Full access to user and role management",
    permissionKeys: ADMIN_PERMISSION_KEYS,
  },
  {
    name: "manager",
    description: "Can view and assign users to roles, manage staff",
    permissionKeys: [
      "users.read",
      "users.manage",
      "staff.read",
      "staff.manage",
      "riders.read",
      "riders.performance.read",
      "riders.performance.manage",
      "roles.read",
      "settings.company",
      "settings.suppliers",
      "settings.email_templates",
      "settings.sms_portal",
      "settings.fulfillment",
      "products.read",
      "products.manage",
      "item_creation.admin.manage",
      "item_creation.seo.manage",
      "item_creation.digital_marketing.manage",
      "item_creation.purchasing.manage",
      "item_creation.stores.manage",
      "purchasing.osf.read",
      "purchasing.osf.manage",
      "purchasing.osf.permission",
      "purchasing.tools.read",
      "purchasing.tools.manage",
      "purchasing.purchase_history.read",
      "purchasing.high_risk.read",
      "purchasing.high_risk.manage",
      "purchasing.item_trends.read",
      "purchasing.market_prices.read",
      "purchasing.market_prices.manage",
      "purchasing.grn.read",
      "purchasing.grn.mark_handover",
      "purchasing.grn.mark_valued",
      "purchasing.grn.mark_received",
      "new_item_requests.admin",
      "purchasing.grn.margin_approval",
      "purchasing.grn.payment_approval.manage",
      "academy.learn",
      "academy.manage",
      "products.storage.read",
      "products.storage.manage",
      "contacts.read",
      "contacts.manage",
      "contacts.master.read",
      "contacts.master.manage",
      "contacts.insight.read",
      "contacts.insight.admin_view",
      "contacts.merge",
      "contacts.updates.read",
      "contacts.updates.manage",
      "contacts.allocation.read",
      "contacts.allocation.manage",
      "contacts.allocation.settings",
      "contacts.register",
      "orders.read",
      "orders.manage",
      "orders.create_manual",
      "returns.read",
      "returns.manage",
      "exchanges.read",
      "exchanges.manage",
      "orders.view_timeline",
      "failed_webhooks.read",
      "failed_webhooks.retry",
      "complaints.create",
      "complaints.read",
      "complaints.manage",
      "merchant_reviews.read",
      "merchant_reviews.manage",
      "book_notes.manage",
      "book_notes.admin",
      "finance.approvals.read",
      "finance.approvals.manage",
      "finance.approvals.cancel_koko_duplicate",
      "finance.hod.revert_paid_to_unpaid",
      "finance.supplier_payables.read",
      "finance.receivable_outstanding.read",
      "finance.sales_report.read",
      "finance.sales_report.manage",
      "reports.meta_ads.read",
      "reports.meta_ads.generate",
      "dashboard.view",
      "dashboard.merchant_view",
      "dashboard.merchant_admin_view",
      "dashboard.merchant_targets.manage",
      "dashboard.edit",
      DASHBOARD_DATE_TYPE_PERMISSIONS.placedAll,
      DASHBOARD_DATE_TYPE_PERMISSIONS.placedBreakdown,
      DASHBOARD_DATE_TYPE_PERMISSIONS.otherClocks,
      REPORT_DUMP_PERMISSIONS.contactListPart1,
      REPORT_DUMP_PERMISSIONS.contactListPart1_1,
      REPORT_DUMP_PERMISSIONS.contactListPart2,
      REPORT_DUMP_PERMISSIONS.contactListAll,
      REPORT_DUMP_PERMISSIONS.invoice90,
      REPORT_DUMP_PERMISSIONS.invoiceItem90,
      REPORT_DUMP_PERMISSIONS.utilityInvoice90,
      REPORT_DUMP_PERMISSIONS.utilityInvoiceItem90,
      REPORT_DUMP_PERMISSIONS.contactLastPurchased,
      REPORT_DUMP_PERMISSIONS.contactLog,
      REPORT_DUMP_PERMISSIONS.loyaltyCustomers,
      REPORT_DUMP_PERMISSIONS.warehouseInvoice,
      REPORT_DUMP_PERMISSIONS.warehouseInvoiceItem,
      REPORT_DUMP_PERMISSIONS.historicalInvoice,
      REPORT_DUMP_PERMISSIONS.historicalInvoiceItem,
      "stickers.batch.read",
      "stickers.batch.manage",
      "stickers.print.read",
      "stickers.print.print",
      "fulfillment.sample_free_issue.read",
      "fulfillment.sample_free_issue.manage",
      "fulfillment.sample_free_issue.manage_remarks",
      "fulfillment.order_print.read",
      "fulfillment.order_print.print",
      "fulfillment.ready_dispatch.read",
      "fulfillment.ready_dispatch.put_on_hold",
      "fulfillment.ready_dispatch.package_ready",
      "fulfillment.ready_dispatch.revert_hold",
      "fulfillment.ready_dispatch.dispatch",
      "fulfillment.ready_dispatch.manage_remarks",
      "fulfillment.delivery_invoice.read",
      "fulfillment.delivery_invoice.mark_delivered",
      "fulfillment.delivery_invoice.mark_complete",
      "fulfillment.invoice_complete.read",
      "fulfillment.falcon_upload.read",
      "fulfillment.falcon_upload.export",
      "fulfillment.waybill_lookup.read",
      "fulfillment.waybill_lookup.import",
      "fulfillment.remarks.manage",
      "fulfillment.revert_to.order_received",
      "fulfillment.revert_to.sample_free_issue",
      "fulfillment.revert_to.print",
      "fulfillment.revert_to.ready_dispatch",
      "fulfillment.revert_to.dispatched",
      "fulfillment.revert_to.delivery_complete",
      "outlets.manage",
      "outlets.read.all",
    ],
  },
  {
    name: "finance",
    description: "Can review and approve finance payment requests",
    permissionKeys: [
      "finance.approvals.read",
      "finance.approvals.manage",
      "finance.approvals.cancel_koko_duplicate",
      "book_notes.read",
      "riders.read",
      "riders.performance.read",
      "riders.incentive.export",
      "riders.handover.summary",
      "riders.handover.receive",
      "dashboard.view",
      DASHBOARD_DATE_TYPE_PERMISSIONS.placedAll,
      DASHBOARD_DATE_TYPE_PERMISSIONS.placedBreakdown,
      DASHBOARD_DATE_TYPE_PERMISSIONS.otherClocks,
      "fulfillment.invoice_complete.read",
      "fulfillment.delivery_invoice.mark_complete",
      "orders.read",
      "orders.update_payment_method",
      "returns.read",
    ],
  },
  {
    name: "hod",
    description:
      "Head of Department — can revert paid orders to unpaid with password",
    permissionKeys: [
      "finance.approvals.read",
      "finance.hod.revert_paid_to_unpaid",
      "book_notes.read",
      "dashboard.view",
      DASHBOARD_DATE_TYPE_PERMISSIONS.placedAll,
      DASHBOARD_DATE_TYPE_PERMISSIONS.placedBreakdown,
      DASHBOARD_DATE_TYPE_PERMISSIONS.otherClocks,
      "orders.read",
    ],
  },
  {
    name: "viewer",
    description: "Read-only access to user directory, staff, and roles",
    permissionKeys: [
      "users.read",
      "staff.read",
      "riders.read",
      "riders.performance.read",
      "roles.read",
      "contacts.read",
      "contacts.master.read",
      "contacts.updates.read",
      "contacts.allocation.read",
      "products.read",
      "academy.learn",
      "products.storage.read",
      "dashboard.view",
      DASHBOARD_DATE_TYPE_PERMISSIONS.placedAll,
      DASHBOARD_DATE_TYPE_PERMISSIONS.placedBreakdown,
      DASHBOARD_DATE_TYPE_PERMISSIONS.otherClocks,
      "orders.read",
      "returns.read",
      "exchanges.read",
      "orders.view_timeline",
      "merchant_reviews.read",
      "stickers.batch.read",
      "stickers.print.read",
      "fulfillment.sample_free_issue.read",
      "fulfillment.order_print.read",
      "fulfillment.ready_dispatch.read",
      "fulfillment.delivery_invoice.read",
      "fulfillment.falcon_upload.read",
      "fulfillment.waybill_lookup.read",
    ],
  },
  {
    name: "seo_team",
    description: "SEO team welcome-only access",
    permissionKeys: ["seo.welcome"],
  },
] as const;

type SessionUser = {
  sub?: string;
  email?: string;
  name?: string;
  picture?: string;
};

type AccessRole = {
  id: string;
  name: string;
};

function isPrismaKnownError(
  error: unknown,
): error is { code?: string; message?: string } {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof (error as { code?: string }).code === "string",
  );
}

function isMissingRbacTableError(error: unknown) {
  if (!isPrismaKnownError(error)) {
    return false;
  }
  return error.code === "P2021";
}

function isUniqueConstraintError(error: unknown) {
  if (!isPrismaKnownError(error)) {
    return false;
  }
  return error.code === "P2002";
}

function isRbacPrismaReady() {
  const client = prisma as unknown as Record<string, unknown>;
  return Boolean(
    client.permission &&
    client.role &&
    client.user &&
    client.userRole &&
    client.rolePermission,
  );
}

function normalizeRoleName(input: string) {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-_\s]/g, "")
    .replace(/\s+/g, "-");
}

/** Cached promise so setup runs only once per process. */
let rbacSetupPromise: Promise<void> | null = null;
let hasVerifiedDefaultRbacSetup = false;
let rbacDatabaseUnavailableUntil = 0;

const RBAC_DB_RETRY_MS = Number(process.env.RBAC_DB_RETRY_MS ?? "15000");

function isRbacDatabaseTemporarilyUnavailable() {
  return Date.now() < rbacDatabaseUnavailableUntil;
}

function markRbacDatabaseUnavailable() {
  rbacDatabaseUnavailableUntil = Date.now() + RBAC_DB_RETRY_MS;
}

/**
 * Ensures RBAC setup runs once per process. Always syncs so new DEFAULT_PERMISSIONS
 * are created and linked to admin/super_admin (createMany skipDuplicates).
 * Process-level cache avoids repeating this on every request.
 */
async function ensureDefaultRbacSetupIfNeeded() {
  if (isRbacDatabaseTemporarilyUnavailable()) {
    return;
  }

  if (!hasVerifiedDefaultRbacSetup) {
    if (!rbacSetupPromise) {
      rbacSetupPromise = (async () => {
        try {
          await ensureDefaultRbacSetup();
          hasVerifiedDefaultRbacSetup = true;
        } catch (error) {
          if (isDatabaseUnavailableError(error)) {
            markRbacDatabaseUnavailable();
          }
          throw error;
        }
      })().finally(() => {
        rbacSetupPromise = null;
      });
    }
    await rbacSetupPromise;
    return;
  }

  await pinCustomRolePermissionsIfNeeded();
}

const PINNED_CUSTOM_ROLE_PERMISSIONS: {
  roleName: string;
  permissionKey: string;
}[] = [
  { roleName: "stores-level-01", permissionKey: "store.allocation.read" },
  { roleName: "stores-level-02", permissionKey: "store.allocation.read" },
  { roleName: "stores-level-01", permissionKey: "store.stock_count.read" },
  { roleName: "stores-level-02", permissionKey: "store.stock_count.read" },
  { roleName: "stores-level-01", permissionKey: "store.material_transfer.write" },
  { roleName: "stores-level-02", permissionKey: "store.material_transfer.write" },
  { roleName: "stores-level-01", permissionKey: "purchasing.item_trends.read" },
  { roleName: "stores-level-02", permissionKey: "purchasing.item_trends.read" },
  { roleName: "stores-level-01", permissionKey: "returns.read" },
  { roleName: "stores-level-02", permissionKey: "returns.read" },
  { roleName: "stores-level-01", permissionKey: "returns.manage" },
  { roleName: "stores-level-02", permissionKey: "returns.manage" },
];

let lastCustomRolePinAt = 0;
const CUSTOM_ROLE_PIN_TTL_MS = 30_000;

async function pinCustomRolePermissionsIfNeeded() {
  if (Date.now() - lastCustomRolePinAt < CUSTOM_ROLE_PIN_TTL_MS) {
    return;
  }
  await pinCustomRolePermissions();
  await splitBookNoteRolePermissions();
  lastCustomRolePinAt = Date.now();
}

async function pinCustomRolePermissions() {
  const permissionKeys = Array.from(
    new Set(PINNED_CUSTOM_ROLE_PERMISSIONS.map((entry) => entry.permissionKey)),
  );
  const roleNames = Array.from(
    new Set(PINNED_CUSTOM_ROLE_PERMISSIONS.map((entry) => entry.roleName)),
  );
  const [permissions, roles] = await Promise.all([
    prisma.permission.findMany({
      where: { key: { in: permissionKeys } },
      select: { id: true, key: true },
    }),
    prisma.role.findMany({
      where: { name: { in: roleNames } },
      select: { id: true, name: true },
    }),
  ]);
  const permissionIdByKey = new Map(
    permissions.map((permission) => [permission.key, permission.id]),
  );
  const roleIdByName = new Map(roles.map((role) => [role.name, role.id]));
  const data = PINNED_CUSTOM_ROLE_PERMISSIONS.flatMap((entry) => {
    const permissionId = permissionIdByKey.get(entry.permissionKey);
    const roleId = roleIdByName.get(entry.roleName);
    if (!permissionId || !roleId) {
      return [];
    }
    return [{ roleId, permissionId }];
  });
  if (data.length === 0) {
    lastCustomRolePinAt = Date.now();
    return;
  }
  await prisma.rolePermission.createMany({ data, skipDuplicates: true });
  lastCustomRolePinAt = Date.now();
}

/**
 * Merchant Book Notes (`book_notes.manage`) and Book Notes (Finance)
 * (`book_notes.read`) stay on separate roles. Setup only adds grants, so
 * leftover overlap from older defaults must be deleted or both nav items show.
 *
 * A single role is merchant *or* finance, not both. Users who need both pages
 * get both roles.
 */
async function splitBookNoteRolePermissions() {
  const [manage, read, adminWrite] = await Promise.all([
    prisma.permission.findUnique({
      where: { key: "book_notes.manage" },
      select: { id: true },
    }),
    prisma.permission.findUnique({
      where: { key: "book_notes.read" },
      select: { id: true },
    }),
    prisma.permission.findUnique({
      where: { key: "book_notes.admin" },
      select: { id: true },
    }),
  ]);
  if (!manage || !read) return;

  const financeRoleNames = ["finance", "hod"];

  const merchantGrants = await prisma.rolePermission.findMany({
    where: { permissionId: manage.id },
    select: { roleId: true, role: { select: { name: true } } },
  });
  const merchantRoleIds = merchantGrants
    .filter((row) => !financeRoleNames.includes(row.role.name))
    .map((row) => row.roleId);
  if (merchantRoleIds.length > 0) {
    await prisma.rolePermission.deleteMany({
      where: {
        roleId: { in: merchantRoleIds },
        permissionId: read.id,
      },
    });
  }

  const financeRoles = await prisma.role.findMany({
    where: { name: { in: financeRoleNames } },
    select: { id: true },
  });
  const merchantWriteIds = [manage.id, adminWrite?.id].filter(
    (id): id is string => Boolean(id),
  );
  if (financeRoles.length > 0 && merchantWriteIds.length > 0) {
    await prisma.rolePermission.deleteMany({
      where: {
        roleId: { in: financeRoles.map((role) => role.id) },
        permissionId: { in: merchantWriteIds },
      },
    });
  }

  rolePermissionCache.clear();
  userContextCache.clear();
}

export async function ensureDefaultRbacSetup() {
  if (!isRbacPrismaReady()) {
    throw new Error(
      "RBAC Prisma client is not ready. Run: npm run db:push && npm run db:generate",
    );
  }

  try {
    for (const permission of DEFAULT_PERMISSIONS) {
      await prisma.permission.upsert({
        where: { key: permission.key },
        update: { description: permission.description },
        create: {
          key: permission.key,
          description: permission.description,
        },
      });
    }

    for (const role of DEFAULT_ROLES) {
      const dbRole = await prisma.role.upsert({
        where: { name: role.name },
        update: { description: role.description },
        create: {
          name: role.name,
          description: role.description,
        },
      });

      const permissions = await prisma.permission.findMany({
        where: { key: { in: role.permissionKeys as string[] } },
        select: { id: true },
      });

      await prisma.rolePermission.createMany({
        data: permissions.map((permission) => ({
          roleId: dbRole.id,
          permissionId: permission.id,
        })),
        skipDuplicates: true,
      });
    }

    // Custom store roles are not in DEFAULT_ROLES, so a stale process that still
    // deleteMany-s unknown Permission keys cascade-wipes these grants. Re-attach
    // after every setup so Location allocation stays on stores-level-01/02.
    await pinCustomRolePermissions();
    await splitBookNoteRolePermissions();

    // Do not auto-delete Permission rows missing from DEFAULT_PERMISSIONS.
    // An older app process (pre-new-permission deploy) calling this would wipe
    // newer keys and cascade-remove RolePermission grants on custom roles.
  } catch (error) {
    if (isMissingRbacTableError(error)) {
      throw new Error(
        "RBAC tables are missing. Run: npm run db:push && npm run db:generate",
      );
    }
    throw error;
  }
}

export async function syncSessionUser(sessionUser: SessionUser) {
  if (!sessionUser.sub) {
    return null;
  }
  if (!isRbacPrismaReady() || isRbacDatabaseTemporarilyUnavailable()) {
    return null;
  }

  await ensureDefaultRbacSetupIfNeeded();

  const normalizedEmail = sessionUser.email?.trim().toLowerCase() ?? null;
  const existingUserByAuth0Id = await prisma.user.findUnique({
    where: { auth0Id: sessionUser.sub },
  });

  const existingUserByEmail =
    normalizedEmail && !existingUserByAuth0Id
      ? await prisma.user.findUnique({
          where: { email: normalizedEmail },
        })
      : null;

  const existingUser = existingUserByAuth0Id ?? existingUserByEmail ?? null;
  let user;

  // Do not overwrite User.name from Auth0 after create — staff/profile edits
  // own the display name. Auth0 invite name would otherwise revert DB changes
  // on the staff user's next login/request via syncSessionUser.
  const shouldFillEmptyName =
    !!existingUser &&
    (existingUser.name == null || existingUser.name.trim() === "") &&
    !!(sessionUser.name?.trim());

  const needsUpdate =
    existingUser &&
    (existingUser.auth0Id !== sessionUser.sub ||
      existingUser.email !== normalizedEmail ||
      shouldFillEmptyName ||
      existingUser.picture !== (sessionUser.picture ?? null));

  try {
    if (existingUser && !needsUpdate) {
      user = existingUser;
    } else if (existingUser && needsUpdate) {
      user = await prisma.user.update({
        where: { id: existingUser.id },
        data: {
          auth0Id: sessionUser.sub,
          email: normalizedEmail,
          ...(shouldFillEmptyName ? { name: sessionUser.name ?? null } : {}),
          picture: sessionUser.picture ?? null,
        },
      });
    } else {
      user = await prisma.user.create({
        data: {
          auth0Id: sessionUser.sub,
          email: normalizedEmail,
          name: sessionUser.name ?? null,
          picture: sessionUser.picture ?? null,
        },
      });
    }
  } catch (error) {
    if (!isUniqueConstraintError(error)) {
      throw error;
    }

    const conflictingUser =
      (await prisma.user.findUnique({
        where: { auth0Id: sessionUser.sub },
        select: { id: true, name: true },
      })) ??
      (normalizedEmail
        ? await prisma.user.findUnique({
            where: { email: normalizedEmail },
            select: { id: true, name: true },
          })
        : null);

    if (!conflictingUser) {
      throw error;
    }

    const fillConflictName =
      (conflictingUser.name == null || conflictingUser.name.trim() === "") &&
      !!(sessionUser.name?.trim());

    user = await prisma.user.update({
      where: { id: conflictingUser.id },
      data: {
        auth0Id: sessionUser.sub,
        email: normalizedEmail,
        ...(fillConflictName ? { name: sessionUser.name ?? null } : {}),
        picture: sessionUser.picture ?? null,
      },
    });
  }

  const userWithRoles = await prisma.user.findUnique({
    where: { id: user.id },
    select: {
      userRoles: {
        select: {
          role: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      },
    },
  });

  if (!userWithRoles) return null;

  // Only run first-user logic when user has no roles (avoids count on every request)
  if (userWithRoles.userRoles.length === 0) {
    const totalUsers = await prisma.user.count();
    if (totalUsers === 1) {
      const superAdminRole = await prisma.role.findUnique({
        where: { name: "super_admin" },
        select: { id: true },
      });
      if (superAdminRole) {
        await prisma.userRole.createMany({
          data: [{ userId: user.id, roleId: superAdminRole.id }],
          skipDuplicates: true,
        });
      }
      return prisma.user.findUnique({
        where: { id: user.id },
      });
    }
  }

  return user;
}

type SessionLike = {
  user: { sub?: string; email?: string; name?: string; picture?: string };
};

async function buildContextFromSessionUser(sessionUser: SessionUser, existingOnly = false) {
  const user = existingOnly
    ? await prisma.user.findUnique({ where: { auth0Id: sessionUser.sub } })
    : await syncSessionUser({
    sub: sessionUser.sub,
    email: sessionUser.email ?? undefined,
    name: sessionUser.name ?? undefined,
    picture: sessionUser.picture ?? undefined,
  });

  if (!user) {
    return {
      sessionUser,
      user: null,
      permissionKeys: [],
      roleNames: [],
    };
  }

  const userAccess = await getUserAccessRoles(user.id);
  const roles: AccessRole[] = (userAccess?.userRoles ?? []).map(
    (userRole) => userRole.role,
  );
  const roleNames = Array.from(new Set(roles.map((role) => role.name)));
  const permissionKeys = await getRolePermissionKeys(
    roles.map((role) => role.id),
  );

  return {
    sessionUser,
    user,
    permissionKeys,
    roleNames,
  };
}

/** Resolve existing access without provisioning users, roles or permission records. */
export async function getExistingUserContext() {
  const session = await auth0.getSession();
  if (!session?.user?.sub) return null;
  return buildContextFromSessionUser(session.user, true);
}

async function getCurrentUserContextImpl(session?: SessionLike | null) {
  const sess = session ?? (await auth0.getSession());
  if (!sess?.user) {
    return null;
  }

  try {
    return await buildContextFromSessionUser(sess.user);
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      markRbacDatabaseUnavailable();
    } else {
      console.error("Failed to build RBAC context:", error);
    }
    return {
      sessionUser: sess.user,
      user: null,
      permissionKeys: [],
      roleNames: [],
    };
  }
}

/** TTL cache for parallel API requests from same user (e.g. settings page fetches 5 APIs at once). */
const USER_CONTEXT_TTL_MS = 2000;
const ROLE_PERMISSION_TTL_MS = 30000;
const userContextCache = new Map<
  string,
  {
    result: Awaited<ReturnType<typeof getCurrentUserContextImpl>>;
    timestamp: number;
  }
>();
const rolePermissionCache = new Map<
  string,
  {
    permissionKeys: string[];
    timestamp: number;
  }
>();

async function getUserAccessRoles(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      userRoles: {
        select: {
          role: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      },
    },
  });
}

async function getRolePermissionKeys(roleIds: string[]) {
  if (roleIds.length === 0) {
    return [];
  }

  const cacheKey = [...roleIds].sort().join(",");
  const cached = rolePermissionCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp <= ROLE_PERMISSION_TTL_MS) {
    return cached.permissionKeys;
  }

  const rolePermissions = await prisma.rolePermission.findMany({
    where: { roleId: { in: roleIds } },
    select: {
      permission: {
        select: {
          key: true,
        },
      },
    },
  });

  const permissionKeys = Array.from(
    new Set(
      rolePermissions.map((rolePermission) => rolePermission.permission.key),
    ),
  );

  rolePermissionCache.set(cacheKey, {
    permissionKeys,
    timestamp: Date.now(),
  });

  return permissionKeys;
}

function getCachedUserContext(
  sub: string,
): Awaited<ReturnType<typeof getCurrentUserContextImpl>> | undefined {
  const entry = userContextCache.get(sub);
  if (!entry || Date.now() - entry.timestamp > USER_CONTEXT_TTL_MS) {
    if (entry) userContextCache.delete(sub);
    return undefined;
  }
  return entry.result;
}

function setCachedUserContext(
  sub: string,
  result: Awaited<ReturnType<typeof getCurrentUserContextImpl>>,
) {
  const now = Date.now();
  for (const [k, v] of userContextCache.entries()) {
    if (now - v.timestamp > USER_CONTEXT_TTL_MS) userContextCache.delete(k);
  }
  userContextCache.set(sub, { result, timestamp: now });
}

async function getCurrentUserContextCached() {
  const session = await auth0.getSession();
  if (!session?.user?.sub) {
    return null;
  }
  const cached = getCachedUserContext(session.user.sub);
  if (cached !== undefined) {
    return cached;
  }
  const result = await getCurrentUserContextImpl(session);
  setCachedUserContext(session.user.sub, result);
  return result;
}

/** Cached per-request to avoid duplicate auth/sync when layout and page both need context. */
export const getCurrentUserContext = cache(getCurrentUserContextCached);

export function hasPermission(
  context: Awaited<ReturnType<typeof getCurrentUserContext>>,
  permissionKey: string,
) {
  if (!context) {
    return false;
  }
  const roleNames = context.roleNames as string[];
  if (roleNames.includes("super_admin") || roleNames.includes("admin")) {
    return true;
  }
  return (context.permissionKeys as string[]).includes(permissionKey);
}

export function hasAnyPermission(
  context: Awaited<ReturnType<typeof getCurrentUserContext>>,
  permissionKeys: string[],
) {
  return permissionKeys.some((key) => hasPermission(context, key));
}

export async function requirePermission(permissionKey: string) {
  const perf = createPerfLogger("rbac.requirePermission", { permissionKey });
  let context = await getCurrentUserContext();
  perf.mark("get-context");
  if (!context) {
    perf.end({ status: 401, ok: false });
    return { ok: false as const, status: 401, error: "Not authenticated" };
  }
  if (!context.user) {
    try {
      context = await buildContextFromSessionUser(context.sessionUser);
    } catch (error) {
      console.error("Failed RBAC retry in requirePermission:", error);
    }
  }
  if (!context.user) {
    perf.end({ status: 503, ok: false });
    return {
      ok: false as const,
      status: 503,
      error: "RBAC database is not initialized",
    };
  }

  if (!hasPermission(context, permissionKey)) {
    perf.end({ status: 403, ok: false });
    return { ok: false as const, status: 403, error: "Permission denied" };
  }

  perf.end({ status: 200, ok: true });
  return { ok: true as const, context };
}

/**
 * Requires a signed-in user with a resolved Cosmo user (no permission check).
 * Same retry as requirePermission when the first context build failed (e.g. DB hiccup).
 */
export async function requireUserContext() {
  let context = await getCurrentUserContext();
  if (!context) {
    return { ok: false as const, status: 401, error: "Not authenticated" };
  }
  if (!context.user) {
    try {
      context = await buildContextFromSessionUser(context.sessionUser);
    } catch (error) {
      console.error("Failed RBAC retry in requireUserContext:", error);
    }
  }
  if (!context.user) {
    return {
      ok: false as const,
      status: 503,
      error: "RBAC database is not initialized",
    };
  }
  return { ok: true as const, context, user: context.user };
}

/** Requires user to have at least one of the given permissions. */
export async function requireAnyPermission(permissionKeys: string[]) {
  let context = await getCurrentUserContext();
  if (!context) {
    return { ok: false as const, status: 401, error: "Not authenticated" };
  }
  if (!context.user) {
    try {
      context = await buildContextFromSessionUser(context.sessionUser);
    } catch (error) {
      console.error("Failed RBAC retry in requireAnyPermission:", error);
    }
  }
  if (!context.user) {
    return {
      ok: false as const,
      status: 503,
      error: "RBAC database is not initialized",
    };
  }

  const hasAny = permissionKeys.some((key) => hasPermission(context, key));
  if (!hasAny) {
    return { ok: false as const, status: 403, error: "Permission denied" };
  }

  return { ok: true as const, context };
}

type ListRbacDataOptions = {
  companyId?: string | null;
  isSuperAdmin?: boolean;
};

export async function listRbacData(options: ListRbacDataOptions = {}) {
  if (!isRbacPrismaReady()) {
    throw new Error(
      "RBAC Prisma client is not ready. Run: npm run db:push && npm run db:generate",
    );
  }

  await ensureDefaultRbacSetupIfNeeded();
  await pinCustomRolePermissions();

  const userWhere =
    options.isSuperAdmin || !options.companyId
      ? undefined
      : { companyId: options.companyId };

  const [users, rawRoles, permissions] = await Promise.all([
    prisma.user.findMany({
      where: userWhere,
      select: {
        id: true,
        name: true,
        email: true,
        auth0Id: true,
        companyId: true,
        company: options.isSuperAdmin
          ? { select: { id: true, name: true } }
          : false,
        userRoles: {
          select: {
            role: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.role.findMany({
      select: {
        id: true,
        name: true,
        description: true,
        rolePermissions: {
          select: {
            permissionId: true,
          },
        },
        _count: {
          select: {
            userRoles: true,
          },
        },
      },
      orderBy: { name: "asc" },
    }),
    prisma.permission.findMany({
      where: { key: { in: DEFAULT_PERMISSIONS.map((p) => p.key) } },
      select: {
        id: true,
        key: true,
        description: true,
      },
      orderBy: { key: "asc" },
    }),
  ]);

  const permissionsById = new Map(
    permissions.map((permission) => [permission.id, permission]),
  );
  const roles = rawRoles.map((role) => ({
    ...role,
    rolePermissions: role.rolePermissions
      .map((rolePermission) => {
        const permission = permissionsById.get(rolePermission.permissionId);
        return permission ? { permission } : null;
      })
      .filter(
        (
          rolePermission,
        ): rolePermission is { permission: (typeof permissions)[number] } =>
          rolePermission !== null,
      ),
  }));

  return {
    users,
    roles,
    permissions,
  };
}

export function toSafeRoleName(input: string) {
  return normalizeRoleName(input);
}

