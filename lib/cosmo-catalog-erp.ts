export type CosmoCatalogErpCandidate = {
  id: string;
  label: string | null;
  baseUrl: string;
};

export type CosmoCatalogLocationLink = {
  name: string;
  locationReference: string | null;
  instanceId: string | null;
};

export function isCosmeticsShopLocation(
  name: string,
  locationReference?: string | null,
): boolean {
  const ref = (locationReference ?? "").trim().toUpperCase();
  if (/lwk/i.test(name) || /usp/i.test(name) || ref === "LWK" || ref === "USP" || ref === "013") {
    return false;
  }
  return /cosmetics\.lk/i.test(name);
}

/**
 * Cosmo catalog / Standard Selling prefers Cosmetics.lk shop ERP (ERP_1).
 * ERP_2 is only a gap-fill when ERP_1 rate is missing (see sticker price load).
 */
export function pickCosmoCatalogErpInstance(input: {
  locations: CosmoCatalogLocationLink[];
  instances: CosmoCatalogErpCandidate[];
}): CosmoCatalogErpCandidate | null {
  const byId = new Map(input.instances.map((row) => [row.id, row]));

  for (const loc of input.locations) {
    if (!isCosmeticsShopLocation(loc.name, loc.locationReference)) continue;
    const inst = loc.instanceId ? byId.get(loc.instanceId) : undefined;
    if (inst) return inst;
  }

  const erp1 = input.instances.find((row) => /erp[_\s-]*1\b/i.test(row.label ?? ""));
  if (erp1) return erp1;

  return input.instances.find((row) => /cosmetics-lk-01/i.test(row.baseUrl)) ?? null;
}

/**
 * Secondary Cosmetics ERP (ERP_2 / cosmetics-lk-02) for Standard Selling gap-fill.
 * Never returns the primary (ERP_1) instance.
 */
export function pickCosmoCatalogErp2Fallback(input: {
  instances: CosmoCatalogErpCandidate[];
  primaryId: string | null | undefined;
}): CosmoCatalogErpCandidate | null {
  const others = input.instances.filter((row) => row.id !== input.primaryId);
  if (others.length === 0) return null;

  const byLabel = others.find((row) => /erp[_\s-]*2\b/i.test(row.label ?? ""));
  if (byLabel) return byLabel;

  const byUrl = others.find((row) => /cosmetics-lk-02/i.test(row.baseUrl));
  if (byUrl) return byUrl;

  return others[0] ?? null;
}
