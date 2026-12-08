/** Call-update rows store outcome "general". Loyalty actions use other outcomes. */
const CALL_UPDATE_OUTCOME = "general";

export type CallUpdateRemarkSource = {
  createdAt: Date;
  remark: string | null;
  outcome: string | null;
};

/**
 * Latest non-empty remark a merchant saved on a call update.
 * Older rows may have a null outcome; those still count. Loyalty remarks do not.
 * When timestamps tie, the later item in the list wins.
 */
export function latestCallUpdateRemark(
  updates: readonly CallUpdateRemarkSource[]
): string | null {
  let best: { at: number; remark: string } | null = null;
  for (const update of updates) {
    if (update.outcome && update.outcome !== CALL_UPDATE_OUTCOME) continue;
    const remark = update.remark?.trim();
    if (!remark) continue;
    const at = update.createdAt.getTime();
    if (!best || at >= best.at) best = { at, remark };
  }
  return best?.remark ?? null;
}
