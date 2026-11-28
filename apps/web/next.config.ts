import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["@codescope/analysis-engine", "typescript", "tar-stream"],
};

export default config;
