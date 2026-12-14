/** Keep HTML error pages and expired-session redirects out of JSON error toasts. */
export async function readMerchantReviewResponse<T>(response: Response): Promise<T> {
  const message = response.redirected
    ? "The review request was redirected. Reload the page and sign in again."
    : response.ok
      ? "The review service returned an unexpected response. Please reload and try again."
      : `The review request failed (HTTP ${response.status}). Please reload and try again.`;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) throw new Error(message);
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error(message);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(message);
  return data as T;
}
