import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  serverExternalPackages: ["@codescope/analysis-engine", "typescript", "tar-stream"],
};

export default config;
