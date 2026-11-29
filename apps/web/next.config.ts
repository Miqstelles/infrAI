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
  images: {
    remotePatterns: [new URL("https://avatars.githubusercontent.com/u/*?s=80")],
  },
};

export default nextConfig;
