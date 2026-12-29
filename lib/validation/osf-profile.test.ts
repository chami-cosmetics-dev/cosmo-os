import { describe, expect, it } from "vitest";

import { LIMITS } from "@/lib/validation";
import { osfProfilePatchSchema } from "@/lib/validation/osf";

describe("osfProfilePatchSchema note", () => {
  it("accepts omitted, cleared, and trimmed notes", () => {
    expect(osfProfilePatchSchema.parse({}).note).toBeUndefined();
    expect(osfProfilePatchSchema.parse({ note: null }).note).toBeNull();
    expect(osfProfilePatchSchema.parse({ note: "  Hold order  " }).note).toBe("Hold order");
  });

  it("rejects notes over the length limit", () => {
    const note = "a".repeat(LIMITS.description.max + 1);
    expect(osfProfilePatchSchema.safeParse({ note }).success).toBe(false);
  });
});
