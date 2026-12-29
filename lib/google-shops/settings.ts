import { prisma } from "@/lib/prisma";
import { z, cuidSchema } from "@/lib/validation";
import { accounts, discover, disconnect, ShopError, locations } from "./google";
import { link } from "./business";
import type { Prisma, GoogleShopReviewReport } from "@prisma/client";
import { completeComputedValues } from "./report-snapshot";

const connectionId = cuidSchema;
const resource = z.string().regex(/^accounts\/\d+$/);
const locationName = z.string().regex(/^locations\/\d+$/);
const select = {
  id: true,
  googleEmail: true,
  status: true,
  oauthClientId: true,
  locations: { orderBy: { displayName: "asc" as const } },
};
const setting = (key: string, value: Prisma.InputJsonValue) =>
  prisma.googleShopSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
async function valueOf(key: string) {
  return (await prisma.googleShopSetting.findUnique({ where: { key } }))?.value;
}

export async function connectionList() {
  const rows = await prisma.googleShopConnection.findMany({ select, orderBy: { googleEmail: "asc" } });
  return {
    connections: rows.map(({ oauthClientId, ...row }) => ({
      ...row,
      status: oauthClientId === process.env.GOOGLE_CLIENT_ID ? row.status : "RECONNECT_REQUIRED",
    })),
  };
}
export async function connections(method: string, query: URLSearchParams, input: unknown) {
  if (method === "GET" && !query.has("connectionId")) {
    return connectionList();
  }
  if (method === "PATCH") {
    const patch = z.object({ id: cuidSchema, isEnabled: z.boolean() }).parse(input);
    return prisma.googleShopLocation.update({
      where: { id: patch.id },
      data: { isEnabled: patch.isEnabled },
    });
  }
  const id = connectionId.parse(
    method === "GET" ? query.get("connectionId") : z.object({ connectionId }).parse(input).connectionId,
  );
  if (method === "DELETE") {
    return prisma.googleShopConnection.update({ where: { id }, data: disconnect, select: { id: true } });
  }
  const { googleEmail } = await prisma.googleShopConnection.findUniqueOrThrow({
    where: { id },
    select: { googleEmail: true },
  });
  if (method === "GET") {
    const account = query.get("account");
    return account
      ? { locations: await discover(googleEmail, resource.parse(account)) }
      : { accounts: await accounts(googleEmail) };
  }
  const { account, selected } = z
    .object({ account: resource, selected: z.array(locationName).min(1).max(500) })
    .parse(input);
  const available = await discover(googleEmail, account);
  const rows = available.filter((row) => selected.includes(row.name));
  if (rows.length !== selected.length)
    throw new ShopError("Refresh the available locations and select again.");
  await prisma.$transaction(
    rows.map((row) => {
      const data = {
        accountName: account,
        displayName: String(row.title || row.name),
        address: [...(row.storefrontAddress?.addressLines ?? []), row.storefrontAddress?.locality]
          .filter(Boolean)
          .join(", "),
      };
      return prisma.googleShopLocation.upsert({
        where: { connectionId_locationName: { connectionId: id, locationName: row.name } },
        create: { connectionId: id, locationName: row.name, ...data },
        update: data,
      });
    }),
  );
  return { saved: rows.length };
}

export async function settings(path: string, method: string, input: unknown) {
  if (path === "connect/cta") {
    const rows = await locations();
    if (method === "PATCH") {
      const data = z
        .object({
          commonCtaUrl: link,
          locationCtas: z
            .array(z.object({ id: cuidSchema, ctaUrl: link }))
            .max(500)
            .default([]),
        })
        .parse(input);
      if (data.locationCtas.some((l) => !rows.some((r) => r.id === l.id)))
        throw new ShopError("Unknown location.");
      await prisma.$transaction([
        setting("common_cta_url", data.commonCtaUrl),
        ...data.locationCtas.map((l) =>
          prisma.googleShopLocation.update({ where: { id: l.id }, data: { ctaUrl: l.ctaUrl } }),
        ),
      ]);
      return { saved: true };
    }
    return { commonCtaUrl: (await valueOf("common_cta_url")) || "", locations: rows };
  }
  if (path === "review-counter-settings") {
    const key = "review_counter_company_settings";
    if (method === "PATCH") {
      const data = z
        .object({ companySettings: z.record(z.string().max(300), z.string().max(250)) })
        .parse(input);
      await setting(key, data.companySettings);
      return data;
    }
    const stored = await valueOf(key);
    return { companySettings: typeof stored === "string" ? JSON.parse(stored || "{}") : stored || {} };
  }
  const key = path === "reviews/prompt" ? "review_prompt" : "post_prompt";
  if (method === "PATCH") await setting(key, z.object({ prompt: z.string().max(20000) }).parse(input).prompt);
  return { prompt: (await valueOf(key)) || "" };
}

const values = z.object({
  manualValues: z.record(z.string(), z.json()),
  computedValues: z.record(z.string(), z.json().refine(completeComputedValues, "Rebuild incomplete report data before saving.")),
});
const report = values.extend({
  title: z.string().trim().min(1).max(300),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  monthLabel: z.string().max(100),
  locations: z
    .array(
      z.object({
        locationName: z.string().max(300),
        displayName: z.string().max(300),
        googleEmail: z.email(),
      }),
    )
    .min(1)
    .max(500),
});
function snapshot(row: GoogleShopReviewReport) {
  return {
    ...row,
    startDate: row.startDate.toISOString().slice(0, 10),
    endDate: row.endDate.toISOString().slice(0, 10),
  };
}
function requireSnapshotLocations(locations: Prisma.JsonValue, computedValues: Record<string, unknown>) {
  if (!Array.isArray(locations) || !locations.length || locations.some((location) =>
    !location || typeof location !== "object" || Array.isArray(location) ||
    typeof location.locationName !== "string" || !completeComputedValues(computedValues[location.locationName]),
  )) throw new ShopError("Every report location needs complete data before saving.");
}
export async function reports(method: string, id: string | undefined, input: unknown) {
  const table = prisma.googleShopReviewReport;
  if (id) {
    const where = { id };
    if (method === "DELETE") return table.delete({ where, select: { id: true } });
    let row = await table.findUniqueOrThrow({ where });
    if (method === "PATCH") {
      const data = values.parse(input);
      requireSnapshotLocations(row.locations, data.computedValues);
      row = await table.update({ where, data });
    }
    return { report: snapshot(row) };
  }
  if (method === "GET")
    return { reports: (await table.findMany({ orderBy: { createdAt: "desc" } })).map(snapshot) };
  const data = report.parse(input);
  if (data.startDate > data.endDate) throw new ShopError("Choose a valid date range.");
  requireSnapshotLocations(data.locations, data.computedValues);
  return {
    report: snapshot(
      await table.create({
        data: { ...data, startDate: new Date(data.startDate), endDate: new Date(data.endDate) },
      }),
    ),
  };
}
