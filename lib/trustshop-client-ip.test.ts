import { afterEach, describe, expect, it, vi } from "vitest";
import { trustShopClientIp } from "./trustshop-client-ip";

afterEach(() => vi.unstubAllEnvs());

describe("TrustShop submitter IP", () => {
  it("uses the Vercel IP instead of browser-supplied Cloudflare headers", () => {
    vi.stubEnv("VERCEL", "1");
    expect(trustShopClientIp(new Headers({ "x-vercel-forwarded-for": "203.0.113.42", "x-forwarded-for": "198.51.100.1", "cf-connecting-ip": "192.0.2.1" }))).toBe("203.0.113.42");
  });
  it("accepts Vercel's forwarded IP fallback and IPv6", () => {
    vi.stubEnv("VERCEL", "1");
    expect(trustShopClientIp(new Headers({ "x-forwarded-for": "2001:db8::42" }))).toBe("2001:db8::42");
  });
  it.each(["", "not-an-ip", "203.0.113.42:443", "203.0.113.42, 198.51.100.1"])("rejects missing or ambiguous IP: %s", (value) => {
    vi.stubEnv("VERCEL", "1");
    expect(() => trustShopClientIp(new Headers({ "x-vercel-forwarded-for": value, "cf-connecting-ip": "192.0.2.1" }))).toThrow("Unable to determine your IP");
  });
  it("does not trust arbitrary forwarded headers outside Vercel", () => {
    vi.stubEnv("VERCEL", "");
    expect(() => trustShopClientIp(new Headers({ "x-vercel-forwarded-for": "203.0.113.42" }))).toThrow("hosted app");
  });
});
