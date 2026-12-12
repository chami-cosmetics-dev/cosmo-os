import type { NextRequest, NextResponse } from "next/server"

type Handler = (request: NextRequest) => Promise<NextResponse | Response>

/** Logs how long a report request takes: until the answer starts, and until its last byte is sent. */
export function timedReport(name: string, handler: Handler): Handler {
  return async (request) => {
    const startedAt = Date.now()
    const query = request.nextUrl.search
    const res = await handler(request)
    const headMs = Date.now() - startedAt
    if (!res.body) {
      console.log(`[report-timing] ${name}${query} status=${res.status} headMs=${headMs}`)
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
          console.log(`[report-timing] ${name}${query} status=${res.status} headMs=${headMs} totalMs=${Date.now() - startedAt} bytes=${bytes}`)
        },
      }),
    )
    return new Response(counted, { status: res.status, statusText: res.statusText, headers: res.headers })
  }
}
