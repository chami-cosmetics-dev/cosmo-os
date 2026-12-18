import "server-only";
import { isIP } from "node:net";

/** Only trust headers overwritten by our hosting platform, never a browser-supplied CF header. */
export function trustShopClientIp(headers: Headers): string {
  // https://vercel.com/docs/headers/request-headers#x-vercel-forwarded-for
  const value = process.env.VERCEL === "1"
    ? headers.get("x-vercel-forwarded-for") ?? headers.get("x-forwarded-for")
    : null;
  const ip = value?.trim();
  // Expect one IP, not a caller-controlled proxy chain, hostname or IP with a port.
  if (!ip || !isIP(ip)) {
    throw new Error("Unable to determine your IP address for this review. Please submit from the hosted app.");
  }
  return ip;
}
