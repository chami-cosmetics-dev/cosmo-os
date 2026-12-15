import { prisma } from "@/lib/prisma";

/** The head merchant this user interns for, if any. */
export async function getHeadMerchantUserId(
  userId: string,
  companyId: string,
): Promise<string | null> {
  const head = await prisma.employeeProfile.findFirst({
    where: { internUserId: userId, user: { companyId } },
    select: { userId: true },
  });
  return head?.userId ?? null;
}

/** Non-admin viewers may see themselves, or their head merchant when asked for. */
export async function resolveOwnOrHeadMerchantId(
  requestedId: string | null | undefined,
  viewerUserId: string,
  companyId: string,
): Promise<string> {
  if (!requestedId || requestedId === viewerUserId) return viewerUserId;
  const headId = await getHeadMerchantUserId(viewerUserId, companyId);
  return requestedId === headId ? headId : viewerUserId;
}
