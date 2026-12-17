import { ServerResponse } from "node:http";

const MIN_BYTES = 20_000;

/**
 * Logs every large request or response, to find what drives Fast Origin Transfer.
 * The query string is dropped and id-like path segments masked: both can carry personal data or tokens.
 */
export function logLargeResponses(minBytes = MIN_BYTES) {
  const sizes = new WeakMap<ServerResponse, number>();
  const { write, end } = ServerResponse.prototype;
  const add = (res: ServerResponse, chunk: unknown) => {
    if (typeof chunk === "string" || chunk instanceof Uint8Array) {
      sizes.set(res, (sizes.get(res) ?? 0) + Buffer.byteLength(chunk));
    }
  };

  ServerResponse.prototype.write = function (this: ServerResponse, ...args: unknown[]) {
    add(this, args[0]);
    return Reflect.apply(write, this, args);
  } as typeof write;

  ServerResponse.prototype.end = function (this: ServerResponse, ...args: unknown[]) {
    add(this, args[0]);
    const out = sizes.get(this) ?? 0;
    const inBytes = Number(this.req.headers["content-length"] ?? 0);
    sizes.delete(this);
    if (out + inBytes >= minBytes) {
      const path = (this.req.url ?? "")
        .split("?")[0]
        .replace(/^\/(o|r|invite)\/.+/, "/$1/:id")
        .replace(/\/(?=[^/]*\d)[^/]{6,}/g, "/:id");
      console.log(`[size] ${this.req.method} ${path} status=${this.statusCode} outBytes=${out} inBytes=${inBytes}`);
    }
    return Reflect.apply(end, this, args);
  } as typeof end;
}
