import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/api/admin/meta-ads-report": ["./lib/meta-ads/template.xlsx"],
  },
};

export default nextConfig;
