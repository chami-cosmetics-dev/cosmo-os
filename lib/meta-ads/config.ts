import "server-only";
import { createHmac } from "node:crypto";

export function normalizeAccount(value: string) {
  const id = value.trim().replace(/^(act_)+/, "");
  if (!/^\d+$/.test(id)) throw new Error("Invalid Meta advertising account configuration.");
  return `act_${id}`;
}
export function metaConfig() {
  const token = process.env.META_ACCESS_TOKEN?.trim();
  const configured = process.env.META_AD_ACCOUNT_ID?.split(",").filter(s => s.trim());
  const version = process.env.META_API_VERSION || "v27.0";
  if (!token || !configured?.length) throw new Error("Configure META_ACCESS_TOKEN and META_AD_ACCOUNT_ID on the server.");
  if (!/^v\d+\.\d+$/.test(version)) throw new Error("Invalid META_API_VERSION.");
  const secret = process.env.META_APP_SECRET?.trim();
  return { token, accounts: [...new Set(configured.map(normalizeAccount))], version,
    proof: secret ? createHmac("sha256", secret).update(token).digest("hex") : undefined };
}
export type MetaConfig = ReturnType<typeof metaConfig>;
