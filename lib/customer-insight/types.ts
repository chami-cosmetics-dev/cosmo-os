/** Shared DTOs for merchant Customer Insight (contracts/insight-allocation-loyalty.md). */

export type LoyaltyTierKey = "standard" | "gold" | "platinum";

export type LoyaltyOutreachStatus =
  | "eligible"
  | "contacted"
  | "responded"
  | "not_responded"
  | "not_interested"
  | "assigned";

export type ContactEventOutcome =
  | "general"
  | "loyalty_informed"
  | "responded"
  | "not_responded"
  | "not_interested";

export type LoyaltyAssignmentDto = {
  tier: "gold" | "platinum";
  assignedAt: string;
  assignedByName: string | null;
  assignedByUserId: string | null;
  /** Present when this assignment was a manual override. */
  reason: string | null;
};

export type LoyaltyThresholds = {
  goldMin: number;
  platinumMin: number;
};

export type LoyaltyDto = {
  key: LoyaltyTierKey;
  label: string;
  code: "loyalcs" | "loyalcs2" | null;
  lifetimeTotal: number;
  currency: string;
  thresholds: LoyaltyThresholds;
};

export type InsightVisibility = "owner" | "limited";

export type SearchMatchDto = {
  id: string;
  name: string;
  phoneNumber: string | null;
  email: string | null;
  assignedMerchant: string | null;
  loyaltyAssignedTier: "gold" | "platinum" | null;
  suggestedTier: "gold" | "platinum" | null;
  suggestionKind: "new" | "upgrade" | null;
  osRegBadge: { location: string } | null;
};

export type LoyaltyEligibilityDto = {
  suggestedTier: "gold" | "platinum";
  kind: "new" | "upgrade";
  currentAssigned: "gold" | "platinum" | null;
};

export type ContactInsightDto = {
  id: string;
  name: string;
  phoneNumber: string | null;
  phones: string[];
  email: string | null;
  gender: string | null;
  language: string | null;
  address: string | null;
  city: string | null;
  birthYear: number | null;
  birthMonth: number | null;
  birthDay: number | null;
  assignedMerchant: string | null;
  category: string | null;
  /** Newest completed Cosmo order or Adapt invoice ISO timestamp, or null. */
  lastPurchaseAt: string | null;
  osRegBadge: { location: string } | null;
  /** Admin / Insight admin view only — emails cleared by cleanup. */
  removedEmails?: ContactRemovedEmailDto[];
};

export type ContactRemovedEmailDto = {
  email: string;
  reason: "invalid" | "cosmetics_pattern" | "shared_merchant";
  removedAt: string;
};

export type FrequencyDto = {
  orderCount: number;
  firstOrderAt: string | null;
  lastOrderAt: string | null;
  avgDaysBetweenOrders: number | null;
};

export type CancellationDto = {
  cancelledCount: number;
  /** Placed Cosmo orders + Adapt invoices, including cancelled/voided. */
  orderCount: number;
  /** cancelledCount / orderCount * 100, one decimal. 0 when no orders. */
  percent: number;
};

export type TopItemDto = {
  name: string;
  quantity: number;
  spend: number;
};

export type SeriesPointDto = {
  month: string;
  spend: number;
  orderCount: number;
};

export type UnifiedInvoiceSource = "order" | "adapt";

export type InvoiceLineDto = {
  id: string;
  productTitle: string;
  variantTitle: string | null;
  sku: string | null;
  quantity: number;
  /** Unit price as string (Contact Master purchase table style). */
  price: string;
  brand?: string | null;
  /** ERP Product Priority (ERP1 / ERP2 merged). */
  priority?: string | null;
  /** ERP Item Manufacturing Tax Status (Vat / Non Vat). */
  vatStatus?: string | null;
};

export type UnifiedInvoiceRowDto = {
  id: string;
  source: UnifiedInvoiceSource;
  date: string;
  reference: string;
  /** Secondary label under Order (order number / Adapt / Supplement import). */
  secondaryLabel: string | null;
  /** Present on purchase-history invoices. Orders omit it. */
  origin?: "adapt" | "vault_supplement_import" | "vault_file_import";
  status: string;
  financialStatus: string | null;
  fulfillmentStatus: string | null;
  amount: number;
  currency: string;
  includedInLoyaltyTotal: boolean;
  /** Cosmo order id when source is order; null for Adapt. */
  orderId: string | null;
  /** Shop / outlet where the order was placed. */
  locationName: string | null;
  /** Customer discount coupon (e.g. SV20), if any. */
  discountCouponCode: string | null;
  /** Merchant tracking coupon (e.g. MER91), if any. */
  merchantCouponCode: string | null;
  /** Merchant who placed / owned the sale (Adapt KnownName or Cosmo assigned merchant). */
  merchantName: string | null;
  lineItems: InvoiceLineDto[];
};

export type InvoicePaginationDto = {
  page: number;
  pageSize: number;
  total: number;
};

export type HistoryScopeDto = {
  brands: string[];
  items: string[];
  scopedSpend: number;
};

export type ProgressBarDto = {
  currentTotal: number;
  goldMin: number;
  platinumMin: number;
  amountToNext: number;
  tier: LoyaltyTierKey;
};

/** Full owner insight, or limited fields when visibility is "limited".
 * Limited (exact lookup of another merchant's contact): name, phone, email, loyalty, cancellation, invoice lines, top items.
 * Owner-only: full profile, progress, contacted, spend chart, edit.
 */
export type CustomerInsightDto = {
  visibility: InsightVisibility;
  assignedMerchant: string | null;
  loyalty: LoyaltyDto;
  invoices: UnifiedInvoiceRowDto[];
  invoicePagination: InvoicePaginationDto;
  /** When opened from brand/item filters — history charts and invoices are scoped. */
  historyScope?: HistoryScopeDto | null;
  /** Owner / admin only */
  contact?: ContactInsightDto;
  frequency?: FrequencyDto;
  cancellation?: CancellationDto;
  topItems?: TopItemDto[];
  series?: SeriesPointDto[];
  chartsAvailable?: boolean;
  progressBar?: ProgressBarDto;
  lastContactedAt?: string | null;
  canEditProfile?: boolean;
  canMarkContacted?: boolean;
  loyaltyAssignment?: LoyaltyAssignmentDto | null;
  /** Tiers a permitted user may set without spend eligibility. */
  manualLoyaltyTiers?: Array<"gold" | "platinum">;
  /** Spend-based Gold/Platinum action still pending (new assign or Gold→Platinum). */
  loyaltyEligibility?: LoyaltyEligibilityDto | null;
  loyaltyOutreachStatus?: LoyaltyOutreachStatus | null;
  /** Latest not-interested remark, if merchant previously declined loyalty. */
  loyaltyNotInterestedReason?: string | null;
};

export type AllocatedFilterItemDto = {
  contactId: string;
  name: string;
  phoneNumber: string | null;
  lifetimeTotal: number;
  /** Present when brand filter is applied — spend on that brand only. */
  brandSpend?: number | null;
  /** Present when item filter is applied — spend on that item only. */
  itemSpend?: number | null;
  loyalty: Pick<LoyaltyDto, "key" | "label" | "code">;
  /**
   * Pending Gold/Platinum action from spend (null when already registered at
   * that tier, or spend below Gold). Distinct from `loyalty` registered badge.
   */
  loyaltyEligibility?: LoyaltyEligibilityDto | null;
  assignedMerchant: string | null;
  /** Newest completed Cosmo order or Adapt invoice ISO timestamp, or null. */
  lastPurchaseAt: string | null;
  /** Earliest completed Cosmo order or Adapt invoice, or null. */
  firstPurchaseAt?: string | null;
  /** Latest non-allocation ContactAllocationUpdate ISO timestamp, or null. */
  lastContactedAt: string | null;
  /** Call outcome. N/A when the contact has never been contacted. */
  callUpdateStatus: string;
  /** ContactMaster.loyaltyOutreachStatus, when set. */
  loyaltyOutreachStatus?: string | null;
  /** Human label for loyaltyOutreachStatus. */
  loyaltyStage?: string | null;
  /** Set when admin OS-register filters are active. */
  osRegKind?: "new" | "already_registered" | null;
};

export type AllocatedFilterResultDto = {
  items: AllocatedFilterItemDto[];
  pagination: InvoicePaginationDto;
};

export const CUSTOMER_INSIGHT_SEARCH_CAP = 10;
export const CUSTOMER_INSIGHT_TOP_ITEMS = 10;
export const CUSTOMER_INSIGHT_CHART_MIN_DOCS = 3;
export const CUSTOMER_INSIGHT_FILTER_PAGE_SIZE_MAX = 50;
