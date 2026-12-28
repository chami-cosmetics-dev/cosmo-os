import "server-only";
import { prisma } from "@/lib/prisma";
import { z } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server";
import type { GoogleShopConnection } from "@prisma/client";

export class ShopError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

function oauthConfig() {
  const {
    GOOGLE_CLIENT_ID: client_id,
    GOOGLE_CLIENT_SECRET: client_secret,
    GOOGLE_REDIRECT_URI: redirect_uri,
  } = process.env;
  if (
    !client_id ||
    !client_secret ||
    !redirect_uri ||
    new URL(redirect_uri).pathname !== "/api/google-shops/auth/callback"
  ) {
    throw new ShopError("Configure the Google client and Cosmo callback URL in this environment.", 503);
  }
  return { client_id, client_secret, redirect_uri };
}

async function exchange(fields: Record<string, string>) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ ...oauthConfig(), ...fields }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (data.error === "invalid_grant")
    throw new ShopError("Reconnect this account in Google shops → Connect.", 401);
  if (!response.ok || !data.access_token)
    throw new ShopError("Google authorization failed. Check the OAuth client and callback.", 502);
  return {
    accessToken: String(data.access_token),
    tokenExpiryAt: new Date(Date.now() + Number(data.expires_in || 3600) * 1000),
    refreshToken: data.refresh_token as string | undefined,
  };
}

const cookie = "cosmo-shop-state";
export async function authorize(req: NextRequest, userId: string, callback: boolean) {
  const { client_id, redirect_uri } = oauthConfig();
  const settings = new URL(
    "/dashboard/google-shops/connect",
    process.env.NEXT_PUBLIC_SITE_URL || redirect_uri,
  );
  if (settings.origin !== new URL(redirect_uri).origin || req.nextUrl.origin !== settings.origin)
    throw new ShopError("Check the Cosmo site and callback origins.", 503);
  const options = {
    httpOnly: true,
    secure: settings.protocol === "https:",
    sameSite: "lax" as const,
    path: "/api/google-shops/auth",
  };
  if (!callback) {
    const state = crypto.randomUUID();
    const params = new URLSearchParams({
      client_id,
      redirect_uri,
      state,
      response_type: "code",
      access_type: "offline",
      prompt: "consent select_account",
      scope: "https://www.googleapis.com/auth/business.manage https://www.googleapis.com/auth/userinfo.email",
    });
    const response = NextResponse.redirect("https://accounts.google.com/o/oauth2/v2/auth?" + params);
    response.cookies.set(cookie, userId + "." + state, { ...options, maxAge: 600 });
    return response;
  }
  const { searchParams } = req.nextUrl;
  const state = searchParams.get("state");
  if (!state || req.cookies.get(cookie)?.value !== userId + "." + state)
    throw new ShopError("Google sign-in expired. Start again in Google shops → Connect.", 403);
  const code = searchParams.get("code");
  try {
    if (!code) throw new ShopError("Google sign-in was cancelled.");
    const tokens = await exchange({ code, grant_type: "authorization_code" });
    const profile = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: "Bearer " + tokens.accessToken },
      cache: "no-store",
    });
    const info = await profile.json();
    const googleEmail = z.email().parse(info.email).toLowerCase();
    if (!profile.ok || !info.verified_email) throw new ShopError("Google could not verify the email.");
    const previous = await prisma.googleShopConnection.findUnique({ where: { googleEmail } });
    const refreshToken =
      tokens.refreshToken || (previous?.oauthClientId === client_id ? previous.refreshToken : null);
    if (!refreshToken) throw new ShopError("Reconnect and grant offline access to Google shops.");
    const data = {
      ...tokens,
      refreshToken,
      googleEmail,
      oauthClientId: client_id,
      status: "CONNECTED" as const,
      googleAccountId: String(info.id),
    };
    await prisma.googleShopConnection.upsert({ where: { googleEmail }, create: data, update: data });
    settings.searchParams.set("connected", googleEmail);
  } catch (e) {
    settings.searchParams.set(
      "error",
      e instanceof ShopError ? e.message : "Unable to connect Google. Try again.",
    );
  }
  const response = NextResponse.redirect(settings);
  response.cookies.set(cookie, "", { ...options, maxAge: 0 });
  return response;
}

export const disconnect = {
  accessToken: null,
  refreshToken: null,
  tokenExpiryAt: null,
  status: "RECONNECT_REQUIRED" as const,
};
async function access(account: GoogleShopConnection, force = false) {
  if (
    account.status !== "CONNECTED" ||
    !account.refreshToken ||
    account.oauthClientId !== oauthConfig().client_id
  )
    throw new ShopError("Reconnect " + account.googleEmail + " in Google shops → Connect.", 409);
  if (!force && account.accessToken && Number(account.tokenExpiryAt) > Date.now() + 60000)
    return account.accessToken;
  const where = { id: account.id, updatedAt: account.updatedAt };
  try {
    const data = await exchange({ grant_type: "refresh_token", refresh_token: account.refreshToken });
    const saved = await prisma.googleShopConnection.updateMany({ where, data });
    if (saved.count) return data.accessToken;
    const latest = await prisma.googleShopConnection.findUniqueOrThrow({ where: { id: account.id } });
    if (latest.status === "CONNECTED" && latest.accessToken && latest.oauthClientId === account.oauthClientId)
      return latest.accessToken;
    throw new ShopError("Connection changed. Reload and try again.", 409);
  } catch (e) {
    if (e instanceof ShopError && e.status === 401)
      await prisma.googleShopConnection.updateMany({ where, data: disconnect });
    throw e;
  }
}

export async function google(email: string, url: string, method = "GET", data?: unknown) {
  try {
    return await requestGoogle(email, url, method, data);
  } catch (e) {
    if (e instanceof ShopError) throw e;
    throw new ShopError("Google request failed. Check the connection and try again.", 502);
  }
}

async function requestGoogle(email: string, url: string, method: string, data: unknown) {
  const account = await prisma.googleShopConnection.findUniqueOrThrow({ where: { googleEmail: email } });
  const send = async (force: boolean) =>
    fetch(url, {
      method,
      headers: {
        Authorization: "Bearer " + (await access(account, force)),
        "Content-Type": "application/json",
      },
      body: data === undefined ? undefined : JSON.stringify(data),
      cache: "no-store",
      signal: AbortSignal.timeout(25000),
    });
  let response = await send(false);
  if (response.status === 401) response = await send(true);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = payload.error?.details
      ?.flatMap(
        (d: { fieldViolations?: { description: string }[] }) =>
          d.fieldViolations?.map((v) => v.description) ?? [],
      )
      .join(", ");
    throw new ShopError(
      response.status === 403
        ? "Google denied access. Check Business Profile project approval and account permissions."
        : detail || payload.error?.message || "Google Business Profile request failed.",
      response.status,
    );
  }
  return payload;
}

export async function pages(email: string, url: string, field: string) {
  const endpoint = new URL(url);
  const rows = [];
  do {
    const result = await google(email, endpoint.href);
    rows.push(...(result[field] ?? []));
    if (!result.nextPageToken) break;
    endpoint.searchParams.set("pageToken", result.nextPageToken);
  } while (true);
  return rows;
}

export async function locations() {
  const rows = await prisma.googleShopLocation.findMany({
    where: {
      isEnabled: true,
      connection: { status: "CONNECTED", oauthClientId: process.env.GOOGLE_CLIENT_ID || "" },
    },
    include: { connection: { select: { googleEmail: true } } },
    orderBy: [{ displayName: "asc" }, { id: "asc" }],
  });
  return rows.map((row) => ({
    id: row.id,
    location_name: row.locationName,
    account_name: row.accountName,
    display_name: row.displayName,
    google_email: row.connection.googleEmail,
    is_enabled: row.isEnabled,
    address: row.address,
    cta_url: row.ctaUrl,
  }));
}

// Keep both account associations in Settings, but count each physical shop once.
export async function distinctLocations() {
  const rows = await locations();
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row.location_name)) return false;
    seen.add(row.location_name);
    return true;
  });
}

export async function resolveLocation(name: string, email: string) {
  const parent = name.split(/\/(?:reviews|localPosts)\//)[0];
  const location = (await locations()).find(
    (l) =>
      l.google_email === email &&
      (l.location_name === parent || l.account_name + "/" + l.location_name === parent),
  );
  if (!location) throw new ShopError("Select an enabled location with a connected Google account.", 403);
  return {
    email: location.google_email,
    parent: location.account_name + "/" + location.location_name,
    short: location.location_name,
  };
}

export const v4 = "https://mybusiness.googleapis.com/v4/";
export const accounts = (email: string) =>
  pages(email, "https://mybusinessaccountmanagement.googleapis.com/v1/accounts", "accounts");
export async function discover(email: string, account: string) {
  if (!(await accounts(email)).some((a) => a.name === account))
    throw new ShopError("Choose a Google account you manage.", 403);
  return pages(
    email,
    "https://mybusinessbusinessinformation.googleapis.com/v1/" +
      account +
      "/locations?readMask=name,title,storefrontAddress&pageSize=100",
    "locations",
  );
}
