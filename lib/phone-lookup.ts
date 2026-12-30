import { LIMITS } from "@/lib/validation";

/** Strip to digits; drop a leading international `00` dial prefix. */
export function phoneDigitsOnly(raw: string): string {
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  return d;
}

/** True when the search string looks like a phone (not a name/email). */
export function isPhoneLikeSearch(search: string): boolean {
  const digits = phoneDigitsOnly(search);
  if (digits.length < 4) return false;
  const significant = search.replace(/[\s\-()+./]/g, "");
  if (!significant) return false;
  return digits.length >= Math.ceil(significant.length * 0.7);
}

/** Extra trunk zeros Adapt sometimes stores (`0075…` / `00075…`). */
function addExtraLeadingZeroVariants(out: Set<string>, nineDigit: string) {
  if (nineDigit.length !== 9) return;
  const local = `0${nineDigit}`;
  out.add(`00${nineDigit}`);
  out.add(`0${local}`);
  out.add(`00${local}`);
}

/** Variants used to match `ContactMaster.phoneNumber` and `Order.customerPhone` across formats. */
export function buildPhoneLookupVariants(raw: string): string[] {
  const t = raw.trim();
  const d = phoneDigitsOnly(raw);
  const out = new Set<string>();
  if (t) out.add(t);
  if (d) {
    out.add(d);
    if (d.length === 9) {
      out.add(`0${d}`);
      out.add(`94${d}`);
      addExtraLeadingZeroVariants(out, d);
    }
    if (d.length === 10 && d.startsWith("0")) {
      out.add(d.slice(1));
      out.add(`94${d.slice(1)}`);
      out.add(`940${d.slice(1)}`);
      addExtraLeadingZeroVariants(out, d.slice(1));
    }
    if (d.length === 11 && d.startsWith("94")) {
      out.add(`0${d.slice(2)}`);
      out.add(d.slice(2));
      addExtraLeadingZeroVariants(out, d.slice(2));
    }
    if (d.length === 12 && d.startsWith("94") && d[2] === "0") {
      const local = d.slice(2);
      out.add(local);
      out.add(local.slice(1));
      out.add(`94${local.slice(1)}`);
      addExtraLeadingZeroVariants(out, local.slice(1));
    }
  }

  // Always include +E.164-style forms so "+9471…" matches "071…" / "9471…" searches.
  for (const variant of [...out]) {
    const digits = phoneDigitsOnly(variant);
    if (!digits) continue;
    out.add(`+${digits}`);
    if (digits.startsWith("94") && digits.length >= 11) {
      out.add(`+${digits}`);
      out.add(`00${digits}`);
    } else if (digits.length === 10 && digits.startsWith("0")) {
      out.add(`+94${digits.slice(1)}`);
      out.add(`94${digits.slice(1)}`);
    } else if (digits.length === 9) {
      out.add(`+94${digits}`);
      out.add(`94${digits}`);
      out.add(`0${digits}`);
    }
  }

  return [...out].filter((s) => s.length > 0 && s.length <= LIMITS.mobile.max);
}

/**
 * True when the query is a complete phone (local 9/10, or country-code form),
 * not a partial last-N digit shorthand.
 */
export function isCompletePhoneSearch(raw: string): boolean {
  return canonicalPhoneForErpCustomerId(raw) != null;
}

/**
 * Suffixes useful for `endsWith` matching when the DB value has a different prefix
 * (e.g. stored "+94717106114", query "0717106114" or "6114").
 *
 * Short suffixes (last 4/6/8) are only used for partial searches. A full number
 * must match that number's variants only — not every contact sharing the last 4.
 */
export function buildPhoneSearchSuffixes(raw: string): string[] {
  const digits = phoneDigitsOnly(raw);
  const out = new Set<string>();
  const complete = isCompletePhoneSearch(raw);

  if (digits.length >= 4) {
    out.add(digits);
    if (!complete) {
      out.add(digits.slice(-4));
      if (digits.length > 4) out.add(digits.slice(-6));
      if (digits.length > 6) out.add(digits.slice(-8));
    }
    if (digits.length === 10 && digits.startsWith("0")) {
      out.add(digits.slice(1)); // 717106114
    }
    if (digits.length === 11 && digits.startsWith("94")) {
      out.add(digits.slice(2)); // 717106114
      out.add(`0${digits.slice(2)}`);
    }
    if (digits.length === 9) {
      out.add(digits);
      out.add(`0${digits}`);
    }
  }
  for (const variant of buildPhoneLookupVariants(raw)) {
    const vDigits = phoneDigitsOnly(variant);
    if (vDigits.length >= 4) out.add(vDigits);
    // Keep formatted variants that can appear as stored suffixes (rare but cheap).
    if (variant.length >= 4 && variant.length <= LIMITS.mobile.max) out.add(variant);
  }

  // For a complete number, drop any short leftover suffixes from variants.
  const minLen = complete ? 9 : 4;
  return [...out].filter((s) => s.length >= minLen && s.length <= LIMITS.mobile.max);
}

/**
 * Prisma OR clauses to match ContactMaster (+ secondary ContactPhone) across phone formats.
 */
export function buildContactPhoneSearchOrFilters(phone: string): Array<Record<string, unknown>> {
  const variants = buildPhoneLookupVariants(phone);
  const suffixes = buildPhoneSearchSuffixes(phone);
  const filters: Array<Record<string, unknown>> = [];

  if (variants.length > 0) {
    filters.push({ phoneNumber: { in: variants } });
    filters.push({ phones: { some: { phoneNumber: { in: variants } } } });
  }

  for (const suffix of suffixes) {
    filters.push({ phoneNumber: { endsWith: suffix } });
    filters.push({ phones: { some: { phoneNumber: { endsWith: suffix } } } });
  }

  return filters;
}

/**
 * Normalize to ERP Customer `mobile_no` format: exactly 10 digits starting with 0.
 * Returns null when the input cannot be confidently corrected (never POST an invalid number).
 */
export function canonicalPhoneForErpCustomerId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;

  // International dial prefix (e.g. 0094…)
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  }

  // Sri Lanka country code, with or without trunk 0 after it (9477… / 94077…)
  if (digits.startsWith("94") && digits.length >= 11) {
    digits = digits.slice(2);
  }

  // Collapse accidental extra leading zeros (0077… → 077…)
  if (digits.length > 10 && digits.startsWith("0")) {
    digits = digits.replace(/^0+/, "0");
  }

  // Local mobile/landline without leading 0 (9 digits)
  if (digits.length === 9) {
    digits = `0${digits}`;
  }

  if (digits.length === 10 && digits.startsWith("0")) {
    return digits.slice(0, LIMITS.mobile.max);
  }

  return null;
}

/**
 * Report / dump phone columns: digits only, no +94 / 94 / leading 0.
 * Example: +94766576655 / 94766576655 / 0766576655 → 766576655
 */
export function formatReportPhone(raw: string | null | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return "";

  const canonical = canonicalPhoneForErpCustomerId(trimmed);
  if (canonical) return canonical.slice(1);

  let digits = phoneDigitsOnly(trimmed);
  if (!digits) return "";
  if (digits.startsWith("94") && digits.length >= 11) digits = digits.slice(2);
  if (digits.length === 10 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

/** Format one phone or a "; "-joined list for report columns. */
export function formatReportPhoneList(raw: string | null | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return "";
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const chunk of trimmed.split(/[;|]/)) {
    const phone = formatReportPhone(chunk);
    if (!phone || seen.has(phone)) continue;
    seen.add(phone);
    parts.push(phone);
  }
  return parts.join("; ");
}

/** Customer insight phone search: paste up to this many numbers. */
export const INSIGHT_PHONE_SEARCH_MAX = 10;
/** Raw paste size (newlines, +94, spaces). */
export const INSIGHT_PHONE_SEARCH_INPUT_MAX = 500;

function restLooksLikeAnotherPhone(raw: string): boolean {
  const rest = raw.trim();
  if (!rest) return false;
  if (canonicalPhoneForErpCustomerId(rest)) return true;
  return phoneDigitsOnly(rest).length >= 9;
}

/**
 * Pull complete SL numbers from one chunk. Internal spaces stay part of a
 * number (`074 202 3010`). A finished number plus more digits starts the next.
 */
function extractCompletePhoneTokens(chunk: string): string[] {
  const tokens: string[] = [];
  let buf = "";
  const flush = () => {
    const trimmed = buf.trim();
    if (
      trimmed &&
      (canonicalPhoneForErpCustomerId(trimmed) || phoneDigitsOnly(trimmed).length >= 7)
    ) {
      tokens.push(trimmed);
    }
    buf = "";
  };

  for (let i = 0; i < chunk.length; i += 1) {
    const ch = chunk[i]!;
    if (/\d/.test(ch) || ch === "+") {
      buf += ch;
      continue;
    }
    if (ch === " " || ch === "-" || ch === "(" || ch === ")") {
      if (canonicalPhoneForErpCustomerId(buf) && restLooksLikeAnotherPhone(chunk.slice(i + 1))) {
        flush();
        continue;
      }
      buf += ch;
      continue;
    }
    flush();
  }
  flush();
  return tokens;
}

function pushPhoneQuery(out: string[], seen: Set<string>, token: string) {
  const trimmed = token.trim();
  if (!trimmed) return;
  const canonical = canonicalPhoneForErpCustomerId(trimmed);
  const digits = phoneDigitsOnly(trimmed);
  if (digits.length < 7) return;
  const key = canonical ?? digits;
  if (seen.has(key)) return;
  seen.add(key);
  out.push(canonical ?? trimmed);
}

/**
 * Split a phone-search paste into queries (max 10).
 * Spaces inside one number are ignored. `+94` / `077` / `77` become the same
 * local 10-digit number. Newline, comma, semicolon, tab, pipe separate a list.
 */
export function parseInsightPhoneSearchInput(
  raw: string,
  max = INSIGHT_PHONE_SEARCH_MAX
): string[] {
  const text = raw.trim();
  if (!text) return [];
  const seen = new Set<string>();
  const out: string[] = [];

  for (const chunk of text.split(/[\n\r,;|\t]+/)) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    if (canonicalPhoneForErpCustomerId(trimmed)) {
      pushPhoneQuery(out, seen, trimmed);
      continue;
    }
    const extracted = extractCompletePhoneTokens(trimmed);
    if (extracted.length > 1) {
      for (const token of extracted) pushPhoneQuery(out, seen, token);
      continue;
    }
    if (extracted.length === 1 && canonicalPhoneForErpCustomerId(extracted[0]!)) {
      pushPhoneQuery(out, seen, extracted[0]!);
      continue;
    }
    pushPhoneQuery(out, seen, trimmed);
  }

  return out.slice(0, max);
}

/** Prefer ERP-safe local format when storing customer phones on Order / contacts. */
export function normalizeOrderCustomerPhone(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;
  return canonicalPhoneForErpCustomerId(trimmed) ?? trimmed.slice(0, LIMITS.mobile.max);
}

export function extractAddressFromShippingJson(addr: unknown): {
  address1: string;
  city: string;
} {
  if (!addr || typeof addr !== "object") return { address1: "", city: "" };
  const a = addr as Record<string, unknown>;
  const address1 = typeof a.address1 === "string" ? a.address1 : "";
  const city = typeof a.city === "string" ? a.city : "";
  return { address1, city };
}

export function pickNameFromShippingJson(addr: unknown): string {
  if (!addr || typeof addr !== "object") return "";
  const a = addr as Record<string, unknown>;
  const n = a.name ?? [a.first_name, a.last_name].filter(Boolean).join(" ").trim();
  return typeof n === "string" ? n.trim() : "";
}
