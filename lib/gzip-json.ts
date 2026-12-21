/** JSON response gzipped in the function: Vercel bills the uncompressed bytes as Fast Origin Transfer. */
export function gzipJson(data: unknown) {
  const body = new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(body, {
    headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" },
  });
}
