import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";

import { logLargeResponses } from "./log-large-responses";

it("logs large responses only, without ids or query", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  logLargeResponses(10);
  const server = createServer((req, res) => {
    if (req.url === "/small") return void res.end("ok");
    res.write("123456");
    res.end(Buffer.from("789012"));
  });
  await new Promise<void>((done) => server.listen(0, done));
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;

  await (await fetch(`${base}/small`)).text();
  const body = await (await fetch(`${base}/api/orders/cmxoajavu0035jz08/fulfillment?phone=0771234567`)).text();
  server.close();

  expect(body).toBe("123456789012");
  expect(log.mock.calls).toEqual([["[size] GET /api/orders/:id/fulfillment status=200 outBytes=12 inBytes=0"]]);
  log.mockRestore();
});
