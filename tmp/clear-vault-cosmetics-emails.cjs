/**
 * Clear cosmetics/merchant emails from Vault OS customer fields. Staff, audit and raw payload data stay.
 *   node scripts/with-env.mjs vault node tmp/clear-vault-cosmetics-emails.cjs            (preview)
 *   node scripts/with-env.mjs vault node tmp/clear-vault-cosmetics-emails.cjs --apply
 */
const { writeFileSync } = require("node:fs");
const { homedir } = require("node:os");
const { join } = require("node:path");
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();
const apply = process.argv.includes("--apply");
const RE =
  "cosmetic|cosmatic|^\\s*(info@lmj\\.lkl?|admin@lmj\\.lk|hpg\\.inoka@gmail\\.com|hgp\\.inoka@gmail\\.com|hph\\.inoka@gmali\\.com|(coolplanetpos1|kiribathgodapost1|dinuli\\.cosmetids|cos\\.salon1|cos\\.salon2|lmjtab6)@gmail\\.com)\\s*$";
// Staff and POS logins typed in as a customer's email.
const STAFF = `SELECT lower(trim(email)) FROM "User" WHERE email IS NOT NULL UNION SELECT lower(trim(email)) FROM "Invite"`;

const TARGETS = [
  ["ContactMaster", "email"],
  ["ContactEmail", "email"],
  ["Customer", "email"],
  ["Order", "customerEmail"],
  ["ShopifyAbandonedCheckout", "customerEmail"],
];

async function main() {
  const found = {};
  for (const [table, col] of TARGETS) {
    found[table] = await prisma.$queryRawUnsafe(
      `SELECT id, "${col}" AS email FROM "${table}" WHERE "${col}" ~* $1 OR lower(trim("${col}")) IN (${STAFF})`,
      RE
    );
    const addresses = [...new Set(found[table].map((r) => r.email.toLowerCase()))].sort();
    console.log(`${table}.${col}: ${found[table].length} rows\n  ${addresses.join("\n  ")}`);
  }
  if (!apply) return console.log("\nPreview only. Nothing changed.");

  // Old values, so the change can be undone.
  const backup = join(homedir(), `vault-email-backup-${Date.now()}.json`);
  writeFileSync(backup, JSON.stringify(found, null, 2), { flag: "wx" });
  console.log(`\nBackup: ${backup}`);

  const contacts = await prisma.contactMaster.findMany({
    where: { id: { in: found.ContactMaster.map((r) => r.id) } },
    select: { id: true, companyId: true, email: true },
  });
  const secondary = await prisma.contactEmail.findMany({
    where: { id: { in: found.ContactEmail.map((r) => r.id) } },
    select: { email: true, contactId: true, contact: { select: { companyId: true } } },
  });

  await prisma.$transaction([
    // Same record the Email cleanup page keeps.
    prisma.contactRemovedEmail.createMany({
      data: [
        ...contacts.map((c) => ({ companyId: c.companyId, contactId: c.id, email: c.email })),
        ...secondary.map((s) => ({ companyId: s.contact.companyId, contactId: s.contactId, email: s.email })),
      ].map((row) => ({ ...row, reason: "cosmetics_pattern" })),
    }),
    // Raw SQL on purpose: leaves updatedAt alone, so old orders do not look freshly changed.
    ...TARGETS.map(([table, col]) => {
      const ids = found[table].map((r) => r.id);
      return table === "ContactEmail"
        ? prisma.$executeRawUnsafe(`DELETE FROM "ContactEmail" WHERE id = ANY($1)`, ids)
        : prisma.$executeRawUnsafe(`UPDATE "${table}" SET "${col}" = NULL WHERE id = ANY($1)`, ids);
    }),
  ]);
  console.log("Cleared.");
}

main()
  .finally(() => prisma.$disconnect())
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
