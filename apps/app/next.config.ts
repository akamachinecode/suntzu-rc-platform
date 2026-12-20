import { existsSync, readdirSync } from "node:fs";
import type { NextConfig } from "next";

// Baseline security headers for every response. Cloudflare can add more at the edge.
// Geolocation is allowed for the site itself: "Near me" asks for it and keeps it in the browser;
// "Can I fly here?" sends the point to our API to check the airspace (traces don't keep it).
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value:
      "camera=(), microphone=(), geolocation=(self), payment=(), usb=(), serial=(), bluetooth=(), browsing-topics=()",
  },
];

// No page may be framed by another site, except the clubs' widget (/embed), which exists for it
// and sends its own policy. Pop-ups this site opens can't reach back into it (COOP). The content
// security policy of every page is set per request, with its nonce, by src/proxy.ts (src/lib/csp.ts).
const noFraming = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
];

// Files in public/ keep their name when they change, and Next.js sends them with max-age=0, so every visit
// asks for each one again. They're kept a day instead, then served for up to a week more while the browser
// or Cloudflare checks for a new copy. A file that must change sooner (a price list): give it a new name,
// or its own rule below. One rule per file or folder of public/, read when the app is built.
const publicCache = [
  { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
];
const publicPaths = existsSync("public")
  ? readdirSync("public", { withFileTypes: true })
      // Dotfiles aren't served; a name with a pattern character ("(", ":", "*") would be read as a pattern.
      .filter((entry) => !entry.name.startsWith(".") && !/[()*+?:{}\\[\]]/.test(entry.name))
      .map((entry) => (entry.isDirectory() ? `/${entry.name}/:path*` : `/${entry.name}`))
  : [];

const nextConfig: NextConfig = {
  // Self-contained server bundle for Docker. Set by the Dockerfile (EC2 target) only.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  poweredByHeader: false,
  transpilePackages: ["@workspace/ui"],
  // Resized pictures (/_next/image) are kept a day, in the container and at Cloudflare's edge (its
  // cache rule follows this cache-control). The container's copy is lost on every deploy, so Cloudflare
  // must cache them (docs/CLOUDFLARE.md, "Caching the app's pictures"). A changed picture gets a new
  // file name, or it can take a day to show. Keep the default format (WebP): Cloudflare's cache ignores
  // `Vary: Accept`, so a second format (AVIF) could reach a browser that can't show it.
  images: { minimumCacheTTL: 86400 },
  reactCompiler: true,
  // Cache Components stay off until the templates are adapted to them (Next.js 17 turns them on by default).
  // Use the caching model described in node_modules/next/dist/docs/01-app/02-guides/caching-without-cache-components.md
  cacheComponents: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/((?!embed/).*)", headers: noFraming },
      ...publicPaths.map((source) => ({ source, headers: publicCache })),
    ];
  },
};

export default nextConfig;
