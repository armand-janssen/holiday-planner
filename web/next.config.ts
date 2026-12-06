import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const config: NextConfig = {
  // The shared package is plain TypeScript without a build step.
  transpilePackages: ["@holiday-planner/shared"],
  // The image runs only the traced files (web/Dockerfile). The root is the repo, not web/: the
  // shared package, the locales and the hoisted node_modules live there.
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("..", import.meta.url)),
  poweredByHeader: false,
  // On every answer, /api/... included. Not stricter than strict-origin-when-cross-origin:
  // OpenStreetMap's tile servers want a Referer. HSTS comes from the HTTPS proxy (setup-server.sh).
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default config;
