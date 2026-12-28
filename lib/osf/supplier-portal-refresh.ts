import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const text = z.string().trim().min(1).max(200);
const bindingSchema = z.object({
  purpose: z.literal("osf:refresh"),
  companyId: text,
  tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.iso.datetime().nullish(),
});

/** Supplier Portal "Sync board": authenticate, then run the OSF send after responding. */
export function createOsfRefreshHandler(deps: {
  config: () => string | undefined;
  run: (companyId: string) => Promise<unknown>;
  defer: (task: () => Promise<void>) => void;
  now?: () => number;
}) {
  return async (request: Request) => {
    const respond = (body: unknown, status: number) =>
      Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
    const destination = request.headers.get("x-portal-company-id") ?? "";
    const token = /^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(request.headers.get("authorization") ?? "")?.[1];
    const binding = (() => {
      try {
        const bindings = z.record(text, bindingSchema).parse(JSON.parse(deps.config() ?? "{}"));
        return Object.hasOwn(bindings, destination) ? bindings[destination] : null;
      } catch { return null; }
    })();
    const expired = binding?.expiresAt != null && Date.parse(binding.expiresAt) <= (deps.now?.() ?? Date.now());
    if (!token || !binding || expired ||
        !timingSafeEqual(createHash("sha256").update(token).digest(), Buffer.from(binding.tokenHash, "hex"))) {
      return respond({ code: "UNAUTHORIZED" }, 401);
    }

    deps.defer(async () => {
      try {
        await deps.run(binding.companyId);
      } catch (error) {
        console.error("[supplier-portal/osf-refresh]", error);
      }
    });
    return respond({ status: "STARTED" }, 202);
  };
}
