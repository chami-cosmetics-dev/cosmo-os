// Resolve old Shopify handles only on the fixed public Cosmetics.lk storefront.
// No credentials, arbitrary hosts, response bodies, or persistent redirect cache.
export async function resolveProductRedirect(link: string, signal?: AbortSignal, fetcher: typeof fetch = fetch) {
  let url: URL;
  try { url = new URL(link); } catch { return link; }
  const valid = (u: URL) => u.protocol === "https:" && ["cosmetics.lk", "www.cosmetics.lk"].includes(u.hostname) && !u.port && !u.username && !u.password && /\/products\/[^/]+/.test(u.pathname);
  if (!valid(url)) return link;
  const variant = url.searchParams.get("variant");
  url.search = ""; url.hash = "";
  if (variant) url.searchParams.set("variant", variant);
  const requestSignal = AbortSignal.any([AbortSignal.timeout(5000), ...(signal ? [signal] : [])]);
  try {
    for (let i = 0; i < 4; i++) {
      const response = await fetcher(url, { method: "HEAD", redirect: "manual", cache: "no-store", signal: requestSignal });
      if (response.ok) return url.href;
      const location = response.headers.get("location");
      if (![301, 302, 303, 307, 308].includes(response.status) || !location) return link;
      const next = new URL(location, url);
      if (!valid(next)) return link;
      next.search = ""; next.hash = "";
      if (variant) next.searchParams.set("variant", variant);
      url = next;
    }
  } catch { signal?.throwIfAborted(); }
  return link;
}
