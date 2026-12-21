import { prisma } from "@/lib/prisma";

/** The head merchants this user interns for (empty for non-interns). */
export async function getHeadMerchantUserIds(
  userId: string,
  companyId: string,
): Promise<string[]> {
  const heads = await prisma.employeeProfile.findMany({
    where: { internUserId: userId, user: { companyId } },
    select: { userId: true },
  });
  return heads.map((head) => head.userId);
}

/** Non-admin viewers may see themselves, or one of their head merchants when asked for. */
export async function resolveOwnOrHeadMerchantId(
  requestedId: string | null | undefined,
  viewerUserId: string,
  companyId: string,
): Promise<string> {
  if (!requestedId || requestedId === viewerUserId) return viewerUserId;
  const headIds = await getHeadMerchantUserIds(viewerUserId, companyId);
  return headIds.includes(requestedId) ? requestedId : viewerUserId;
}
