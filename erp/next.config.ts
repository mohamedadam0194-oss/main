import type { NextConfig } from "next";
import { webConfig } from "./src/lib/web-config";

const config: NextConfig = {
  env: webConfig(process.env),
  poweredByHeader: false,
  serverExternalPackages: ["firebase-admin", "exceljs"],
  outputFileTracingRoot: import.meta.dirname,
  turbopack: { root: import.meta.dirname },
  async headers() {
    return [{
      source: "/(.*)",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "Strict-Transport-Security", value: "max-age=63072000" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "X-Robots-Tag", value: "noindex" },
      ],
    }];
  },
};
export default config;
