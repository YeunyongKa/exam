import type { NextConfig } from "next";

// Security headers applied to every route. The exam pages in later phases
// add their own Content-Security-Policy once Monaco's needs are known.
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  // Every page in this app is per-user and auth-gated, so pages render on
  // each request. Cache Components is left off on purpose.
  cacheComponents: false,
  poweredByHeader: false,
  experimental: {
    serverActions: {
      // Test case inputs (up to 1 MB) and student list uploads (up to 2 MB).
      // Vercel caps request bodies at 4.5 MB.
      bodySizeLimit: "4mb",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
