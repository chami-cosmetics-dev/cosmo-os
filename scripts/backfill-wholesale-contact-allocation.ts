/**
 * Move contact numbers from WH-coupon orders into the WholeSale allocation bucket.
 *
 * Usage:
 *   node scripts/with-env.mjs cosmo-dev npx tsx --tsconfig tsconfig.scripts.json scripts/backfill-wholesale-contact-allocation.ts --dry-run
 *   node scripts/with-env.mjs cosmo-dev npx tsx --tsconfig tsconfig.scripts.json scripts/backfill-wholesale-contact-allocation.ts --apply
 *
 * Production writes need --apply --allow-prod after a dry-run.
 */

import { prisma } from "../lib/prisma";
import { syncContactMasterSafely } from "../lib/contact-master-sync";
import { WHOLESALE_ASSIGNED_MERCHANT, isWholesaleAssignedMerchant } from "../lib/contacts/staff-sales-allocation";
import { orderUsesWholesaleCoupon } from "../lib/contacts/wholesale-order-allocation";
import { buildPhoneLookupVariants } from "../lib/phone-lookup";

function parseArgs(argv: string[]) {
  return {
    apply: argv.includes("--apply"),
    allowProd: argv.includes("--allow-prod"),
    dryRun: !argv.includes("--apply") || argv.includes("--dry-run"),
  };
}

function databaseLooksLikeProd(): boolean {
  const url = process.env.DATABASE_URL ?? "";
  return (
    /prod/i.test(url) ||
    process.env.COSMO_ENV === "cosmo-prod" ||
    url.includes("ep-withered-waterfall-a1y2s80g")
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.apply && databaseLooksLikeProd() && !args.allowProd) {
    throw new Error("Refusing production write. Re-run with --apply --allow-prod after dry-run.");
  }

  const companies = await prisma.company.findMany({ select: { id: true, name: true } });
  const summary = {
    companies: companies.length,
    wholesaleOrders: 0,
    skippedNoPhone: 0,
    contactsMatched: 0,
    alreadyWholesale: 0,
    wouldMove: 0,
    createdOrUpdated: 0,
    conflicts: 0,
  };

  for (const company of companies) {
    const orders = await prisma.order.findMany({
      where: {
        companyId: company.id,
        cancelledAt: null,
        NOT: { financialStatus: "voided" },
      },
      select: {
        id: true,
        shopifyOrderId: true,
        orderNumber: true,
        name: true,
        sourceName: true,
        discountCodes: true,
        rawPayload: true,
        customerEmail: true,
        customerPhone: true,
        createdAt: true,
        assignedMerchant: { select: { name: true, email: true } },
      },
      orderBy: { createdAt: "asc" },
    });

    for (const order of orders) {
      if (
        !orderUsesWholesaleCoupon({
          sourceName: order.sourceName,
          discountCodes: order.discountCodes,
          rawPayload: order.rawPayload,
        })
      ) {
        continue;
      }
      summary.wholesaleOrders += 1;
      const phone = order.customerPhone?.trim() || null;
      if (!phone && !order.customerEmail?.trim()) {
        summary.skippedNoPhone += 1;
        continue;
      }

      if (args.dryRun && !args.apply) {
        if (!phone) {
          summary.skippedNoPhone += 1;
          continue;
        }
        const variants = buildPhoneLookupVariants(phone);
        const contact = await prisma.contactMaster.findFirst({
          where: {
            companyId: company.id,
            OR: [
              { phoneNumber: { in: variants } },
              { phones: { some: { phoneNumber: { in: variants } } } },
            ],
          },
          select: { id: true, assignedMerchant: true },
        });
        if (!contact) {
          summary.wouldMove += 1;
          continue;
        }
        summary.contactsMatched += 1;
        if (isWholesaleAssignedMerchant(contact.assignedMerchant)) {
          summary.alreadyWholesale += 1;
        } else {
          summary.wouldMove += 1;
        }
        continue;
      }

      const result = await syncContactMasterSafely({
        companyId: company.id,
        sourceLabel: "Wholesale allocation backfill",
        sourceType: "order_backfill",
        sourceId: order.shopifyOrderId,
        orderNumber: order.orderNumber ?? order.name,
        occurredAt: order.createdAt,
        email: order.customerEmail,
        phoneNumber: order.customerPhone,
        recentMerchant: order.assignedMerchant?.name ?? order.assignedMerchant?.email ?? null,
        assignedMerchantMer: null,
        wholesaleOrder: true,
        auditBehavior: "summary_only",
      });
      if (result.status === "conflict") summary.conflicts += 1;
      else if (result.status !== "skipped_no_identifier") summary.createdOrUpdated += 1;
    }
  }

  console.log(
    JSON.stringify(
      {
        mode: args.apply ? "apply" : "dry-run",
        bucket: WHOLESALE_ASSIGNED_MERCHANT,
        ...summary,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
