// Bulk confirmations share the same fingerprint across all rows of a SKU.
import type { Review } from "./assignment";
export function packReview(review: Review) {
  const index = new Map<string, number>();
  const fingerprints: string[] = [];
  const decisions = Object.fromEntries(Object.entries(review.decisions).map(([key, decision]) => {
    let ref = index.get(decision.fingerprint);
    if (ref === undefined) {
      ref = fingerprints.length;
      index.set(decision.fingerprint, ref);
      fingerprints.push(decision.fingerprint);
    }
    return [key, {...decision, fingerprint: ref}];
  }));
  return {...review, decisions, fingerprints};
}
export function unpackReview(packed: ReturnType<typeof packReview>): Review {
  const {fingerprints, decisions, ...state} = packed;
  return {...state, decisions: Object.fromEntries(Object.entries(decisions).map(([k, d]) =>
    [k, {...d, fingerprint: fingerprints[d.fingerprint]}]))};
}
export async function compressReview(review: Review) {
  const stream = new Blob([JSON.stringify(packReview(review))]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export async function decodeSnapshot<T>(bytes: Uint8Array) {
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).json() as T;
}
