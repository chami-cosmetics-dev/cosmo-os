import {
  mergeCitypakDispatchAccountOptions,
  type CitypakAccountOption,
} from "@/lib/citypak-account";
import { prisma } from "@/lib/prisma";

export async function loadCitypakDispatchAccountOptions(
  companyId: string
): Promise<CitypakAccountOption[]> {
  const [prefixAccounts, locations] = await Promise.all([
    prisma.citypakAccount.findMany({
      where: { companyId },
      orderBy: { invoicePrefix: "asc" },
      select: { id: true, label: true, invoicePrefix: true, accountId: true },
    }),
    prisma.companyLocation.findMany({
      where: { companyId },
      select: {
        id: true,
        name: true,
        shortName: true,
        citypakAccountId: true,
        citypakApiToken: true,
      },
    }),
  ]);

  const mappedAccountIds = new Set(prefixAccounts.map((account) => account.accountId));
  const locationIdsNeedingPrefix = locations
    .filter((location) => {
      const accountId = location.citypakAccountId?.trim() ?? "";
      return Boolean(accountId && location.citypakApiToken?.trim() && !mappedAccountIds.has(accountId));
    })
    .map((location) => location.id);

  const latestOrders = await Promise.all(
    locationIdsNeedingPrefix.map((locationId) =>
      prisma.order.findFirst({
        where: { companyId, companyLocationId: locationId },
        orderBy: { createdAt: "desc" },
        select: { companyLocationId: true, name: true, orderNumber: true },
      })
    )
  );

  const latestByLocation = new Map(
    latestOrders.flatMap((order) =>
      order?.companyLocationId
        ? [[order.companyLocationId, order.name || order.orderNumber] as const]
        : []
    )
  );

  return mergeCitypakDispatchAccountOptions({
    prefixAccounts,
    locations: locations.map((location) => ({
      id: location.id,
      name: location.name,
      shortName: location.shortName,
      citypakAccountId: location.citypakAccountId,
      hasApiToken: Boolean(location.citypakApiToken?.trim()),
      latestOrderRef: latestByLocation.get(location.id) ?? null,
    })),
  });
}
