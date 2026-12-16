import type { NextConfig } from "next";

const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
const appHost = appUrl && new URL(/^https?:\/\//i.test(appUrl) ? appUrl : "http://" + appUrl).hostname;

const nextConfig: NextConfig = {
  // Keep route discovery inside this app even when a parent directory has a lockfile.
  outputFileTracingRoot: process.cwd(),
  outputFileTracingIncludes: {
    "/check-ins/*/receipt/*": ["./assets/receipt-fonts/**/*", "./public/img/goldenskywave-email-logo.png"],
    "/reservations/*": ["./public/img/goldenskywave-email-logo.png"],
  },
  turbopack: { root: process.cwd() },
  async rewrites() {
    return [
      { source: "/id-upload/:token", destination: "/api/id-upload-sessions/:token?view=upload" },
      { source: "/gcash-proof/:token", destination: "/api/gcash-proofs/:token?view=upload" },
      { source: "/signed-check-in-form/:token", destination: "/api/signed-check-in-forms/:token?view=upload" },
    ];
  },
  // Server action arguments and QR upload URLs can contain private data.
  logging: { serverFunctions: false, incomingRequests: false },
  allowedDevOrigins: appHost ? [appHost] : [],
};

export default nextConfig;
