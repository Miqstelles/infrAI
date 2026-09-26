import type { NextConfig } from "next";
import { config } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const webDirectory = dirname(fileURLToPath(import.meta.url));

config({
  path: resolve(webDirectory, "../../.env"),
  quiet: true,
});

const nextConfig: NextConfig = {
  serverExternalPackages: ["pg"],
};

export default nextConfig;
