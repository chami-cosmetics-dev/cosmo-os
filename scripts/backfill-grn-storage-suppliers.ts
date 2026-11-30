/** Dry run by default. Uses existing Neon PI history to create valid supplier roots. */
import { PrismaClient } from "@prisma/client";
import { backfillGrnStorageSuppliers } from "@/lib/grn-storage/bootstrap-suppliers";

const db = new PrismaClient();
backfillGrnStorageSuppliers(db, process.argv.includes("--apply"))
  .then((result) => console.log(JSON.stringify({ mode: process.argv.includes("--apply") ? "apply" : "dry-run", ...result })))
  .catch((cause) => { console.error(cause); process.exitCode = 1; })
  .finally(async () => db.$disconnect());
