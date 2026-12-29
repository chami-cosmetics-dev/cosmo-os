"use server";
import { getExistingUserContext, hasPermission } from "@/lib/rbac";
import { assignmentHistory, openAssignment, createAssignment, updateAssignment, setAssignmentDefaults, AssignmentConflict } from "@/lib/rop-preview/assignment-storage";
import { RopSalesError } from "@/lib/rop-preview/live-sales";

async function actor(manage: boolean) {
  const ctx = await getExistingUserContext();
  if (!ctx?.user || !(hasPermission(ctx,"purchasing.osf.manage") || (!manage && hasPermission(ctx,"purchasing.osf.read"))))
    throw Error("ROP access is required.");
  return {id: ctx.user.id, name: ctx.user.name || ctx.user.id};
}
export async function listAssignments(cursor: string) {
  await actor(false);
  return assignmentHistory(cursor);
}
export async function loadAssignment(id: string) {
  await actor(false);
  return openAssignment(id);
}
export async function startAssignment(input: unknown) {
  const user = await actor(true);
  try { return {ok: true as const, batch: await createAssignment(user, input)}; }
  catch (e) {
    console.error("[ROP batch] create failed", e instanceof Error ? e.name : "unknown");
    return {ok: false as const, error: e instanceof RopSalesError ? e.message : "Could not generate and save this batch. Check warehouse selection, ERP read access and the database migration."};
  }
}
export async function persistReview(id: string, revision: number, review: Uint8Array, approve: boolean) {
  const user = await actor(true);
  try {
    if (!Number.isSafeInteger(revision) || typeof approve !== "boolean") throw new AssignmentConflict("Invalid save request.");
    return {ok: true as const, batch: await updateAssignment(user, id, revision, review, approve)};
  } catch (e) {
    console.error("[ROP batch] save failed", e instanceof Error ? e.name : "unknown");
    return {ok: false as const, error: e instanceof AssignmentConflict ? e.message : "Could not save this batch. Your edits are still on this page."};
  }
}

export async function useBatchDefaults(id: string, revision: number) {
  const user = await actor(true);
  await setAssignmentDefaults(user, id, revision);
}
