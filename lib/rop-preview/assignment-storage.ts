import "server-only";
import { gzipSync, gunzipSync } from "node:zlib";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { calculateReview, initialReview, summarizeReview, type BatchSource, type Review } from "./assignment";
import { packReview, unpackReview } from "./assignment-wire";
import { assignmentSource } from "./assignment-source";
import { newBatchSchema, reviewSchema } from "./assignment-validation";
import type { Settings, InputRow } from "./calculate";

type Actor = {id: string; name: string};
const infoFields = {id: true, name: true, createdAt: true, creatorName: true, approvedAt: true,
  approverName: true, revision: true, monthFrom: true, monthTo: true} as const;
type Info = Prisma.RopAssignmentBatchGetPayload<{select: typeof infoFields}>;
function info(row: Info) {
  return {id: row.id, name: row.name, created: row.createdAt.toISOString(), creator: row.creatorName,
    approvedAt: row.approvedAt?.toISOString() ?? "", approver: row.approverName ?? "", revision: row.revision,
    monthFrom: row.monthFrom, monthTo: row.monthTo};
}
function encode(value: unknown) {
  return new Uint8Array(gzipSync(JSON.stringify(value)));
}
function decode<T>(bytes: Uint8Array): T {
  return JSON.parse(gunzipSync(bytes).toString("utf8"));
}
export async function assignmentHistory(cursor?: string) {
  const list = await prisma.ropAssignmentBatch.findMany({select: infoFields,
    orderBy: [{createdAt: "desc"}, {id: "desc"}], take: 50, ...(cursor ? {cursor: {id: cursor}, skip: 1} : {})});
  return list.map(info);
}
export async function openAssignment(id: string) {
  const row = await prisma.ropAssignmentBatch.findUniqueOrThrow({where: {id},
    select: {...infoFields, snapshot: true, review: true}});
  return {info: info(row), snapshot: row.snapshot, review: row.review};
}
export async function createAssignment(actor: Actor, input: unknown) {
  const {requestId, name, end, choices, percentages} = newBatchSchema.parse(input);
  const key = {requestId};
  const previous = await prisma.ropAssignmentBatch.findUnique({where: key, select: infoFields});
  if (previous) return info(previous);
  const batch = await assignmentSource(end, choices, percentages);
  const config = await assignmentDefaults();
  const review = initialReview(batch.percentages, config?.settings);
  const {rows} = calculateReview(batch.source, review);
  const {summary} = summarizeReview(rows, review);
  try {
    const row = await prisma.ropAssignmentBatch.create({data: {
      requestId, name, createdById: actor.id, creatorName: actor.name,
      monthFrom: batch.source.months[0], monthTo: end, snapshot: encode(batch.source),
      review: encode(packReview(review)), summary,
    }, select: infoFields});
    return info(row);
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") throw e;
    return info(await prisma.ropAssignmentBatch.findUniqueOrThrow({where: key, select: infoFields}));
  }
}
export class AssignmentConflict extends Error {}
export async function updateAssignment(actor: Actor, id: string, revision: number, bytes: Uint8Array, approve: boolean) {
  const where = {id, revision, approvedAt: null};
  const current = await prisma.ropAssignmentBatch.findFirst({where, select: {snapshot: true, review: true}});
  if (!current) throw new AssignmentConflict("This batch has changed or was approved. Reopen the saved batch before editing.");
  let review: Review;
  try {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > 900_000) throw Error();
    const packed = JSON.parse(gunzipSync(bytes, {maxOutputLength: 48 * 1024 * 1024}).toString("utf8"));
    review = reviewSchema.parse(unpackReview(packed));
  } catch {
    throw new AssignmentConflict("The review could not be saved. Check its settings and decision remarks.");
  }
  const source = decode<BatchSource>(current.snapshot);
  const prior = unpackReview(decode<ReturnType<typeof packReview>>(current.review));
  const now = new Date();
  for (const [k, d] of Object.entries(review.decisions)) {
    const old = prior.decisions[k];
    const same = old && old.excluded === d.excluded && old.fingerprint === d.fingerprint &&
      old.remarks === d.remarks && old.time === d.time;
    d.by = same ? old.by : actor.name;
    // Preserve the UI decision time for subsequent unchanged saves. The audit revision records server time.
  }
  const {allocation, rows} = calculateReview(source, review);
  const {accepted, summary} = summarizeReview(rows, review);
  if (approve && (!allocation.valid || summary.pending || !accepted.length))
    throw new AssignmentConflict("Resolve pending decisions and verify the online allocation before approving.");
  const packedReview = encode(packReview(review));
  const snapshot = approve ? encode({...source, frozen: rows}) : undefined;
  return prisma.$transaction(async tx => {
    const updated = await tx.ropAssignmentBatch.updateMany({where, data: {
      revision: {increment: 1}, review: packedReview, summary,
      ...(approve ? {approvedAt: now, approverName: actor.name, approvedById: actor.id, snapshot} : {}),
    }});
    if (updated.count !== 1) throw new AssignmentConflict("Another user saved this batch. Reopen it to see their changes.");
    await tx.ropAssignmentRevision.create({data: {batchId: id, revision: revision + 1,
      userId: actor.id, userName: actor.name, review: packedReview, savedAt: now}});
    if (approve) {
      for (let offset = 0; offset < accepted.length; offset += 1500) {
        await tx.ropAssignmentQuantity.createMany({data: accepted.slice(offset, offset + 1500).map(r => ({batchId: id, ...r}))});
      }
    }
    return info(await tx.ropAssignmentBatch.findUniqueOrThrow({where: {id}, select: infoFields}));
  }, {timeout: 60000});
}

export async function assignmentDefaults() {
  const row = await prisma.ropAssignmentDefaults.findUnique({where: {id: "default"}});
  return row && {
    settings: row.settings as Settings,
    choices: row.choices as Record<string, InputRow["type"]>,
    percentages: row.percentages as Record<string, number>,
  };
}

export async function setAssignmentDefaults(actor: Actor, id: string, revision: number) {
  const row = await prisma.ropAssignmentBatch.findFirst({where: {id, revision},
    select: {snapshot: true, review: true}});
  if (!row) throw new AssignmentConflict("Reopen the latest saved batch before setting defaults.");
  const source = decode<BatchSource>(row.snapshot);
  const review = unpackReview(decode<ReturnType<typeof packReview>>(row.review));
  const choices = {...source.choices};
  for (const w of source.warehouses) choices[w.warehouseId] = review.wh[w.warehouseId]?.type ?? w.type;
  const {allocation} = calculateReview(source, review);
  if (!allocation.valid) throw new AssignmentConflict("Online warehouse shares must total 100%.");
  const data = {choices, percentages: allocation.percentages, settings: review.settings, updatedById: actor.id};
  await prisma.ropAssignmentDefaults.upsert({where: {id: "default"},
    create: {id: "default", ...data}, update: data});
}
