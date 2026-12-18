import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@isha/agency-domain"],
  poweredByHeader: false,
  devIndicators: false,
  // The root AGENTS.md is the repository's source of agent guidance.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
