import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // node-pty is a native addon. Keep it out of the server bundle.
  serverExternalPackages: ["node-pty"],
};

export default nextConfig;
