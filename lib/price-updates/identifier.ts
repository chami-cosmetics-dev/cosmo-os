/** Permanent sequential document ID, separate from the internal relation key. */
export function priceUpdateId(requestNumber: number): string {
    return `PU-${String(requestNumber).padStart(6, "0")}`;
}
