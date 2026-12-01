import { PrismaClient } from "@prisma/client"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"

// Use compiled-like import via dynamic tsx path — call the TS module through a thin wrapper.
// For verification we reimplement the outcome check with the same helper after building isn't needed:
// run via npx tsx instead.

const require = createRequire(import.meta.url)
const prisma = new PrismaClient()

async function main() {
  // Prefer tsx path — this script is invoked with: node scripts/with-env.mjs vault npx tsx tmp/verify-sv-dump-last-purchase.ts
  console.log("use the .ts verifier")
}

main().finally(() => prisma.$disconnect())
