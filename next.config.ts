import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Playwright is a Node-only dependency used by the live-run route. Keep it
  // out of the bundler so it is required at runtime and never reaches client code.
  serverExternalPackages: ["playwright", "playwright-core"],
  outputFileTracingRoot: import.meta.dirname,
};

export default nextConfig;
