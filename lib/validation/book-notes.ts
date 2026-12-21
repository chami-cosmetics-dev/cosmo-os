import { z } from "zod";

import {
  BOOK_NOTE_ERP_PAYMENT_METHODS,
  missingKokoSplitReference,
  missingMintpaySplitReference,
  normalizeKokoOrderReference,
  normalizeMintpayReference,
} from "@/lib/book-notes/split-lines";
import { cuidSchema, LIMITS, trimmedString } from "@/lib/validation";

const ymdSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date format (YYYY-MM-DD)");

export const BOOK_NOTE_ISSUE_STATUSES = [
  "amount_mismatch",
  "category_mismatch",
  "no_payment_entry_linked",
  "sales_invoice_not_found",
  "no_invoice_number",
  "koko_ref_missing",
  "mintpay_ref_missing",
] as const;

export type BookNoteIssueStatus = (typeof BOOK_NOTE_ISSUE_STATUSES)[number];

const moneySchema = z.coerce
  .number()
  .finite()
  .min(0)
  .transform((n) => Math.round(n * 100) / 100);

export const bookNotePageDataQuerySchema = z.object({
  companyLocationId: cuidSchema.optional(),
  postingDate: ymdSchema.optional(),
  /**
   * Open this exact sheet instead of the caller's own one for the shop/date.
   * Sent when a row is opened from history, so an admin lands on the merchant's
   * sheet rather than starting a second one of their own.
   */
  bookNoteDayId: cuidSchema.optional(),
  /** History search: shop name, posting date, or sales invoice number. */
  q: z.string().trim().max(120).optional(),
});

/** Finance review: shop (optional = all) over a posting-date range. */
export const bookNoteFinanceReviewQuerySchema = z
  .object({
    companyLocationId: cuidSchema.optional(),
    from: ymdSchema,
    to: ymdSchema,
  })
  .superRefine((val, ctx) => {
    if (val.from > val.to) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "from must be on or before to",
        path: ["from"],
      });
    }
  });

/** Live ERP book-note verification issues (both instances). */
export const bookNoteIssuesQuerySchema = z
  .object({
    date_from: ymdSchema.optional(),
    date_to: ymdSchema.optional(),
    status: z.enum(BOOK_NOTE_ISSUE_STATUSES).optional(),
    include_resolved: z
      .union([z.literal("1"), z.literal("true"), z.literal("0"), z.literal("false")])
      .optional()
      .transform((v) => v === "1" || v === "true"),
  })
  .superRefine((val, ctx) => {
    if (val.date_from && val.date_to && val.date_from > val.date_to) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "date_from must be on or before date_to",
        path: ["date_from"],
      });
    }
  });

/** Proxy an ERP private receipt file into Cosmo for finance preview. */
export const bookNoteErpReceiptQuerySchema = z.object({
  instanceId: cuidSchema,
  path: z.string().trim().min(1).max(500),
});

export const bookNoteSuggestionsQuerySchema = z.object({
  companyLocationId: cuidSchema,
  q: trimmedString(2, 120),
  postingDate: ymdSchema.optional(),
});


const chargedAmountSchema = z
  .union([moneySchema, z.literal(""), z.null()])
  .optional()
  .transform((v) => (typeof v === "number" && v > 0 ? v : null));

const bookNoteColumnChargedAmountsSchema = z
  .object({
    cash: chargedAmountSchema,
    card: chargedAmountSchema,
    bankTransfer: chargedAmountSchema,
  })
  .optional()
  .nullable();

const bookNoteSplitLineSchema = z.object({
  paymentMethod: z.enum(BOOK_NOTE_ERP_PAYMENT_METHODS),
  amount: moneySchema,
  chargedAmount: chargedAmountSchema,
  cardLast4: z
    .string()
    .trim()
    .max(4)
    .optional()
    .nullable()
    .transform((v) => {
      const t = (v ?? "").trim();
      return t.length === 0 ? null : t;
    }),
  kokoReference: z
    .string()
    .max(120)
    .optional()
    .nullable()
    .transform((v) => normalizeKokoOrderReference(v)),
  mintpayReference: z
    .string()
    .max(120)
    .optional()
    .nullable()
    .transform((v) => normalizeMintpayReference(v)),
  bankReference: trimmedString(0, 120).optional().nullable(),
});

export const bookNotePutRowSchema = z
  .object({
    idxNo: z.string().trim().max(LIMITS.bookNoteIdxNo.max).default(""),
    salesInvoice: z.string().trim().max(LIMITS.bookNoteSalesInvoice.max),
    cash: moneySchema.default(0),
    card: moneySchema.default(0),
    cardReceiptRefLast4: z
      .string()
      .trim()
      .max(4)
      .optional()
      .nullable()
      .transform((v) => {
        const t = (v ?? "").trim();
        return t.length === 0 ? null : t;
      }),
    koko: moneySchema.default(0),
    kokoReference: z
      .string()
      .max(120)
      .optional()
      .nullable()
      .transform((v) => normalizeKokoOrderReference(v)),
    mintpay: moneySchema.default(0),
    mintpayReference: z
      .string()
      .max(120)
      .optional()
      .nullable()
      .transform((v) => normalizeMintpayReference(v)),
    bankTransfer: moneySchema.default(0),
    specialNote: z
      .string()
      .max(LIMITS.bookNoteSpecialNote.max)
      .optional()
      .nullable()
      .transform((v) => {
        const t = (v ?? "").trim();
        return t.length === 0 ? null : t;
      }),
    splitLines: z.array(bookNoteSplitLineSchema).max(LIMITS.bookNoteSplitLinesMax).optional().nullable(),
    chargedAmounts: bookNoteColumnChargedAmountsSchema,
    orderId: cuidSchema.nullable().optional(),
  })
  .superRefine((row, ctx) => {
    const hasSplit =
      Array.isArray(row.splitLines) && row.splitLines.length > 0;

    if (hasSplit) {
      const positive = row.splitLines!.filter((sl) => sl.amount > 0);
      if (positive.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Split payment row needs at least one line with amount",
          path: ["splitLines"],
        });
      }
      const missingKoko = missingKokoSplitReference(row.splitLines!);
      if (missingKoko != null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "KOKO Order ID is required when a KOKO amount is entered",
          path: ["splitLines", missingKoko, "kokoReference"],
        });
      }
      const missingMintpay = missingMintpaySplitReference(row.splitLines!);
      if (missingMintpay != null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "MintPay Order ID is required when a MintPay amount is entered",
          path: ["splitLines", missingMintpay, "mintpayReference"],
        });
      }
      row.splitLines!.forEach((sl, i) => {
        if (sl.amount <= 0) return;
        if (sl.paymentMethod === "Card" && sl.cardLast4 && !/^\d{4}$/.test(sl.cardLast4)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Card last 4 must be exactly 4 digits",
            path: ["splitLines", i, "cardLast4"],
          });
        }
      });
      return;
    }

    if (row.koko > 0 && !row.kokoReference) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "KOKO Order ID is required when a KOKO amount is entered",
        path: ["kokoReference"],
      });
    }

    if (row.mintpay > 0 && !row.mintpayReference) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "MintPay Order ID is required when a MintPay amount is entered",
        path: ["mintpayReference"],
      });
    }

    if (row.card > 0) {
      if (!row.cardReceiptRefLast4 || !/^\d{4}$/.test(row.cardReceiptRefLast4)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Card receipt last 4 digits required when card amount is entered",
          path: ["cardReceiptRefLast4"],
        });
      }
    } else if (row.cardReceiptRefLast4 && !/^\d{4}$/.test(row.cardReceiptRefLast4)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Card receipt reference must be exactly 4 digits",
        path: ["cardReceiptRefLast4"],
      });
    }
  });

export const bookNotePutBodySchema = z.object({
  companyLocationId: cuidSchema,
  postingDate: ymdSchema,
  /**
   * Save onto this exact sheet. Omitted for a merchant's own book note, which
   * is found by shop + date + submitter; sent when a sheet was opened from a
   * history row so the save lands on that one.
   */
  bookNoteDayId: cuidSchema.optional(),
  rows: z.array(bookNotePutRowSchema).max(LIMITS.bookNoteRowsMax),
});

export const bookNoteRetrieveQuerySchema = z
  .object({
    companyLocationId: cuidSchema,
    postingDate: ymdSchema.optional(),
    from: ymdSchema.optional(),
    to: ymdSchema.optional(),
  })
  .superRefine((val, ctx) => {
    const hasSingle = Boolean(val.postingDate);
    const hasRange = Boolean(val.from || val.to);
    if (hasSingle && hasRange) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Use postingDate or from/to, not both",
      });
      return;
    }
    if (!hasSingle && !(val.from && val.to)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide postingDate or both from and to",
      });
      return;
    }
    if (val.from && val.to && val.from > val.to) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "from must be on or before to",
      });
    }
  });

/** Send saved (or inline) book note day to ERP verify Server Script. */
export const bookNoteSendToErpBodySchema = z.object({
  companyLocationId: cuidSchema,
  postingDate: ymdSchema,
  /** Push this exact sheet; defaults to the caller's own for the shop/date. */
  bookNoteDayId: cuidSchema.optional(),
});

/** Admin bulk push of saved sheets to ERP (date range + mode). */
export const bookNoteBulkSyncToErpBodySchema = z
  .object({
    from: ymdSchema,
    to: ymdSchema,
    /**
     * unsynced — never successfully synced (includes failed)
     * failed — last push failed only
     * all — full re-sync of every sheet with rows in range
     */
    mode: z.enum(["unsynced", "failed", "all"]),
    companyLocationId: cuidSchema.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.from > val.to) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "from must be on or before to",
        path: ["from"],
      });
    }
  });

export type BookNotePutBody = z.infer<typeof bookNotePutBodySchema>;
export type BookNotePutRow = z.infer<typeof bookNotePutRowSchema>;
export type BookNoteBulkSyncToErpBody = z.infer<
  typeof bookNoteBulkSyncToErpBodySchema
>;
