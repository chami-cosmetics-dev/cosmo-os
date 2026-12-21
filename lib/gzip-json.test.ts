import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { gzipJson } from "./gzip-json";

describe("gzipJson", () => {
  it("sends the same JSON, much smaller", async () => {
    const data = { rows: Array.from({ length: 1000 }, (_, i) => ({ name: `PR-${i}`, supplier: "Acme" })) };
    const response = gzipJson(data);
    const bytes = Buffer.from(await response.arrayBuffer());

    expect(response.headers.get("Content-Encoding")).toBe("gzip");
    expect(JSON.parse(gunzipSync(bytes).toString())).toEqual(data);
    expect(bytes.length).toBeLessThan(JSON.stringify(data).length / 5);
  });
});
