/** What the merchant can report, and what CityPak is asked to do. Client-safe. */
export const CITYPAK_OVERDUE_UPDATE_TYPES = {
  delayed: { label: "Customer says delivery is delayed", action: "Deliver immediately" },
  no_contact: { label: "No call/visit received from CityPak", action: "Deliver immediately" },
  not_answering: { label: "Customer not answering calls", action: "Deliver immediately (re-attempt)" },
  refused: { label: "Customer refused package / cancelled order", action: "Return" },
  details_change: { label: "Customer details change (phone / address)", action: "Update delivery details" },
} as const;

export type CitypakOverdueUpdateType = keyof typeof CITYPAK_OVERDUE_UPDATE_TYPES;

export const CITYPAK_OVERDUE_UPDATE_TYPE_KEYS = Object.keys(CITYPAK_OVERDUE_UPDATE_TYPES) as [
  CitypakOverdueUpdateType,
  ...CitypakOverdueUpdateType[],
];

export const CITYPAK_OVERDUE_PERMISSION = "citypak.overdue.merchant";
export const CITYPAK_OVERDUE_PATH = "/dashboard/orders/citypak-overdue";
