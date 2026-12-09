import "dotenv/config"
import { PrismaClient } from "@prisma/client"
import { z } from "zod"

const trimmed = z.string().trim().min(1)
const item = z.object({
  cosmoSupplierId: trimmed.max(200),
  code: trimmed
    .max(32)
    .transform((v) => v.toUpperCase())
    .refine((v) => /^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(v)),
  name: trimmed.max(200),
  contactNumber: z.string().trim().max(64).optional().nullable(),
  email: z.string().trim().max(320).optional().nullable(),
  address: z.string().trim().max(2000).optional().nullable(),
  sourceUpdatedAt: z.string().datetime().optional(),
})
const payload = z.object({
  contractVersion: z.literal("cosmo-supplier-directory.v1"),
  cosmoCompanyId: trimmed.max(200),
  sentAt: z.string().datetime(),
  items: z.array(item).max(5000),
})

const prisma = new PrismaClient()
try {
  const suppliers = await prisma.supplier.findMany({
    orderBy: [{ name: "asc" }, { code: "asc" }],
    select: {
      id: true,
      code: true,
      name: true,
      contactNumber: true,
      email: true,
      address: true,
      updatedAt: true,
      companyId: true,
    },
  })
  const body = {
    contractVersion: "cosmo-supplier-directory.v1",
    cosmoCompanyId: suppliers[0]?.companyId ?? "x",
    sentAt: new Date().toISOString(),
    items: suppliers.map((r) => ({
      cosmoSupplierId: r.id,
      code: r.code,
      name: r.name,
      contactNumber: r.contactNumber,
      email: r.email,
      address: r.address,
      sourceUpdatedAt: r.updatedAt.toISOString(),
    })),
  }
  const parsed = payload.safeParse(body)
  console.log(
    JSON.stringify(
      {
        count: suppliers.length,
        companyId: body.cosmoCompanyId,
        ok: parsed.success,
        error: parsed.success ? null : parsed.error.flatten(),
      },
      null,
      2,
    ),
  )
} finally {
  await prisma.$disconnect()
}
