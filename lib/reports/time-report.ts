
/** Logs how long a report request takes: until the answer starts, and until its last byte is sent. */
export function timedReport<R extends Request>(
  name: string,
  handler: (request: R) => Promise<Response>,
  // Off outside reports: a query can carry search terms or phone numbers.
  { logQuery = true } = {},
) {
  return async (request: R): Promise<Response> => {
    const startedAt = Date.now()
    const query = logQuery ? new URL(request.url).search : ""
    const inBytes = request.headers.get("content-length") ?? 0
    const res = await handler(request)
    const headMs = Date.now() - startedAt
    if (!res.body) {
      console.log(`[report-timing] ${name}${query} status=${res.status} inBytes=${inBytes} headMs=${headMs}`)
      return res
    }
    let bytes = 0
    const counted = res.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          bytes += chunk.byteLength
          controller.enqueue(chunk)
        },
        flush() {
          console.log(`[report-timing] ${name}${query} status=${res.status} inBytes=${inBytes} headMs=${headMs} totalMs=${Date.now() - startedAt} bytes=${bytes}`)
        },
      }),
    )
    return new Response(counted, { status: res.status, statusText: res.statusText, headers: res.headers })
  }
}
