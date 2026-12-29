import { z } from "zod";

import { cuidSchema, LIMITS, trimmedString } from "@/lib/validation";

const columnKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9_]+$/, "column key must be lowercase slug [a-z0-9_]+");

export const osfColumnUpsertSchema = z.object({
  columns: z
    .array(
      z.object({
        key: columnKeySchema,
        label: trimmedString(1, LIMITS.locationShortName.max),
        companyLocationId: cuidSchema.nullable().optional(),
        erpnextInstanceId: cuidSchema.nullable().optional(),
        erpCompany: trimmedString(1, 140).nullable().optional(),
        directWarehouses: z.array(trimmedString(1, 200)).max(50).optional(),
        includeInStock: z.boolean().optional().default(true),
        includeInRop: z.boolean().optional().default(true),
        warehouseType: z.enum(["ONLINE", "OUTLET"]).nullable().optional(),
        onlinePriority: z.number().int().min(1).max(100).nullable().optional(),
        allocationPriority: z.number().int().min(1).max(100).optional().default(2),
        sortOrder: z.number().int().min(0).max(10_000).optional().default(0),
        active: z.boolean().optional().default(true),
      }),
    )
    .max(100),
});

export const osfBuyerUpsertSchema = z.object({
  buyers: z
    .array(
      z.object({
        name: trimmedString(1, 100),
        brands: z.array(trimmedString(1, 200)).max(500).optional().default([]),
        sortOrder: z.number().int().min(0).max(10_000).optional().default(0),
        active: z.boolean().optional().default(true),
      }),
    )
    .max(100),
});

export const osfProfilePatchSchema = z.object({
  shopAvailability: z.enum(["allowed", "not_allowed"]).nullable().optional(),
  ogfPrice: z
    .union([z.number().finite().min(0).max(1_000_000), z.null()])
    .optional(),
  targetPurchaseRate: z
    .union([z.number().finite().min(0).max(1_000_000), z.null()])
    .optional(),
  reorderThresholdPercent: z
    .union([z.number().int().min(1).max(100), z.null()])
    .optional(),
  note: trimmedString(0, LIMITS.description.max).nullable().optional(),
  rops: z
    .record(
      columnKeySchema,
      z.union([z.number().int().min(0).max(1_000_000), z.null()]),
    )
    .optional(),
});

export const osfVariantSchema = z.enum(["main", "vat", "non_vat"]);

export const osfGenerateBodySchema = z.object({
  salesMonth: z
    .string()
    .regex(/^\d{4}-\d{2}$/, "salesMonth must be YYYY-MM"),
  asOfDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "asOfDate must be YYYY-MM-DD")
    .optional(),
  /** Main = full catalog; vat / non_vat partition by ERP Product Priority Vat. */
  osfVariant: osfVariantSchema.optional().default("main"),
  includeInactive: z.boolean().optional().default(false),
  belowThresholdOnly: z.boolean().optional().default(false),
  /** Include only SKUs with assigned ROP and stock/ROP % strictly below this value. */
  maxStockPctOfRop: z.number().min(1).max(100).optional(),
  vendorIds: z.array(cuidSchema).max(100).optional(),
  itemStatusCategories: z.array(trimmedString(1, 80)).max(50).optional(),
  skuPrefix: trimmedString(1, LIMITS.sku.max).optional(),
});

export type OsfColumnUpsertInput = z.infer<typeof osfColumnUpsertSchema>;
export type OsfBuyerUpsertInput = z.infer<typeof osfBuyerUpsertSchema>;
export type OsfProfilePatchInput = z.infer<typeof osfProfilePatchSchema>;
export type OsfGenerateBodyInput = z.infer<typeof osfGenerateBodySchema>;

export const osfBelowThresholdQuerySchema = z.object({
  percent: z.coerce.number().min(1).max(100),
  q: trimmedString(0, LIMITS.sku.max).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional().default(200),
});

export type OsfBelowThresholdQuery = z.infer<typeof osfBelowThresholdQuerySchema>;

const osfColumnAccessKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(120);

export const osfColumnAccessAssignmentSchema = z.object({
  userId: cuidSchema,
  columnKeys: z.array(osfColumnAccessKeySchema).max(500),
});

export const osfColumnAccessPutSchema = z.object({
  osfVariant: osfVariantSchema.default("main"),
  assignments: z.array(osfColumnAccessAssignmentSchema).min(1).max(200),
});

/** Query for GET /api/admin/osf/column-access */
export const osfColumnAccessQuerySchema = z.object({
  osfVariant: osfVariantSchema.optional().default("main"),
});

export type OsfColumnAccessPutInput = z.infer<typeof osfColumnAccessPutSchema>;

/** Exact SKU query for purchasing supplier-compare / sku detail endpoints. */
export const purchasingSkuQuerySchema = z.object({
  sku: trimmedString(1, LIMITS.sku.max),
});

const osfAsOfDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "asOfDate must be YYYY-MM-DD");

export const osfAssistPageDataQuerySchema = z.object({
  asOfDate: osfAsOfDateSchema.optional(),
  /** `priority` (default): filter by ERP priority. `top_sales`: ignore priority, rank by last-30-days sales. */
  mode: z.enum(["priority", "top_sales"]).optional().default("priority"),
  priority: trimmedString(0, 80).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  q: trimmedString(0, LIMITS.sku.max).optional(),
});

export const osfAssistRopsPutSchema = z.object({
  items: z
    .array(
      z.object({
        sku: trimmedString(1, LIMITS.sku.max),
        ropQty: z.number().int().min(0).max(1_000_000),
      }),
    )
    .min(1)
    .max(200),
});

export type OsfAssistPageDataQuery = z.infer<typeof osfAssistPageDataQuerySchema>;
export type OsfAssistRopsPutInput = z.infer<typeof osfAssistRopsPutSchema>;

const osfSupplierOrdersAllocationSchema = z.object({
  supplierId: cuidSchema.optional(),
  supplierName: trimmedString(1, LIMITS.supplierName.max),
  qty: z.number().finite().min(0).max(1_000_000),
});

const osfSupplierOrdersRowSchema = z.object({
  sku: trimmedString(1, LIMITS.sku.max),
  description: trimmedString(0, LIMITS.productTitle.max),
  reorderQty: z.number().finite().min(0).max(1_000_000),
  allocations: z.array(osfSupplierOrdersAllocationSchema).max(100),
});

export const osfSupplierOrdersPageDataQuerySchema = z.object({
  priority: trimmedString(0, 80).optional(),
});

export const osfSupplierOrdersItemsQuerySchema = z.object({
  q: trimmedString(0, LIMITS.sku.max).optional(),
  vendorId: cuidSchema.optional(),
  priority: trimmedString(0, 80).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(200).optional().default(50),
});

export const osfSupplierOrdersSuppliersQuerySchema = z.object({
  sku: trimmedString(1, LIMITS.sku.max),
});

export const osfSupplierOrdersGenerateBodySchema = z.object({
  rows: z.array(osfSupplierOrdersRowSchema).min(1).max(500),
});

/** Phase G: validate the draft before preparing an immutable Portal transfer. */
export const osfSupplierOrdersSendBodySchema = z.object({
  rows: z.array(osfSupplierOrdersRowSchema).min(1).max(500),
  vendorId: cuidSchema.optional(),
  priority: trimmedString(0, 80).optional(),
});

export const osfSupplierOrdersRetryBodySchema = z.strictObject({
  retryTicket: z.string().min(38).max(3_000_000).regex(/^[A-Za-z0-9_-]+$/),
});

export type OsfSupplierOrdersPageDataQuery = z.infer<typeof osfSupplierOrdersPageDataQuerySchema>;
export type OsfSupplierOrdersItemsQuery = z.infer<typeof osfSupplierOrdersItemsQuerySchema>;
export type OsfSupplierOrdersSuppliersQuery = z.infer<typeof osfSupplierOrdersSuppliersQuerySchema>;
export type OsfSupplierOrdersGenerateBodyInput = z.infer<typeof osfSupplierOrdersGenerateBodySchema>;
export type OsfSupplierOrdersSendBodyInput = z.infer<typeof osfSupplierOrdersSendBodySchema>;

export const vaultOsfGenerateBodySchema = z.object({
  asOfDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "asOfDate must be YYYY-MM-DD")
    .optional(),
});

export const vaultOsfSalesHistoryQuerySchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "month must be YYYY-MM"),
});

export type VaultOsfGenerateBodyInput = z.infer<typeof vaultOsfGenerateBodySchema>;
export type VaultOsfSalesHistoryQuery = z.infer<typeof vaultOsfSalesHistoryQuerySchema>;

const purchaseHistoryYmd = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date format");

export const purchaseHistoryQuerySchema = z.object({
  from: purchaseHistoryYmd,
  to: purchaseHistoryYmd,
  sku: trimmedString(0, LIMITS.sku.max).optional(),
  commonSku: trimmedString(0, LIMITS.sku.max).optional(),
  supplier: trimmedString(0, 200).optional(),
  brand: trimmedString(0, 200).optional(),
  description: trimmedString(0, LIMITS.productTitle.max).optional(),
  priority: trimmedString(0, 80).optional(),
  company: trimmedString(0, 200).optional(),
  companies: trimmedString(0, 800).optional(),
  country: trimmedString(0, 120).optional(),
  marginBelow: z.preprocess(
    (value) => (value === "" || value == null ? undefined : value),
    z.coerce.number().min(0).max(100).optional(),
  ),
  erpSlot: z.enum(["ERP1", "ERP2"]).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional().default(0),
  limit: z.coerce.number().int().min(1).max(500).optional().default(200),
});

export type PurchaseHistoryQuery = z.infer<typeof purchaseHistoryQuerySchema>;
