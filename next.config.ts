import type { NextConfig } from "next";

// Pin the project root (a package-lock.json in a parent folder would otherwise confuse Turbopack).
const root = process.cwd();

const isDev = process.env.NODE_ENV === "development";

/**
 * Content-Security-Policy. Everything is served from our own origin: no CDNs, no third-party
 * scripts, fonts are self-hosted by next/font, and Meta / Google / web-push calls happen on the
 * server. 'unsafe-inline' is needed for Next's inline bootstrap scripts and the theme script
 * (a nonce would force every page — including the offline page cached by the service worker —
 * to render per request); 'unsafe-eval' and ws: only in `next dev`.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // tel: and wa.me links need no permissions; block the rest.
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  // Self-contained server (systemd on the Droplet): `.next/standalone/server.js` (see scripts/postbuild.mjs).
  output: "standalone",
  outputFileTracingRoot: root,
  poweredByHeader: false,
  // Loaded from node_modules at runtime instead of being bundled.
  serverExternalPackages: ["pg", "bcryptjs", "web-push", "exceljs", "@napi-rs/canvas"],
  // Fonts read at runtime by the WhatsApp image renderer (lib/whatsapp/images.ts).
  outputFileTracingIncludes: {
    "/**": ["./node_modules/@fontsource/noto-sans*/files/*-{latin,latin-ext,devanagari,bengali}-{400,700}-normal.woff"],
  },
  turbopack: {
    root,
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
      // The service worker must always be revalidated so updates roll out.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
    ];
  },
};

export default nextConfig;
