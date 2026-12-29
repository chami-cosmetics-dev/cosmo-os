"use client";

import packageJson from "@/package.json";
import {
  AlertCircle,
  BookUser,
  ContactRound,
  LayoutDashboard,
  Mail,
  MessageSquare,
  Package,
  PackageCheck,
  ListX,
  PackageX,
  Plus,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Truck,
  Sticker,
  Store,
  Gauge,
  Tags,
  Users,
  UserCircle,
  Bike,
  FileText,
  History,
  MessageSquareWarning,
  RefreshCw,
  Calculator,
  BadgeCheck,
  GraduationCap,
  SendHorizonal,
  ClipboardList,
  NotebookPen,
  UserPlus,
  UserSearch,
  FileSpreadsheet,
  TrendingUp,
  Scale,
  ReceiptText,
  FolderArchive,
  ClipboardCheck,
  BellRing,
  ArrowLeftRight,
  SearchCheck,
  Target,
  HeartPulse,
  Stethoscope,
  MapPinned,
} from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  useSidebar,
} from "@/components/ui/sidebar";
import { NavItem } from "@/components/molecules/nav-item";
import { UserMenu } from "@/components/molecules/user-menu";
import { ALL_REPORT_DUMP_PERMISSIONS, REPORT_DUMP_PERMISSIONS } from "@/lib/report-permissions";
import { APP_INITIALS, APP_NAME } from "@/lib/branding";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";

interface AppSidebarProps {
  user: {
    name?: string | null;
    email?: string | null;
    picture?: string | null;
  };
  permissionKeys?: string[];
  roleNames?: string[];
  hasOgf?: boolean;
  hasOutlet?: boolean;
}

export function AppSidebar({
  user,
  permissionKeys = [],
  roleNames = [],
  hasOgf = false,
  hasOutlet = false,
}: AppSidebarProps) {
  const { setOpen, state } = useSidebar();
  const hasSidebarPermission = (permission: string) =>
    roleNames.includes("super_admin") ||
    roleNames.includes("admin") ||
    permissionKeys.includes(permission);
  const canViewDashboard = hasSidebarPermission("dashboard.view");
  const canViewMerchantDashboard = hasSidebarPermission("dashboard.merchant_view");
  const canViewUsers = hasSidebarPermission("users.read");
  const canViewStaff = hasSidebarPermission("staff.read");
  const canViewRiders = hasSidebarPermission("riders.read");
  const canViewRiderPerformance = hasSidebarPermission("riders.performance.read");
  const canViewOrders = hasSidebarPermission("orders.read");
  const canViewAbandonedOrders = hasSidebarPermission("abandoned_orders.read");
  const canViewNewItemRequests =
    hasSidebarPermission("new_item_requests.manage") ||
    hasSidebarPermission("new_item_requests.admin");
  const canViewStockRequests =
    hasSidebarPermission("stock_requests.read") ||
    hasSidebarPermission("stock_requests.create") ||
    hasSidebarPermission("stock_requests.read_all") ||
    canViewNewItemRequests;
  const canViewContactMaster =
    hasSidebarPermission("contacts.master.read") ||
    hasSidebarPermission("contacts.read");
  const canViewContactUpdates =
    hasSidebarPermission("contacts.updates.read") ||
    hasSidebarPermission("contacts.read");
  const canViewContactAllocation =
    hasSidebarPermission("contacts.allocation.read") ||
    hasSidebarPermission("contacts.read");
  const canViewEmailCleanup =
    hasSidebarPermission("contacts.master.manage") ||
    hasSidebarPermission("contacts.manage");
  const canViewSupplementImport =
    isVaultOsDeployment() && hasSidebarPermission("contacts.master.manage");
  const canViewReturns = hasSidebarPermission("returns.read");
  const canViewCitypakOverdue = hasSidebarPermission("citypak.overdue.merchant");
  const canViewExchanges = hasSidebarPermission("exchanges.read");
  const canViewProducts = hasSidebarPermission("products.read");
  const canViewVatStatus =
    hasSidebarPermission("products.vat_status.read") ||
    hasSidebarPermission("products.order_availability.read") ||
    hasSidebarPermission("products.order_availability.manage") ||
    hasSidebarPermission("products.gift_vouchers.read") ||
    hasSidebarPermission("products.gift_vouchers.manage");
  const canViewItemCreation =
    hasSidebarPermission("item_creation.admin.manage") ||
    hasSidebarPermission("item_creation.admin.manage_all") ||
    hasSidebarPermission("item_creation.seo.manage") ||
    hasSidebarPermission("item_creation.digital_marketing.manage") ||
    hasSidebarPermission("item_creation.digital_marketing.admin") ||
    hasSidebarPermission("item_creation.purchasing.manage") ||
    hasSidebarPermission("item_creation.stores.manage");
  const canViewOsf =
    hasSidebarPermission("purchasing.osf.read") ||
    hasSidebarPermission("purchasing.osf.manage");
  const canViewStockComparer = hasSidebarPermission("reports.stock_comparer");
  const canViewPurchasingTools =
    hasSidebarPermission("purchasing.tools.read") ||
    hasSidebarPermission("purchasing.tools.manage");
  const canViewPurchaseHistory = hasSidebarPermission(
    "purchasing.purchase_history.read",
  );
  const canViewHighRisk = hasSidebarPermission("purchasing.high_risk.read");
  const canViewItemTrends = hasSidebarPermission("purchasing.item_trends.read");
  const canViewMarketPrices =
    hasSidebarPermission("purchasing.market_prices.read") ||
    hasSidebarPermission("purchasing.market_prices.manage");
  const canViewPriceUpdates =
    !isVaultOsDeployment() &&
    [
      "price_updates.read",
      "price_updates.manage",
      "price_updates.create",
      "price_updates.purchasing",
      "price_updates.stores",
      "price_updates.complete",
    ].some(hasSidebarPermission);
  const canViewGrn = hasSidebarPermission("purchasing.grn.read");
  const canViewGrnStorage = [
    "purchasing.grn_storage.read", "purchasing.grn_storage.read_all", "purchasing.grn_storage.manage",
  ].some(hasSidebarPermission);
  const canAdminNewItemRequests = hasSidebarPermission("new_item_requests.admin");
  const canViewSalesBudget = hasSidebarPermission("purchasing.sales_budget.read");
  const canViewStockHealth = hasSidebarPermission("purchasing.stock_health.read");
  const canViewPurchasing =
    canViewSalesBudget ||
    canViewStockHealth ||
    canViewOsf ||
    canViewPurchasingTools ||
    canViewPurchaseHistory ||
    canViewHighRisk ||
    canViewItemTrends ||
    canViewMarketPrices ||
    canViewPriceUpdates ||
    canViewGrn ||
    canViewGrnStorage ||
    canAdminNewItemRequests;
  const canViewStoreAllocation = hasSidebarPermission("store.allocation.read");
  const canViewStoreStockCount = hasSidebarPermission("store.stock_count.read");
  const canViewMaterialTransfer = hasSidebarPermission("store.material_transfer.write");
  const canViewShopStockStatus = hasSidebarPermission("store.shop_stock_status.read");
  const canViewStore =
    canViewStoreAllocation ||
    canViewStoreStockCount ||
    canViewMaterialTransfer ||
    canViewShopStockStatus ||
    hasOutlet;
  const canViewCompanySettings = hasSidebarPermission("settings.company");
  const canViewSuppliersSettings = hasSidebarPermission("settings.suppliers");
  const canViewEmailTemplates =
    hasSidebarPermission("settings.email_templates") ||
    hasSidebarPermission("settings.call_follow_up_mail");
  const canViewSmsSettings = hasSidebarPermission("settings.sms_portal");
  const canViewFulfillmentSettings = hasSidebarPermission("settings.fulfillment");
  const canViewContactAllocationSettings = hasSidebarPermission(
    "contacts.allocation.settings"
  );
  const canCreateManualOrder = hasSidebarPermission("orders.create_manual");
  const canViewFailedWebhooks = hasSidebarPermission("failed_webhooks.read");
  const canStickerBatch =
    hasSidebarPermission("stickers.batch.read") ||
    hasSidebarPermission("stickers.batch.manage");
  const canStickerPrint =
    hasSidebarPermission("stickers.print.read") ||
    hasSidebarPermission("stickers.print.print");
  const canViewReports = ALL_REPORT_DUMP_PERMISSIONS.some((permission) =>
    hasSidebarPermission(permission)
  );
  const canViewUtilityDumps =
    hasSidebarPermission(REPORT_DUMP_PERMISSIONS.utilityInvoice90) ||
    hasSidebarPermission(REPORT_DUMP_PERMISSIONS.utilityInvoiceItem90);
  const canViewAudit = canViewUsers;
  const canViewCallFollowUpLogs = hasSidebarPermission("logs.call_follow_up_mail");
  const canViewComplaints =
    hasSidebarPermission("complaints.create") ||
    hasSidebarPermission("complaints.read") ||
    hasSidebarPermission("complaints.manage");
  const canViewApprovals =
    hasSidebarPermission("finance.approvals.read") ||
    hasSidebarPermission("finance.approvals.manage");
  const canViewSupplierPayables =
    hasSidebarPermission("finance.supplier_payables.read") ||
    canViewPurchaseHistory;
  const canViewReceivableOutstanding = hasSidebarPermission("finance.receivable_outstanding.read");
  const canViewMetaAds = !isVaultOsDeployment() && hasSidebarPermission("reports.meta_ads.read");
  const canViewSalesReport = hasSidebarPermission("finance.sales_report.read");
  const canViewAcademy =
    hasSidebarPermission("academy.learn") ||
    hasSidebarPermission("academy.manage");
  const canViewOutletReviews =
    hasSidebarPermission("outlets.read.all") ||
    hasSidebarPermission("outlets.read.assigned");
  const canViewMerchantReviews = hasSidebarPermission("merchant_reviews.read");
  const canViewConsultationInsights = hasSidebarPermission("consultation_insights.access");
  const canManageBookNotes = hasSidebarPermission("book_notes.manage");
  const canReadBookNotes = hasSidebarPermission("book_notes.read");
  const canViewCustomerInsight = hasSidebarPermission("contacts.insight.read");
  const canRegisterUsers = hasSidebarPermission("contacts.register");
  const canViewCustomerMap = hasSidebarPermission("contacts.customer_map.read");
  const fulfillmentLinks = [
    {
      href: "/dashboard/fulfillment/sample-free-issue",
      permission: "fulfillment.sample_free_issue.read",
    },
    {
      href: "/dashboard/fulfillment/print",
      permission: "fulfillment.order_print.read",
    },
    {
      href: "/dashboard/fulfillment/dispatch",
      permission: "fulfillment.ready_dispatch.read",
    },
    {
      href: "/dashboard/fulfillment/delivery-invoice",
      permission: "fulfillment.delivery_invoice.read",
    },
    {
      href: "/dashboard/fulfillment/waybill-lookup",
      permission: "fulfillment.waybill_lookup.read",
    },
    {
      href: "/dashboard/fulfillment/falcon-upload",
      permission: "fulfillment.falcon_upload.read",
    },
  ];
  const fulfillmentHref = fulfillmentLinks.find((item) =>
    hasSidebarPermission(item.permission)
  )?.href;
  const canViewPeople = canViewUsers || canViewStaff || canViewRiders || canViewRiderPerformance;
  const canViewContacts =
    canViewContactMaster ||
    canViewContactUpdates ||
    canViewContactAllocation ||
    canViewEmailCleanup ||
    canViewMerchantReviews ||
    canViewOutletReviews ||
    canViewConsultationInsights ||
    canViewCustomerInsight ||
    canRegisterUsers;
  const canConnectShops = !isVaultOsDeployment() && hasSidebarPermission("settings.google_shops");
  const canManageShops = !isVaultOsDeployment() && hasSidebarPermission("google_shops.manage");
  const canViewShops = canManageShops || (!isVaultOsDeployment() && hasSidebarPermission("google_shops.read"));
  const canViewSettings =
    canViewCompanySettings ||
    canViewSuppliersSettings ||
    canViewEmailTemplates ||
    canViewSmsSettings ||
    canViewFulfillmentSettings ||
    canViewContactAllocationSettings;
  const canViewOrderManagement =
    canViewOrders ||
    canViewAbandonedOrders ||
    canViewStockRequests ||
    canCreateManualOrder ||
    canViewReturns ||
    canViewCitypakOverdue ||
    canViewExchanges ||
    canManageBookNotes ||
    canViewNewItemRequests ||
    Boolean(fulfillmentHref);
  const canViewStickers = canStickerBatch || canStickerPrint;
  const canViewDiscontinuedItems =
    hasSidebarPermission("discontinued_items.purchasing_approval.read") ||
    hasSidebarPermission("discontinued_items.shopify_draft.read") ||
    hasSidebarPermission("discontinued_items.manager");
  // Shared list (Stock Health, Shop Stock Status, Item Drafting): either screen's users see it.
  const canViewExcludedSkus = canViewDiscontinuedItems || canViewStockHealth;
  const canViewSeoContent = hasSidebarPermission("products.seo.read");
  const canViewProductManagement = canViewProducts || canViewVatStatus || canViewSeoContent;
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const onNewItemRequestsTab =
    searchParams.get("tab") === "new-items" ||
    pathname.startsWith("/dashboard/new-item-requests");

  return (
    <Sidebar
      collapsible="icon"
      className="border-r border-sidebar-border/80 shadow-[14px_0_38px_-22px_var(--dashboard-shell-shadow)] [&_[data-sidebar=sidebar]]:bg-[radial-gradient(circle_at_top_left,rgba(255,255,255,0.92),transparent_26%),radial-gradient(circle_at_bottom_left,rgba(125,88,200,0.18),transparent_34%),linear-gradient(180deg,var(--dashboard-sidebar-start),var(--dashboard-sidebar-middle),var(--dashboard-sidebar-end))] dark:[&_[data-sidebar=sidebar]]:bg-[radial-gradient(circle_at_top_left,rgba(255,255,255,0.08),transparent_24%),radial-gradient(circle_at_bottom_left,rgba(162,122,221,0.18),transparent_32%),linear-gradient(180deg,var(--dashboard-sidebar-start),var(--dashboard-sidebar-middle),var(--dashboard-sidebar-end))]"
    >
      <SidebarHeader>
        <div className="rounded-2xl border border-white/35 bg-white/42 px-2 py-2 shadow-[0_16px_34px_-24px_rgba(18,32,51,0.45)] backdrop-blur-sm group-data-[collapsible=icon]:rounded-xl group-data-[collapsible=icon]:border-white/10 group-data-[collapsible=icon]:bg-white/6 group-data-[collapsible=icon]:p-1 group-data-[collapsible=icon]:shadow-none dark:border-white/10 dark:bg-white/6">
          <div className="flex items-center gap-2 group-data-[collapsible=icon]:justify-center">
          <span className="text-sm font-semibold text-sidebar-foreground group-data-[collapsible=icon]:hidden">
            {APP_NAME} (Beta) v{packageJson.version}
          </span>
          <button
            type="button"
            className="hidden group-data-[collapsible=icon]:inline"
            onClick={() => setOpen(true)}
            aria-label="Open sidebar"
            aria-expanded={state === "expanded"}
          >
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-white/20 bg-primary/90 text-[10px] font-semibold text-primary-foreground shadow-sm transition-transform hover:scale-105">
              {APP_INITIALS}
            </span>
          </button>
        </div>
        </div>
      </SidebarHeader>
      <SidebarContent className="gap-3 px-2 pb-2 group-data-[collapsible=icon]:gap-1 group-data-[collapsible=icon]:px-0">
        <SidebarGroup>
          <SidebarGroupLabel>Main</SidebarGroupLabel>
          <SidebarGroupContent>
            {canViewDashboard && (
              <NavItem
                href="/dashboard"
                icon={LayoutDashboard}
                label="Dashboard"
                isActive={pathname === "/dashboard"}
              />
            )}
            {canViewMerchantDashboard && (
              <NavItem
                href="/dashboard/merchant"
                icon={Store}
                label="Merchant Dashboard"
                isActive={pathname === "/dashboard/merchant" || pathname.startsWith("/dashboard/merchant/")}
              />
            )}
            {canViewComplaints && (
              <NavItem
                href="/dashboard/complaints"
                icon={MessageSquareWarning}
                label="Complaints"
                isActive={pathname === "/dashboard/complaints"}
              />
            )}
            {canViewApprovals && (
              <NavItem
                href="/dashboard/approvals"
                icon={BadgeCheck}
                label="Finance Approvals"
                isActive={pathname === "/dashboard/approvals"}
              />
            )}
            {canViewAcademy && (
              <NavItem
                href="/dashboard/cosmo-academy"
                icon={GraduationCap}
                label="Cosmo Academy"
                isActive={pathname === "/dashboard/cosmo-academy"}
              />
            )}
          </SidebarGroupContent>
        </SidebarGroup>
        {canViewPeople && (
          <SidebarGroup>
            <SidebarGroupLabel>People</SidebarGroupLabel>
            <SidebarGroupContent>
              {canViewUsers && (
                <NavItem
                  href="/dashboard/users"
                  icon={Users}
                  label="Users"
                  isActive={pathname === "/dashboard/users"}
                />
              )}
              {canViewStaff && (
                <NavItem
                  href="/dashboard/staff"
                  icon={UserCircle}
                  label="Staff"
                  isActive={pathname === "/dashboard/staff"}
                />
              )}
              {canViewRiders && (
                <NavItem
                  href="/dashboard/riders"
                  icon={Bike}
                  label="Riders"
                  isActive={pathname === "/dashboard/riders"}
                />
              )}
              {canViewRiderPerformance && (
                <NavItem
                  href="/dashboard/riders/performance"
                  icon={Bike}
                  label="Rider performance"
                  isActive={pathname.startsWith("/dashboard/riders/performance")}
                />
              )}
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {canViewOrderManagement && (
          <SidebarGroup>
            <SidebarGroupLabel>Order Management</SidebarGroupLabel>
            <SidebarGroupContent>
              {canViewOrders && (
                <NavItem href="/dashboard/orders" icon={ShoppingCart} label="Orders" isActive={pathname === "/dashboard/orders"} />
              )}
              {canViewAbandonedOrders && (
                <NavItem
                  href="/dashboard/orders/abandoned-orders"
                  icon={ClipboardList}
                  label="Abandoned Orders"
                  isActive={pathname === "/dashboard/orders/abandoned-orders"}
                />
              )}
              {canViewStockRequests && (
                <NavItem
                  href="/dashboard/orders/stock-requests"
                  icon={BellRing}
                  label="Stock Requests"
                  isActive={
                    pathname.startsWith("/dashboard/orders/stock-requests") ||
                    pathname.startsWith("/dashboard/new-item-requests")
                  }
                />
              )}
              {canViewOrders && (
                <NavItem href="/dashboard/orders/pos-orders" icon={ShoppingBag} label="POS Orders" isActive={pathname === "/dashboard/orders/pos-orders"} />
              )}
              {canManageBookNotes && (
                <NavItem
                  href="/dashboard/book-notes"
                  icon={NotebookPen}
                  label="Book Notes"
                  isActive={pathname === "/dashboard/book-notes"}
                />
              )}
              {canReadBookNotes && (
                <NavItem
                  href="/dashboard/book-notes/review"
                  icon={Scale}
                  label="Book Notes (Finance)"
                  isActive={pathname === "/dashboard/book-notes/review"}
                />
              )}
              {canViewCitypakOverdue && (
                <NavItem
                  href="/dashboard/orders/citypak-overdue"
                  icon={Truck}
                  label="CityPak Overdue"
                  isActive={pathname === "/dashboard/orders/citypak-overdue"}
                />
              )}
              {canViewReturns && (
                <NavItem href="/dashboard/returns" icon={PackageCheck} label="Returned Orders" isActive={pathname === "/dashboard/returns"} />
              )}
              {canViewExchanges && (
                <NavItem href="/dashboard/exchanges" icon={RefreshCw} label="Exchanges" isActive={pathname === "/dashboard/exchanges"} />
              )}
              {canCreateManualOrder && (
                <NavItem href="/dashboard/orders/create" icon={Plus} label="Create Manual Order" isActive={pathname === "/dashboard/orders/create"} />
              )}
              {fulfillmentHref && (
                <NavItem href={fulfillmentHref} icon={PackageCheck} label="Fulfillment" isActive={pathname.startsWith("/dashboard/fulfillment")} />
              )}
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {canViewContacts && (
          <SidebarGroup>
            <SidebarGroupLabel>Contacts</SidebarGroupLabel>
            <SidebarGroupContent>
              {canViewCustomerInsight && (
                <NavItem
                  href="/dashboard/customer-insight"
                  icon={UserSearch}
                  label="Customer Insight"
                  isActive={pathname === "/dashboard/customer-insight"}
                />
              )}
              {canRegisterUsers && (
                <NavItem
                  href="/dashboard/register-users"
                  icon={UserPlus}
                  label="Register new users"
                  isActive={pathname === "/dashboard/register-users"}
                />
              )}
              {canViewContactMaster && (
                <NavItem
                  href="/dashboard/contacts"
                  icon={ContactRound}
                  label="Contact Master"
                  isActive={pathname === "/dashboard/contacts"}
                />
              )}
              {canViewContactUpdates && (
                <NavItem
                  href="/dashboard/contacts/contact-updates"
                  icon={ContactRound}
                  label="Contact Updates"
                  isActive={pathname === "/dashboard/contacts/contact-updates"}
                />
              )}
              {canViewEmailCleanup && (
                <NavItem
                  href="/dashboard/contacts/email-cleanup"
                  icon={ContactRound}
                  label="Email cleanup"
                  isActive={pathname === "/dashboard/contacts/email-cleanup"}
                />
              )}
              {canViewSupplementImport && (
                <NavItem
                  href="/dashboard/contacts/supplement-import"
                  icon={FileSpreadsheet}
                  label="Supplement contact import"
                  isActive={pathname === "/dashboard/contacts/supplement-import"}
                />
              )}
              {canViewContactAllocation && (
                <NavItem
                  href="/dashboard/contacts/allocation"
                  icon={ContactRound}
                  label="Contact Allocation"
                  isActive={pathname === "/dashboard/contacts/allocation"}
                />
              )}
              {canViewMerchantReviews && (
                <NavItem
                  href="/dashboard/contacts/reviews"
                  icon={ContactRound}
                  label="Merchant Reviews"
                  isActive={pathname === "/dashboard/contacts/reviews"}
                />
              )}
              {canViewOutletReviews && (
                <NavItem
                  href="/dashboard/contacts/outlet-reviews"
                  icon={Store}
                  label="Outlet Reviews"
                  isActive={pathname === "/dashboard/contacts/outlet-reviews"}
                />
              )}
              {/* Route is /dashboard/consultation-insights, so this block can move to Reports as-is. */}
              {canViewConsultationInsights && (
                <NavItem
                  href="/dashboard/consultation-insights"
                  icon={Stethoscope}
                  label="Consultation Insights"
                  isActive={pathname === "/dashboard/consultation-insights"}
                />
              )}
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {canViewCustomerMap && (
          <SidebarGroup>
            <SidebarGroupLabel>Customer Analysis</SidebarGroupLabel>
            <SidebarGroupContent>
              <NavItem
                href="/dashboard/customer-analysis/customer-map"
                icon={MapPinned}
                label="Customer Map"
                isActive={pathname === "/dashboard/customer-analysis/customer-map"}
              />
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {(canViewMetaAds || canViewReports || canViewUtilityDumps || canViewAudit || canViewFailedWebhooks || canViewStockComparer || canViewCallFollowUpLogs) && (
          <SidebarGroup>
            <SidebarGroupLabel>Reports</SidebarGroupLabel>
            <SidebarGroupContent>
              {canViewFailedWebhooks && (
                <NavItem
                  href="/dashboard/orders/failed-webhooks"
                  icon={MessageSquareWarning}
                  label="Failed Webhooks"
                  isActive={pathname === "/dashboard/orders/failed-webhooks"}
                />
              )}
              {canViewFailedWebhooks && (
                <NavItem
                  href="/dashboard/orders/failed-erp-syncs"
                  icon={AlertCircle}
                  label="Failed ERP Syncs"
                  isActive={pathname === "/dashboard/orders/failed-erp-syncs"}
                />
              )}
              {canViewReports && (
                <NavItem
                  href="/dashboard/reports"
                  icon={FileText}
                  label="Dump Reports"
                  isActive={pathname === "/dashboard/reports"}
                />
              )}
              {canViewUtilityDumps && (
                <NavItem
                  href="/dashboard/utility-dumps"
                  icon={FileText}
                  label="Utility Dumps"
                  isActive={pathname === "/dashboard/utility-dumps"}
                />
              )}
              {canViewStockComparer && (
                <NavItem
                  href="/dashboard/purchasing/stock-comparer"
                  icon={FileSpreadsheet}
                  label="Stock Comparer"
                  isActive={pathname === "/dashboard/purchasing/stock-comparer"}
                />
              )}
              {canViewSupplierPayables && (
                <NavItem
                  href="/dashboard/reports/supplier-payables"
                  icon={FileText}
                  label="Supplier Payables"
                  isActive={pathname === "/dashboard/reports/supplier-payables"}
                />
              )}
              {canViewReceivableOutstanding && (
                <NavItem
                  href="/dashboard/reports/receivable-outstanding"
                  icon={FileText}
                  label="Receivable Outstanding"
                  isActive={pathname === "/dashboard/reports/receivable-outstanding"}
                />
              )}
              {canViewSalesReport && (
                <NavItem
                  href="/dashboard/sales-report"
                  icon={TrendingUp}
                  label="Sales Report"
                  isActive={pathname === "/dashboard/sales-report"}
                />
              )}
              {canViewMetaAds && (
                <NavItem href="/dashboard/reports/meta-ads" icon={TrendingUp} label="Meta Ads Reports" isActive={pathname === "/dashboard/reports/meta-ads"} />
              )}
              {canViewReports && (
                <NavItem
                  href="/dashboard/koko-tally"
                  icon={Calculator}
                  label="Koko Tally"
                  isActive={pathname === "/dashboard/koko-tally"}
                />
              )}
              {canViewAudit && (
                <NavItem
                  href="/dashboard/audit"
                  icon={History}
                  label="Audit Trail"
                  isActive={pathname === "/dashboard/audit" || pathname.startsWith("/dashboard/audit/")}
                />
              )}
              {canViewAudit && hasOgf && (
                <NavItem
                  href="/dashboard/ogf-logs"
                  icon={SendHorizonal}
                  label="OGF & Sales Logs"
                  isActive={pathname === "/dashboard/ogf-logs"}
                />
              )}
              {(canViewAudit || canViewCallFollowUpLogs) && (
                <NavItem
                  href="/dashboard/email-logs"
                  icon={Mail}
                  label={canViewAudit ? "Email Logs" : "Call Follow-up Mail Logs"}
                  isActive={pathname === "/dashboard/email-logs"}
                />
              )}
              {canViewAudit && !hasOgf && (
                <NavItem
                  href="/dashboard/sales-sms-logs"
                  icon={SendHorizonal}
                  label="Sales SMS Logs"
                  isActive={
                    pathname === "/dashboard/sales-sms-logs" ||
                    pathname.startsWith("/dashboard/sales-sms-logs/")
                  }
                />
              )}
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {canViewSettings && (
          <SidebarGroup>
            <SidebarGroupLabel>General Settings</SidebarGroupLabel>
            <SidebarGroupContent>
              {(canViewCompanySettings || canViewSuppliersSettings) && (
                <NavItem href="/dashboard/settings" icon={Settings} label="Settings" isActive={pathname === "/dashboard/settings"} />
              )}
              {canViewEmailTemplates && (
                <NavItem href="/dashboard/settings/email-templates" icon={Mail} label="Email Templates" isActive={pathname === "/dashboard/settings/email-templates"} />
              )}
              {canViewSmsSettings && (
                <NavItem href="/dashboard/settings/sms-templates" icon={MessageSquare} label="SMS Templates" isActive={pathname === "/dashboard/settings/sms-templates"} />
              )}
              {canViewSmsSettings && (
                <NavItem href="/dashboard/settings/sms-notifications" icon={MessageSquare} label="SMS Notifications" isActive={pathname === "/dashboard/settings/sms-notifications"} />
              )}
              {canViewFulfillmentSettings && (
                <NavItem href="/dashboard/settings/fulfillment" icon={PackageCheck} label="Fulfillment Data" isActive={pathname === "/dashboard/settings/fulfillment"} />
              )}
              {canViewContactAllocationSettings && (
                <NavItem
                  href="/dashboard/settings/contact-allocation"
                  icon={BookUser}
                  label="Contact Allocation Options"
                  isActive={pathname === "/dashboard/settings/contact-allocation"}
                />
              )}
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {canViewStickers && (
          <SidebarGroup>
            <SidebarGroupLabel>Stickers</SidebarGroupLabel>
            <SidebarGroupContent>
              {(canStickerBatch || canStickerPrint) && (
                <NavItem
                  href="/dashboard/sticker-batch"
                  icon={Sticker}
                  label="Batch & Print"
                  isActive={
                    pathname === "/dashboard/sticker-batch" ||
                    pathname === "/dashboard/sticker-print"
                  }
                />
              )}
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {(canViewProductManagement || canViewItemCreation) && (
          <SidebarGroup>
            <SidebarGroupLabel>Product Management</SidebarGroupLabel>
            <SidebarGroupContent>
              {canViewProducts && (
                <NavItem href="/dashboard/products/items" icon={Package} label="Items" isActive={pathname === "/dashboard/products/items"} />
              )}
              {canViewVatStatus && (
                <NavItem
                  href="/dashboard/products/vat-status"
                  icon={BadgeCheck}
                  label="Order Availability"
                  isActive={pathname === "/dashboard/products/vat-status"}
                />
              )}
              {canViewItemCreation && (
                <NavItem href="/dashboard/products/item-creation" icon={ClipboardCheck} label="Item Creation" isActive={pathname.startsWith("/dashboard/products/item-creation")} />
              )}
              {canViewSeoContent && (
                <NavItem href="/dashboard/products/seo" icon={SearchCheck} label="SEO Content" isActive={pathname === "/dashboard/products/seo"} />
              )}
              {canViewProducts && (
                <NavItem href="/dashboard/products/vendors-categories" icon={Tags} label="Vendors & Categories" isActive={pathname === "/dashboard/products/vendors-categories"} />
              )}
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {(canViewDiscontinuedItems || canViewExcludedSkus) && (
          <SidebarGroup>
            <SidebarGroupLabel>Discontinued Items</SidebarGroupLabel>
            <SidebarGroupContent>
              {canViewDiscontinuedItems && (
                <NavItem
                  href="/dashboard/discontinued-items/item-drafting"
                  icon={PackageX}
                  label="Item Drafting"
                  isActive={pathname === "/dashboard/discontinued-items/item-drafting"}
                />
              )}
              {canViewExcludedSkus && (
                <NavItem
                  href="/dashboard/discontinued-items/excluded-skus"
                  icon={ListX}
                  label="Excluded SKUs"
                  isActive={pathname === "/dashboard/discontinued-items/excluded-skus"}
                />
              )}
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {canViewPurchasing && (
          <SidebarGroup>
            <SidebarGroupLabel>Purchasing</SidebarGroupLabel>
            <SidebarGroupContent>
              {canViewOsf && (
                <NavItem href="/dashboard/purchasing/osf" icon={ClipboardList} label="Order Support File" isActive={pathname === "/dashboard/purchasing/osf"} />
              )}
              {canViewOsf && (
                <NavItem href="/dashboard/purchasing/rop-calculation" icon={Calculator} label="ROP Calculation" isActive={pathname === "/dashboard/purchasing/rop-calculation"} />
              )}
              {canViewPurchasingTools && (
                <NavItem href="/dashboard/purchasing/calculator" icon={Calculator} label="SKU Calculator" isActive={pathname === "/dashboard/purchasing/calculator"} />
              )}
              {(canViewPurchaseHistory || canViewHighRisk) && (
                <NavItem
                  href="/dashboard/purchasing/purchase-history"
                  icon={History}
                  label={canViewPurchaseHistory ? "Purchase History" : "High Risk Items"}
                  isActive={pathname === "/dashboard/purchasing/purchase-history"}
                />
              )}
              {canViewItemTrends && (
                <NavItem
                  href="/dashboard/purchasing/item-trends"
                  icon={TrendingUp}
                  label="Item Trends"
                  isActive={pathname === "/dashboard/purchasing/item-trends"}
                />
              )}
              {canViewMarketPrices && (
                <NavItem
                  href="/dashboard/purchasing/market-prices"
                  icon={Scale}
                  label="Market Prices"
                  isActive={pathname === "/dashboard/purchasing/market-prices"}
                />
              )}
              {canViewPriceUpdates && (
                <NavItem
                  href="/dashboard/purchasing/price-updates"
                  icon={Tags}
                  label="Price Updates"
                  isActive={pathname.startsWith("/dashboard/purchasing/price-updates")}
                />
              )}
              {canViewGrn && (
                <NavItem
                  href="/dashboard/purchasing/grn"
                  icon={ReceiptText}
                  label="GRN"
                  isActive={pathname === "/dashboard/purchasing/grn"}
                />
              )}
              {canViewGrnStorage && (
                <NavItem href="/dashboard/purchasing/grn-storage" icon={FolderArchive} label="GRN Storage" isActive={pathname.startsWith("/dashboard/purchasing/grn-storage")} />
              )}
              {canViewSalesBudget && (
                <NavItem
                  href="/dashboard/purchasing/sales-budget"
                  icon={Target}
                  label="Sales Budget"
                  isActive={pathname === "/dashboard/purchasing/sales-budget"}
                />
              )}
              {canViewStockHealth && (
                <NavItem
                  href="/dashboard/purchasing/stock-health"
                  icon={HeartPulse}
                  label="Stock Health"
                  isActive={pathname === "/dashboard/purchasing/stock-health"}
                  />
              )}
              {canAdminNewItemRequests && (
                <NavItem
                  href="/dashboard/orders/stock-requests?tab=new-items"
                  icon={ClipboardList}
                  label="New item requests"
                  isActive={onNewItemRequestsTab}
                />
              )}
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {canViewStore && (
          <SidebarGroup>
            <SidebarGroupLabel>Store</SidebarGroupLabel>
            <SidebarGroupContent>
              {canViewStoreAllocation && (
                <NavItem
                  href="/dashboard/store/allocation"
                  icon={Store}
                  label="Location allocation"
                  isActive={pathname === "/dashboard/store/allocation"}
                />
              )}
              {canViewStoreStockCount && (
                <NavItem
                  href="/dashboard/store/stock-count"
                  icon={ClipboardList}
                  label="Stock count"
                  isActive={pathname === "/dashboard/store/stock-count"}
                />
              )}
              {canViewMaterialTransfer && (
                <NavItem
                  href="/dashboard/store/material-transfer"
                  icon={ArrowLeftRight}
                  label="Material transfer"
                  isActive={pathname === "/dashboard/store/material-transfer"}
                />
              )}
              {canViewShopStockStatus && (
                <NavItem
                  href="/dashboard/store/shop-stock-status"
                  icon={Gauge}
                  label="Shop Stock Status"
                  isActive={pathname === "/dashboard/store/shop-stock-status"}
                />
              )}
              {hasOutlet && (
                <NavItem
                  href="/dashboard/store/material-transfer/receive"
                  icon={PackageCheck}
                  label="Receive transfer"
                  isActive={pathname === "/dashboard/store/material-transfer/receive"}
                />
              )}
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {(canViewShops || canConnectShops) && (
          <SidebarGroup>
            <SidebarGroupLabel>Google shops</SidebarGroupLabel>
            <SidebarGroupContent>
              {canConnectShops && (
                <NavItem href="/dashboard/google-shops/connect" icon={Store} label="Connect" isActive={pathname === "/dashboard/google-shops/connect"} />
              )}
              {canViewShops && ([
                ["", "Overview", LayoutDashboard],
                ["new", "New scan", MapPinned],
                ["scans", "Scan history", History],
                ["reviews", "Reviews", MessageSquare],
                ["posts", "Create post", Plus],
                ["scheduled-posts", "Manage posts", ClipboardList],
                ["performance", "Performance", TrendingUp],
                ["review-counter", "Review counter", Calculator],
              ] as const).map(([section, label, icon]) => {
                if (!canManageShops && (section === "new" || section === "posts")) return null;
                const href = "/dashboard/google-shops" + (section ? "/" + section : "");
                return <NavItem key={href} href={href} icon={icon} label={label} isActive={pathname === href} />;
              })}
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>
      <SidebarFooter>
        <UserMenu user={user} />
      </SidebarFooter>
    </Sidebar>
  );
}
