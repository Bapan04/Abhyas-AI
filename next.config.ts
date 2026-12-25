import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // The microphone is only ever needed by our own origin.
  { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  // Database drivers are loaded from node_modules at runtime, not bundled.
  serverExternalPackages: ["pg", "@electric-sql/pglite"],
  // The embedded Postgres reads its engine files from disk; make sure they
  // are copied into the standalone output.
  outputFileTracingIncludes: {
    "/api/**": [
      "./node_modules/@electric-sql/pglite/dist/*.wasm",
      "./node_modules/@electric-sql/pglite/dist/*.data",
    ],
  },
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
