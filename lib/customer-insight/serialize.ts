import { cityForDisplay } from "@/lib/customer-insight/city";
import { osRegBadgeDto } from "@/lib/register-users/badge";
import { buildLoyaltyDto } from "@/lib/customer-insight/loyalty-tier";
import { buildProgressBarDto } from "@/lib/customer-insight/progress-bar";
import { pendingLoyaltySuggestion } from "@/lib/customer-insight/loyalty-outreach";
import type {
  CancellationDto,
  ContactInsightDto,
  ContactRemovedEmailDto,
  CustomerInsightDto,
  FrequencyDto,
  InvoicePaginationDto,
  InsightVisibility,
  LoyaltyAssignmentDto,
  LoyaltyDto,
  HistoryScopeDto,
  SeriesPointDto,
  TopItemDto,
  UnifiedInvoiceRowDto,
} from "@/lib/customer-insight/types";
import { toLimitedInsightDto } from "@/lib/customer-insight/visibility";

export function serializeContactInsight(input: {
  id: string;
  name: string;
  phoneNumber: string | null;
  phones: string[];
  email: string | null;
  gender?: string | null;
  language?: string | null;
  address?: string | null;
  city?: string | null;
  birthYear?: number | null;
  birthMonth?: number | null;
  birthDay?: number | null;
  assignedMerchant?: string | null;
  category?: string | null;
  lastPurchaseAt?: Date | string | null;
  osRegLocation?: string | null;
  osRegBadgeStart?: Date | string | null;
  osRegBadgeEnd?: Date | string | null;
  removedEmails?: Array<{
    email: string;
    reason: string;
    removedAt: Date | string;
  }>;
}): ContactInsightDto {
  return {
    id: input.id,
    name: input.name,
    phoneNumber: input.phoneNumber,
    phones: input.phones,
    email: input.email,
    gender: input.gender ?? null,
    language: input.language ?? null,
    address: input.address ?? null,
    city: cityForDisplay(input.city),
    birthYear: input.birthYear ?? null,
    birthMonth: input.birthMonth ?? null,
    birthDay: input.birthDay ?? null,
    assignedMerchant: input.assignedMerchant ?? null,
    category: input.category ?? null,
    lastPurchaseAt:
      input.lastPurchaseAt instanceof Date
        ? input.lastPurchaseAt.toISOString()
        : typeof input.lastPurchaseAt === "string" && input.lastPurchaseAt
          ? input.lastPurchaseAt
          : null,
    osRegBadge: osRegBadgeDto(
      input.osRegLocation,
      input.osRegBadgeStart instanceof Date
        ? input.osRegBadgeStart
        : input.osRegBadgeStart
          ? new Date(input.osRegBadgeStart)
          : null,
      input.osRegBadgeEnd instanceof Date
        ? input.osRegBadgeEnd
        : input.osRegBadgeEnd
          ? new Date(input.osRegBadgeEnd)
          : null,
    ),
    removedEmails: (input.removedEmails ?? [])
      .map((row): ContactRemovedEmailDto | null => {
        if (
          row.reason !== "cosmetics_pattern" &&
          row.reason !== "invalid" &&
          row.reason !== "shared_merchant"
        ) {
          return null;
        }
        return {
          email: row.email,
          reason: row.reason,
          removedAt:
            row.removedAt instanceof Date
              ? row.removedAt.toISOString()
              : String(row.removedAt),
        };
      })
      .filter((row): row is ContactRemovedEmailDto => row != null),
  };
}

export function serializeLoyalty(lifetimeTotal: number, currency = "LKR"): LoyaltyDto {
  return buildLoyaltyDto(lifetimeTotal, currency);
}

export function buildCustomerInsightDto(input: {
  visibility: InsightVisibility;
  assignedMerchant: string | null;
  contact: ContactInsightDto;
  loyalty: LoyaltyDto;
  frequency: FrequencyDto;
  cancellation: CancellationDto;
  topItems: TopItemDto[];
  series: SeriesPointDto[];
  chartsAvailable: boolean;
  invoices: UnifiedInvoiceRowDto[];
  invoicePagination: InvoicePaginationDto;
  lastContactedAt?: string | null;
  canEditProfile?: boolean;
  canMarkContacted?: boolean;
  loyaltyAssignment?: LoyaltyAssignmentDto | null;
  manualLoyaltyTiers?: Array<"gold" | "platinum">;
  loyaltyOutreachStatus?: CustomerInsightDto["loyaltyOutreachStatus"];
  loyaltyNotInterestedReason?: string | null;
  historyScope?: HistoryScopeDto | null;
}): CustomerInsightDto {
  const eligibility = pendingLoyaltySuggestion(
    input.loyaltyAssignment?.tier ?? null,
    input.loyalty.lifetimeTotal
  );
  const owner: CustomerInsightDto = {
    visibility: "owner",
    assignedMerchant: input.assignedMerchant,
    contact: input.contact,
    loyalty: input.loyalty,
    frequency: input.frequency,
    cancellation: input.cancellation,
    topItems: input.topItems,
    series: input.series,
    chartsAvailable: input.chartsAvailable,
    progressBar: buildProgressBarDto(input.loyalty.lifetimeTotal),
    lastContactedAt: input.lastContactedAt ?? null,
    canEditProfile: input.canEditProfile ?? true,
    canMarkContacted: input.canMarkContacted ?? true,
    loyaltyAssignment: input.loyaltyAssignment ?? null,
    manualLoyaltyTiers: input.manualLoyaltyTiers ?? [],
    loyaltyEligibility: eligibility,
    loyaltyOutreachStatus: input.loyaltyOutreachStatus ?? null,
    loyaltyNotInterestedReason: input.loyaltyNotInterestedReason ?? null,
    invoices: input.invoices,
    invoicePagination: input.invoicePagination,
    historyScope: input.historyScope ?? null,
  };

  if (input.visibility === "limited") {
    return toLimitedInsightDto(owner);
  }
  return owner;
}
