import type { NextConfig } from "next";

const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
const appHost = appUrl && new URL(/^https?:\/\//i.test(appUrl) ? appUrl : "http://" + appUrl).hostname;

const nextConfig: NextConfig = {
  // Keep route discovery inside this app even when a parent directory has a lockfile.
  outputFileTracingRoot: process.cwd(),
  outputFileTracingIncludes: { "/check-ins/*/receipt/*": ["./assets/receipt-fonts/**/*", "./public/img/goldenskywave-email-logo.png"] },
  turbopack: { root: process.cwd() },
  // Server action arguments and QR upload URLs can contain private data.
  logging: { serverFunctions: false, incomingRequests: false },
  allowedDevOrigins: appHost ? [appHost] : [],
};

export default nextConfig;
