import "server-only";

import { prisma } from "@/lib/prisma";

export const COSMO_SUPPLIER_DIRECTORY_VERSION = "cosmo-supplier-directory.v1" as const;

export class SupplierDirectoryPushError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "SupplierDirectoryPushError";
    this.status = status;
  }
}

function portalConfig() {
  const baseUrl = (process.env.SUPPLIER_PORTAL_BASE_URL ?? "").trim().replace(/\/$/, "");
  const token = (process.env.SUPPLIER_PORTAL_INTEGRATION_TOKEN ?? "").trim();
  if (!baseUrl || !token) {
    throw new SupplierDirectoryPushError(
      "Supplier Portal integration is not configured (SUPPLIER_PORTAL_BASE_URL / SUPPLIER_PORTAL_INTEGRATION_TOKEN).",
      503,
    );
  }
  return { baseUrl, token };
}

/**
 * Push all Cosmo company suppliers to Portal directory for Admin mapping.
 * Uses the same OSF_REQUIREMENTS integration token as OSF Send.
 */
export async function pushCosmoSuppliersToPortal(companyId: string) {
  const { baseUrl, token } = portalConfig();
  const suppliers = await prisma.supplier.findMany({
    where: { companyId },
    orderBy: [{ name: "asc" }, { code: "asc" }],
    select: {
      id: true,
      code: true,
      name: true,
      contactNumber: true,
      email: true,
      address: true,
      updatedAt: true,
    },
  });

  const payload = {
    contractVersion: COSMO_SUPPLIER_DIRECTORY_VERSION,
    cosmoCompanyId: companyId,
    sentAt: new Date().toISOString(),
    items: suppliers.map((row) => ({
      cosmoSupplierId: row.id,
      code: row.code,
      name: row.name,
      contactNumber: row.contactNumber,
      email: row.email,
      address: row.address,
      sourceUpdatedAt: row.updatedAt.toISOString(),
    })),
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120_000);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/integrations/cosmo/v1/supplier-directory`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-Contract-Version": COSMO_SUPPLIER_DIRECTORY_VERSION,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    throw new SupplierDirectoryPushError(
      err instanceof Error && err.name === "AbortError"
        ? "Supplier Portal request timed out."
        : "Could not reach Supplier Portal.",
      502,
    );
  } finally {
    clearTimeout(timeout);
  }

  const json = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const nested =
      json?.error && typeof json.error === "object"
        ? (json.error as Record<string, unknown>)
        : null;
    const message =
      (typeof nested?.message === "string" && nested.message) ||
      (typeof json?.error === "string" && json.error) ||
      `Supplier Portal rejected the supplier directory push (${response.status}).`;
    console.error("[supplier-directory-portal-push] rejected", {
      status: response.status,
      message,
      code: typeof nested?.code === "string" ? nested.code : undefined,
    });
    throw new SupplierDirectoryPushError(message, response.status >= 400 ? response.status : 502);
  }

  return {
    updated: typeof json?.updated === "number" ? json.updated : suppliers.length,
    itemCount: suppliers.length,
  };
}
