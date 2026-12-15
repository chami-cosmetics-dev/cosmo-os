import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";

import { writeAuditLog } from "@/lib/audit-log";
import { getMerchantDisplayName } from "@/lib/merchant-groups";
import { splitStaffMerCodes } from "@/lib/merchant-wholesale";
import { listMerchantRoleUsers } from "@/lib/page-data/merchant-dashboard";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/rbac";
import { cuidSchema, LIMITS } from "@/lib/validation";

async function getCompanyId(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { companyId: true },
  });
  return user?.companyId ?? null;
}

const shopifyUserIdSchema = z
  .string()
  .trim()
  .max(LIMITS.shopifyUserId.max)
  .refine((s) => s.length > 0, "Shopify User ID cannot be empty");

const couponCodeSchema = z
  .string()
  .trim()
  .max(LIMITS.couponCode.max)
  .refine((s) => s.length > 0, "Coupon code cannot be empty");

const updateStaffSchema = z.object({
  name: z.string().max(LIMITS.name.max).optional(),
  knownName: z.string().max(LIMITS.knownName.max).optional(),
  nicNo: z.string().max(LIMITS.nicNo.max).optional(),
  gender: z.string().max(LIMITS.gender.max).optional(),
  dateOfBirth: z.string().optional(),
  mobile: z.string().max(LIMITS.mobile.max).optional(),
  employeeNumber: z.string().max(LIMITS.employeeNumber.max).optional(),
  epfNumber: z.string().max(LIMITS.epfNumber.max).optional(),
  locationId: cuidSchema.nullable().optional(),
  departmentId: cuidSchema.nullable().optional(),
  designationId: cuidSchema.nullable().optional(),
  outletId: cuidSchema.nullable().optional(),
  /** Multi-outlet assign. When set, replaces join rows and syncs outletId. */
  outletIds: z.array(cuidSchema).max(50).optional(),
  appointmentDate: z.string().optional(),
  isRider: z.boolean().optional(),
  isShopMerchant: z.boolean().optional(),
  internUserId: cuidSchema.nullable().optional(),
  shopifyUserIds: z
    .array(shopifyUserIdSchema)
    .max(20)
    .optional()
    .transform((v) => v ?? []),
  couponCodes: z
    .array(couponCodeSchema)
    .max(20)
    .optional()
    .transform((v) => v ?? []),
  wholesaleCouponCodes: z
    .array(couponCodeSchema)
    .max(20)
    .optional()
    .transform((v) => v ?? []),
  financeLocationIds: z.array(cuidSchema).max(50).optional(),
});

type StaffUserWithDetails = Prisma.UserGetPayload<{
  include: {
    userRoles: { include: { role: true } };
    employeeProfile: {
      include: {
        location: true;
        department: true;
        designation: true;
        outlet: true;
        outletAssignments: { include: { outlet: true } };
      };
    };
  };
}>;

const staffDetailInclude = {
  userRoles: { include: { role: true } },
  employeeProfile: {
    include: {
      location: true,
      department: true,
      designation: true,
      outlet: true,
      outletAssignments: {
        include: { outlet: true },
        orderBy: { outlet: { name: "asc" as const } },
      },
    },
  },
} satisfies Prisma.UserInclude;

function serializeStaffUser(user: StaffUserWithDetails) {
  const assignedOutlets = (() => {
    const byId = new Map<string, { id: string; name: string }>();
    for (const row of user.employeeProfile?.outletAssignments ?? []) {
      byId.set(row.outlet.id, { id: row.outlet.id, name: row.outlet.name });
    }
    if (user.employeeProfile?.outlet) {
      byId.set(user.employeeProfile.outlet.id, {
        id: user.employeeProfile.outlet.id,
        name: user.employeeProfile.outlet.name,
      });
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  })();

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    nicNo: user.nicNo,
    gender: user.gender,
    dateOfBirth: user.dateOfBirth?.toISOString() ?? null,
    mobile: user.mobile,
    knownName: user.knownName,
    shopifyUserIds: user.shopifyUserIds,
    couponCodes: user.couponCodes,
    wholesaleCouponCodes: user.wholesaleCouponCodes,
    companyId: user.companyId,
    userRoles: user.userRoles.map((ur) => ur.role),
    /** Assigned floor outlets only — not the company outlet catalog. */
    assignedOutlets,
    employeeProfile: user.employeeProfile
      ? {
          id: user.employeeProfile.id,
          employeeNumber: user.employeeProfile.employeeNumber,
          epfNumber: user.employeeProfile.epfNumber,
          locationId: user.employeeProfile.locationId,
          location: user.employeeProfile.location,
          departmentId: user.employeeProfile.departmentId,
          department: user.employeeProfile.department,
          designationId: user.employeeProfile.designationId,
          designation: user.employeeProfile.designation,
          outletId: user.employeeProfile.outletId,
          outlet: user.employeeProfile.outlet,
          appointmentDate: user.employeeProfile.appointmentDate?.toISOString() ?? null,
          status: user.employeeProfile.status,
          resignedAt: user.employeeProfile.resignedAt?.toISOString() ?? null,
          isRider: user.employeeProfile.isRider,
          isShopMerchant: user.employeeProfile.isShopMerchant,
          internUserId: user.employeeProfile.internUserId,
        }
      : null,
  };
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  const auth = await requirePermission("staff.read");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { userId } = await params;
  const idResult = cuidSchema.safeParse(userId);
  if (!idResult.success) {
    return NextResponse.json({ error: "Invalid user ID" }, { status: 400 });
  }

  const currentUserCompanyId = await getCompanyId(auth.context!.user!.id);
  const roleNames = auth.context!.roleNames as string[];
  const isSuperAdmin = roleNames.includes("super_admin");

  const user = await prisma.user.findUnique({
    where: { id: idResult.data },
    include: staffDetailInclude,
  });

  if (!user) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  if (!isSuperAdmin && currentUserCompanyId && user.companyId !== currentUserCompanyId) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const companyId = user.companyId;
  const [lookups, financeScopes] = await Promise.all([
    companyId
      ? Promise.all([
          prisma.companyLocation.findMany({
            where: { companyId },
            orderBy: { name: "asc" },
            select: { id: true, name: true, address: true },
          }),
          prisma.department.findMany({
            where: { companyId },
            orderBy: { name: "asc" },
            select: { id: true, name: true },
          }),
          prisma.designation.findMany({
            where: { companyId },
            orderBy: { name: "asc" },
            select: { id: true, name: true },
          }),
          prisma.outlet.findMany({
            where: { companyId },
            orderBy: { name: "asc" },
            select: { id: true, name: true },
          }),
        ])
      : Promise.resolve(null),
    prisma.userFinanceScope.findMany({
      where: { userId: idResult.data },
      select: { locationId: true },
    }),
  ]);

  const [locations, departments, designations, outlets] = lookups ?? [[], [], [], []];

  const merchants = companyId ? await listMerchantRoleUsers(companyId) : [];

  return NextResponse.json({
    ...serializeStaffUser(user),
    // Empty for non-merchants, which hides the intern field.
    internOptions: merchants.some((m) => m.id === user.id)
      ? merchants.filter((m) => m.id !== user.id).map((m) => ({ id: m.id, name: m.displayName }))
      : [],
    financeLocationIds: financeScopes.map((s) => s.locationId),
    ...(lookups && {
      locations,
      departments,
      designations,
      // Catalog for the form — must not reuse `outlets` (collided with assigned list).
      outletOptions: outlets,
    }),
  });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  const auth = await requirePermission("staff.manage");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { userId } = await params;
  const idResult = cuidSchema.safeParse(userId);
  if (!idResult.success) {
    return NextResponse.json({ error: "Invalid user ID" }, { status: 400 });
  }

  const currentUserCompanyId = await getCompanyId(auth.context!.user!.id);
  const roleNames = auth.context!.roleNames as string[];
  const isSuperAdmin = roleNames.includes("super_admin");

  const targetUser = await prisma.user.findUnique({
    where: { id: idResult.data },
    include: { employeeProfile: true },
  });

  if (!targetUser) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  if (!isSuperAdmin && currentUserCompanyId && targetUser.companyId !== currentUserCompanyId) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const companyId = targetUser.companyId ?? currentUserCompanyId;
  if (!companyId) {
    return NextResponse.json(
      { error: "User has no company association" },
      { status: 400 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const parsed = updateStaffSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const data = parsed.data;

  if (data.outletId) {
    const outlet = await prisma.outlet.findFirst({
      where: { id: data.outletId, companyId },
      select: { id: true },
    });
    if (!outlet) {
      return NextResponse.json({ error: "Invalid outlet" }, { status: 400 });
    }
  }
  if (data.outletIds && data.outletIds.length > 0) {
    const found = await prisma.outlet.findMany({
      where: { companyId, id: { in: data.outletIds } },
      select: { id: true },
    });
    if (found.length !== new Set(data.outletIds).size) {
      return NextResponse.json({ error: "Invalid outlet" }, { status: 400 });
    }
  }
  if (data.internUserId && data.internUserId !== targetUser.employeeProfile?.internUserId) {
    const merchants = await listMerchantRoleUsers(companyId);
    if (
      data.internUserId === targetUser.id ||
      !merchants.some((m) => m.id === data.internUserId)
    ) {
      return NextResponse.json({ error: "Invalid intern" }, { status: 400 });
    }
    const taken = await prisma.employeeProfile.findUnique({
      where: { internUserId: data.internUserId },
      select: { user: { select: { knownName: true, name: true, email: true } } },
    });
    if (taken) {
      return NextResponse.json(
        { error: `Already the intern of ${getMerchantDisplayName(taken.user)}. Remove that first.` },
        { status: 400 },
      );
    }
  }
  const parsedDob = data.dateOfBirth?.trim() ? new Date(data.dateOfBirth) : null;
  const validDob =
    parsedDob && !Number.isNaN(parsedDob.getTime()) ? parsedDob : undefined;
  const parsedAppointment =
    data.appointmentDate?.trim() ? new Date(data.appointmentDate) : null;
  const validAppointment =
    parsedAppointment && !Number.isNaN(parsedAppointment.getTime())
      ? parsedAppointment
      : undefined;

  const nextIsShopMerchant =
    data.isShopMerchant ?? targetUser.employeeProfile?.isShopMerchant ?? false;
  const nextOutletIds =
    data.outletIds !== undefined
      ? data.outletIds
      : data.outletId !== undefined
        ? data.outletId
          ? [data.outletId]
          : []
        : null;
  const nextOutletId =
    nextOutletIds !== null
      ? nextOutletIds[0] ?? null
      : data.outletId !== undefined
        ? data.outletId
        : targetUser.employeeProfile?.outletId ?? null;
  if (nextIsShopMerchant && !(nextOutletIds?.length || nextOutletId)) {
    return NextResponse.json(
      { error: "Outlet is required for shop merchants" },
      { status: 400 },
    );
  }

  const merCodesTouched =
    data.couponCodes !== undefined || data.wholesaleCouponCodes !== undefined;
  const merCodes = merCodesTouched
    ? splitStaffMerCodes({
        couponCodes: data.couponCodes ?? targetUser.couponCodes,
        wholesaleCouponCodes:
          data.wholesaleCouponCodes ?? targetUser.wholesaleCouponCodes,
      })
    : null;

  const beforeData = {
    name: targetUser.name,
    knownName: targetUser.knownName,
    nicNo: targetUser.nicNo,
    gender: targetUser.gender,
    dateOfBirth: targetUser.dateOfBirth,
    mobile: targetUser.mobile,
    shopifyUserIds: targetUser.shopifyUserIds,
    couponCodes: targetUser.couponCodes,
    wholesaleCouponCodes: targetUser.wholesaleCouponCodes,
    employeeProfile: targetUser.employeeProfile,
  };

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: idResult.data },
      data: {
        ...(data.name !== undefined && { name: data.name.trim() || null }),
        ...(data.knownName !== undefined && { knownName: data.knownName?.trim() || null }),
        ...(data.nicNo !== undefined && { nicNo: data.nicNo?.trim() || null }),
        ...(data.gender !== undefined && { gender: data.gender?.trim() || null }),
        ...(data.dateOfBirth !== undefined && { dateOfBirth: validDob ?? null }),
        ...(data.mobile !== undefined && { mobile: data.mobile?.trim() || null }),
        ...(data.shopifyUserIds !== undefined && { shopifyUserIds: data.shopifyUserIds }),
        ...(merCodes
          ? {
              couponCodes: merCodes.couponCodes,
              wholesaleCouponCodes: merCodes.wholesaleCouponCodes,
            }
          : {}),
      },
    });

    const profileData = {
      employeeNumber: data.employeeNumber?.trim() || null,
      epfNumber: data.epfNumber?.trim() || null,
      ...(data.locationId !== undefined && { locationId: data.locationId }),
      ...(data.departmentId !== undefined && { departmentId: data.departmentId }),
      ...(data.designationId !== undefined && { designationId: data.designationId }),
      ...(nextOutletIds === null &&
        data.outletId !== undefined && { outletId: data.outletId }),
      ...(nextOutletIds !== null && {
        outletId: nextOutletIds[0] ?? null,
      }),
      appointmentDate: validAppointment ?? undefined,
      ...(data.isRider !== undefined && { isRider: data.isRider }),
      ...(data.isShopMerchant !== undefined && {
        isShopMerchant: data.isShopMerchant,
      }),
      ...(data.internUserId !== undefined && { internUserId: data.internUserId }),
    };

    let profileId = targetUser.employeeProfile?.id ?? null;
    if (targetUser.employeeProfile) {
      await tx.employeeProfile.update({
        where: { id: targetUser.employeeProfile.id },
        data: profileData,
      });
    } else {
      const created = await tx.employeeProfile.create({
        data: {
          userId: idResult.data,
          companyId,
          ...profileData,
        },
      });
      profileId = created.id;
    }

    if (nextOutletIds !== null && profileId) {
      await tx.employeeProfileOutlet.deleteMany({
        where: { employeeProfileId: profileId },
      });
      if (nextOutletIds.length > 0) {
        await tx.employeeProfileOutlet.createMany({
          data: nextOutletIds.map((outletId) => ({
            employeeProfileId: profileId!,
            outletId,
          })),
        });
      }
    }

    if (data.financeLocationIds !== undefined) {
      await tx.userFinanceScope.deleteMany({ where: { userId: idResult.data } });
      if (data.financeLocationIds.length > 0) {
        await tx.userFinanceScope.createMany({
          data: data.financeLocationIds.map((locationId) => ({
            userId: idResult.data,
            locationId,
            companyId,
          })),
        });
      }
    }
  });

  const updated = await prisma.user.findUnique({
    where: { id: idResult.data },
    include: staffDetailInclude,
  });

  await writeAuditLog({
    companyId,
    actorUserId: auth.context!.user!.id,
    module: "staff",
    action: "staff_updated",
    entityType: "Staff",
    entityId: targetUser.id,
    summary: `Updated staff profile for ${updated?.name ?? updated?.email ?? targetUser.id}`,
    beforeData,
    afterData: updated,
  });

  return NextResponse.json(updated ? serializeStaffUser(updated) : null);
}
