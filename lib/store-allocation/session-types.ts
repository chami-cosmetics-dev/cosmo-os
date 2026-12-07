/** Max SKUs in one store allocation session (FR-014). */
export const MAX_STORE_ALLOCATION_SESSION_ITEMS = 50;

export type StoreAllocationPlanStatus = "idle" | "loading" | "ready" | "error";

export type SessionLocationQty = {
  columnKey: string;
  label: string;
  erpnextInstanceId: string | null;
  erpCompany?: string | null;
  warehouses: string[];
  locationRop: number;
  ropReferences?: Array<{ key: string; label: string; rop: number }>;
  stock: number;
  need: number;
  sales90d: number;
  allocationPriority?: number;
  warehouseType?: string | null;
  onlinePriority?: number | null;
  suggestedQty: number;
  qty: number;
};

export type SessionItem = {
  sku: string;
  barcode: string | null;
  description: string;
  priorityErp1?: string | null;
  priorityErp2?: string | null;
  companyReorderQty: number;
  itemStatusCategory: string;
  itemStatusLabel: string | null;
  /** Discontinue items stay locked until Continue flips status to Newly Added. */
  needsContinue: boolean;
  /** null = blank; 0 = explicit zero (no plan). */
  takeQty: number | null;
  locations: SessionLocationQty[];
  shortShipment: boolean;
  erpAvailable: boolean;
  planStatus: StoreAllocationPlanStatus;
};

export type WalkthroughLine = {
  sku: string;
  description: string;
  locationRop: number;
  stock: number;
  need: number;
  sales90d: number;
  suggestedQty: number;
  qty: number;
};

export type WalkthroughStep = {
  columnKey: string;
  label: string;
  lines: WalkthroughLine[];
  index: number;
  total: number;
};
