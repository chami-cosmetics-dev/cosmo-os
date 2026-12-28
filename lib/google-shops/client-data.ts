import { z } from "@/lib/validation";

/** Keep unsuccessful or malformed responses distinct from successful empty data. */
export async function readJsonResponse<T>(response: Response, fallback: string): Promise<T> {
  const data: unknown = await response.json().catch(() => { throw new Error(fallback); });
  if (!response.ok) {
    const message = data && typeof data === "object" && "error" in data ? data.error : undefined;
    throw new Error(typeof message === "string" && message ? message : fallback);
  }
  return data as T;
}

export async function getShopJson<T>(path: string, fallback: string): Promise<T> {
  return readJsonResponse<T>(await fetch(`/api/google-shops/${path}`, { cache: "no-store" }), fallback);
}

const location = z.object({
  id: z.string(), location_name: z.string(), account_name: z.string(), display_name: z.string(),
  google_email: z.string(), is_enabled: z.boolean(), address: z.string().nullable(), cta_url: z.string().nullable(),
});
const locations = z.object({ locations: z.array(location) });
const cta = locations.extend({ commonCtaUrl: z.string() });
const prompt = z.object({ prompt: z.string() });

export async function loadReviewPrompt() {
  const payload = await getShopJson<unknown>("reviews/prompt", "Could not load the review prompt. Try again.");
  const parsed = prompt.safeParse(payload);
  if (!parsed.success) throw new Error("Google shops returned an invalid review prompt. Try again.");
  return parsed.data.prompt;
}

export async function loadEnabledLocations(distinct = false) {
  const payload = await getShopJson<unknown>(`connect/saved${distinct ? "?distinct=1" : ""}`, "Could not load Google shops locations. Try again.");
  const parsed = locations.safeParse(payload);
  if (!parsed.success) throw new Error("Google shops returned invalid location data. Try again.");
  return parsed.data.locations.filter((row) => row.is_enabled);
}

export async function loadPostSetup() {
  const [shops, ctaPayload, promptPayload] = await Promise.all([
    loadEnabledLocations(),
    getShopJson<unknown>("connect/cta", "Could not load post button settings. Try again."),
    getShopJson<unknown>("posts/prompt", "Could not load the post prompt. Try again."),
  ]);
  const buttons = cta.safeParse(ctaPayload);
  const instructions = prompt.safeParse(promptPayload);
  if (!buttons.success || !instructions.success) throw new Error("Google shops returned invalid post settings. Try again.");
  return { locations: shops, cta: buttons.data, prompt: instructions.data.prompt };
}
