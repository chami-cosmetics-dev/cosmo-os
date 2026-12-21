import { describe, expect, it } from "vitest";

import {
  aggregateSplitLines,
  buildBookNoteErpVerifyRow,
  columnsToSplitLines,
  mintpayReferenceDigitWarning,
  normalizeBookNoteSplitLines,
  normalizeKokoOrderReference,
  normalizeMintpayReference,
  bookNoteDayAlreadyPunched,
} from "@/lib/book-notes/split-lines";

describe("columnsToSplitLines", () => {
  it("maps legacy columns to split lines", () => {
    expect(
      columnsToSplitLines({
        cash: 0,
        card: 15000,
        cardReceiptRefLast4: "1234",
        koko: 0,
        mintpay: 0,
        bankTransfer: 0,
      }),
    ).toEqual([
      { paymentMethod: "Card", amount: 15000, cardLast4: "1234" },
    ]);
  });
});

describe("buildBookNoteErpVerifyRow", () => {
  it("uses legacy payload when no split lines", () => {
    expect(
      buildBookNoteErpVerifyRow({
        idx_no: "1",
        sales_invoice: "500-000123",
        cash: 0,
        card: 15000,
        card_last_4: "1234",
        koko: 0,
        mintpay: 0,
        bank_transfer: 0,
      }),
    ).toEqual({
      idx_no: "1",
      sales_invoice: "500-000123",
      cash: 0,
      card: 15000,
      card_last_4: "1234",
      koko: 0,
      mintpay: 0,
      mintpay_reference: null,
      bank_transfer: 0,
      split_lines: [],
    });
  });

  it("turns a KOKO column amount into a split line with the order reference", () => {
    expect(normalizeKokoOrderReference("  #11465305 ")).toBe("#11465305");
    expect(normalizeKokoOrderReference("ORDER 11465305")).toBe("ORDER11465305");
    expect(
      buildBookNoteErpVerifyRow({
        idx_no: "3",
        sales_invoice: "400-000401",
        cash: 0,
        card: 4450,
        card_last_4: "3109",
        koko: 13000,
        koko_reference: "00011465305",
        mintpay: 0,
        bank_transfer: 0,
      }),
    ).toEqual({
      idx_no: "3",
      sales_invoice: "400-000401",
      cash: 0,
      card: 4450,
      card_last_4: "3109",
      koko: 13000,
      mintpay: 0,
      mintpay_reference: null,
      bank_transfer: 0,
      split_lines: [
        { payment_method: "Card", amount: 4450, card_last_4: "3109" },
        {
          payment_method: "KOKO",
          amount: 13000,
          koko_reference: "00011465305",
        },
      ],
    });
  });

  it("uses split_lines payload when provided", () => {
    expect(
      buildBookNoteErpVerifyRow({
        idx_no: "1",
        sales_invoice: "500-000123",
        cash: 0,
        card: 0,
        koko: 0,
        mintpay: 0,
        bank_transfer: 0,
        split_lines: [
          { paymentMethod: "Card", amount: 10000, cardLast4: "1234" },
          { paymentMethod: "Card", amount: 5000, cardLast4: "4334" },
          { paymentMethod: "Cash", amount: 7000 },
        ],
      }),
    ).toEqual({
      idx_no: "1",
      sales_invoice: "500-000123",
      cash: 0,
      card: 0,
      card_last_4: null,
      koko: 0,
      mintpay: 0,
      mintpay_reference: null,
      bank_transfer: 0,
      split_lines: [
        { payment_method: "Card", amount: 10000, card_last_4: "1234" },
        { payment_method: "Card", amount: 5000, card_last_4: "4334" },
        { payment_method: "Cash", amount: 7000 },
      ],
    });
  });
});

describe("aggregateSplitLines", () => {
  it("sums amounts by method", () => {
    expect(
      aggregateSplitLines([
        { paymentMethod: "Card", amount: 10000, cardLast4: "1234" },
        { paymentMethod: "Card", amount: 5000, cardLast4: "4334" },
        { paymentMethod: "Cash", amount: 7000 },
      ]),
    ).toEqual({
      cash: 7000,
      card: 15000,
      koko: 0,
      mintpay: 0,
      bankTransfer: 0,
      cardReceiptRefLast4: null,
    });
  });
});

describe("MintPay verify payload", () => {
  it("sends a MintPay-only row with the Order ID on the split line and the flat key", () => {
    expect(normalizeMintpayReference(" #3174628 ")).toBe("#3174628");
    expect(mintpayReferenceDigitWarning("3174628")).toBe(false);
    expect(mintpayReferenceDigitWarning("123")).toBe(true);
    expect(mintpayReferenceDigitWarning("")).toBe(false);
    expect(
      buildBookNoteErpVerifyRow({
        idx_no: "1",
        sales_invoice: "500-000888",
        cash: 0,
        card: 0,
        koko: 0,
        mintpay: 8950,
        mintpay_reference: " #3174628 ",
        bank_transfer: 0,
      }),
    ).toEqual({
      idx_no: "1",
      sales_invoice: "500-000888",
      cash: 0,
      card: 0,
      card_last_4: null,
      koko: 0,
      mintpay: 8950,
      mintpay_reference: "#3174628",
      bank_transfer: 0,
      split_lines: [
        {
          payment_method: "MintPay",
          amount: 8950,
          mintpay_reference: "#3174628",
        },
      ],
    });
  });

  it("sends Cash + MintPay and Card + MintPay split lines", () => {
    expect(
      buildBookNoteErpVerifyRow({
        idx_no: "2",
        sales_invoice: "500-000889",
        cash: 0,
        card: 0,
        koko: 0,
        mintpay: 0,
        bank_transfer: 0,
        split_lines: [
          { paymentMethod: "Cash", amount: 1000 },
          {
            paymentMethod: "MintPay",
            amount: 7950,
            mintpayReference: "3174682",
          },
        ],
      }).split_lines,
    ).toEqual([
      { payment_method: "Cash", amount: 1000 },
      {
        payment_method: "MintPay",
        amount: 7950,
        mintpay_reference: "3174682",
      },
    ]);

    expect(
      buildBookNoteErpVerifyRow({
        idx_no: "3",
        sales_invoice: "500-000890",
        cash: 0,
        card: 0,
        koko: 0,
        mintpay: 0,
        bank_transfer: 0,
        split_lines: [
          { paymentMethod: "Card", amount: 5000, cardLast4: "0301" },
          {
            paymentMethod: "MintPay",
            amount: 4500,
            mintpayReference: "3175577",
          },
        ],
      }).split_lines,
    ).toEqual([
      { payment_method: "Card", amount: 5000, card_last_4: "0301" },
      {
        payment_method: "MintPay",
        amount: 4500,
        mintpay_reference: "3175577",
      },
    ]);
  });
});

describe("charged_amount payload", () => {
  const cardRow = {
    idx_no: "1",
    sales_invoice: "ACC-SINV-2026-01234",
    cash: 0,
    card: 5000,
    card_last_4: "1234",
    koko: 0,
    mintpay: 0,
    bank_transfer: 0,
  };

  it("keeps the original amount and adds charged_amount on a column card row", () => {
    expect(
      buildBookNoteErpVerifyRow({
        ...cardRow,
        column_charged_amounts: { card: 5500 },
        send_charged_amount: true,
      }).split_lines,
    ).toEqual([
      {
        payment_method: "Card",
        amount: 5000,
        charged_amount: 5500,
        card_last_4: "1234",
      },
    ]);
  });

  it("leaves charged_amount out while sending is disabled", () => {
    expect(
      buildBookNoteErpVerifyRow({
        ...cardRow,
        column_charged_amounts: { card: 5500 },
        send_charged_amount: false,
      }).split_lines,
    ).toEqual([]);
  });

  it("leaves charged_amount out when it equals the original amount", () => {
    expect(
      buildBookNoteErpVerifyRow({
        ...cardRow,
        column_charged_amounts: { card: 5000 },
        send_charged_amount: true,
      }).split_lines,
    ).toEqual([]);
  });

  it("adds charged_amount only to the changed split line and never to KOKO", () => {
    expect(
      buildBookNoteErpVerifyRow({
        ...cardRow,
        send_charged_amount: true,
        split_lines: [
          { paymentMethod: "Cash", amount: 2000 },
          {
            paymentMethod: "Card",
            amount: 3000,
            chargedAmount: 3100,
            cardLast4: "4321",
          },
          {
            paymentMethod: "KOKO",
            amount: 1000,
            chargedAmount: 1200,
            kokoReference: "123",
          },
        ],
      }).split_lines,
    ).toEqual([
      { payment_method: "Cash", amount: 2000 },
      {
        payment_method: "Card",
        amount: 3000,
        charged_amount: 3100,
        card_last_4: "4321",
      },
      { payment_method: "KOKO", amount: 1000, koko_reference: "123" },
    ]);
  });

  it("sends a lower charged amount", () => {
    expect(
      buildBookNoteErpVerifyRow({
        ...cardRow,
        send_charged_amount: true,
        split_lines: [
          {
            paymentMethod: "Bank Transfer",
            amount: 2000,
            chargedAmount: 1800,
            bankReference: "REF123",
          },
        ],
      }).split_lines,
    ).toEqual([
      {
        payment_method: "Bank Transfer",
        amount: 2000,
        charged_amount: 1800,
        bank_reference: "REF123",
      },
    ]);
  });
});

describe("already punched book notes", () => {
  it("treats sheets created before 21 December 2026 in Colombo as already punched", () => {
    expect(
      bookNoteDayAlreadyPunched(new Date("2026-12-20T18:29:59.000Z")),
    ).toBe(true);
    expect(
      bookNoteDayAlreadyPunched(new Date("2026-12-20T18:30:00.000Z")),
    ).toBe(false);
  });
});

describe("normalizeBookNoteSplitLines", () => {
  it("rejects invalid payment method", () => {
    const r = normalizeBookNoteSplitLines([
      { paymentMethod: "card", amount: 100 },
    ]);
    expect(r.ok).toBe(false);
  });
});
