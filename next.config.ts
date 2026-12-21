import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/api/admin/meta-ads-report": ["./lib/meta-ads/template.xlsx"],
    "/api/cron/meta-ads-report-email": ["./lib/meta-ads/template.xlsx"],
    "/api/admin/company/email-templates/test-send": ["./lib/meta-ads/template.xlsx"],
  },
};

export default nextConfig;
