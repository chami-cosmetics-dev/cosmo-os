/**
 * Vercel Ignored Build Step.
 * Exit 0 = skip deployment, exit 1 = proceed with build.
 * @see https://vercel.com/docs/project-configuration/git-settings#ignored-build-step
 */

const ref = process.env.VERCEL_GIT_COMMIT_REF ?? "";

// Mobile rider app is built with Expo/EAS, not Vercel. Skip preview deploys for mobile branches.
if (/^feature\/mobile/i.test(ref)) {
  console.log(`[vercel] Skipping build for mobile feature branch: ${ref}`);
  process.exit(0);
}

// Every push builds in both projects. cosmo-os previews already catch build errors.
if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_PROJECT_ID === "prj_1QaB3w2ywJaLF8dMCFHV2so06kkd") {
  console.log("[vercel] Skipping vault-os preview build");
  process.exit(0);
}

process.exit(1);
