export type PriceUpdatePriceView = {
    id: string;
    slot: "erp1" | "erp2";
    priceList: "Standard Selling" | "OGF Price List" | "GCC PRICE LIST";
    rate: string;
    oldRate: string | null;
    status: string;
    error: string | null;
};
export type PriceUpdateDispatchView = {
    id: string;
    batchId: string | null;
    batchName: string;
    quantity: number;
    unitPrice: string;
    printedAt: string | null;
    sentAt: string | null;
};
export type PriceUpdateTaskView = {
    id: string;
    outletId: string;
    outletName: string;
    priceList: string;
    status: string;
    stockAtSubmission: string;
    currentStock: string | null;
    stockError: string | null;
    stockCheckedAt: string | null;
    requiredQuantity: number;
    completedQuantity: number | null;
    note: string | null;
    dispatches: PriceUpdateDispatchView[];
};
export type PriceUpdateView = {
    id: string;
    requestNumber: number;
    title: string;
    reason: string;
    status: string;
    outletIds: string[];
    createdByName: string;
    createdAt: string;
    submittedAt: string | null;
    emailStatus: string;
    emailError: string | null;
    items: {
        id: string;
        sku: string;
        itemName: string;
        supplierId?: string | null;
        prices: PriceUpdatePriceView[];
        tasks: PriceUpdateTaskView[];
    }[];
    activities: {
        id: string;
        actorName: string;
        action: string;
        detail: string;
        createdAt: string;
    }[];
};
export type PriceUpdatePageData = {
    requests: PriceUpdateView[];
    outlets: {
        id: string;
        name: string;
    }[];
    suppliers: {
        id: string;
        name: string;
    }[];
    permissions: {
        read?: boolean;
        create?: boolean;
        manage: boolean;
        purchasing: boolean;
        stores: boolean;
        complete: boolean;
    };
    assignedOutletIds: string[];
    adminMerchantView?: boolean;
};
export type PriceUpdateBatchDraft = {
    requestId: string; taskId: string;
    supplierId: string; supplierName: string; supplierCode: string;
    batchName: string; remark: string; printCosmeticsLogo: boolean; printSignatureMark?: boolean;
    companyLocationId: string; locationName: string; outletName: string;
    sku: string; itemName: string; unitPrice: number; quantity: number;
    allocatedQuantity: number;
};
