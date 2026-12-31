import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

// Pragmatic CSP: Next.js (RSC hydration payloads) and app/layout.tsx's own
// service-worker-registration snippet both rely on inline <script> tags, so
// script-src needs 'unsafe-inline' — a strict nonce-based CSP would require
// per-request nonce injection via middleware, a much bigger change. This
// still blocks the common case (loading a script/style/image/connection
// from an attacker-controlled origin) by restricting every source list to
// 'self' plus the specific external hosts this app actually uses.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";

// The browser SDK POSTs events to Sentry's ingest host, which connect-src must
// allow or the browser refuses the request outright — errors are captured by the
// SDK and then silently dropped, with nothing visible except a console warning
// nobody is watching in production. That was the state of this app until now.
//
// Derived from the DSN rather than hardcoded so the two can never drift: the
// ingest origin IS the DSN's origin (https://oXXXX.ingest.<region>.sentry.io).
// A missing or malformed DSN just leaves the directive unchanged.
let sentryIngestOrigin = "";
try {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (dsn) sentryIngestOrigin = new URL(dsn).origin;
} catch {
  console.warn("[csp] NEXT_PUBLIC_SENTRY_DSN is not a valid URL — Sentry ingest not added to connect-src");
}
// React's dev-mode debugging (stack-trace reconstruction) needs eval() —
// harmless to allow only in development since React never uses eval() in
// production (confirmed via the browser's own console warning without this).
const scriptSrc = process.env.NODE_ENV === "production"
  ? "script-src 'self' 'unsafe-inline'"
  : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
const csp = [
  "default-src 'self'",
  scriptSrc,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://theloanconnection.com.sg",
  "font-src 'self' data:",
  `connect-src ${["'self'", supabaseUrl, sentryIngestOrigin].filter(Boolean).join(" ")}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // Pin Turbopack's project root to this folder. Without it, Turbopack on this
  // Windows machine intermittently inferred C:\Users\work (the parent) as the
  // root, so PostCSS resolved `@import "tailwindcss"` from there and failed
  // with "Can't resolve 'tailwindcss' in 'C:\Users\work'".
  turbopack: {
    root: __dirname,
  },

  // HUB never uses next/image, but Next still answers /_next/image by default,
  // and that image resizer has had several published remote-code-execution holes.
  // Off = one less public door. Turn it back on only if next/image is adopted.
  images: { unoptimized: true },

  // Stops "next dev" writing its own AGENTS.md into the project (CLAUDE.md is ours).
  agentRules: false,
  experimental: { agentUpgrade: false },

  // pdf-parse (via pdfjs-dist) dynamically loads a separate worker script at
  // runtime — bundling it breaks that file resolution ("Setting up fake
  // worker failed", confirmed live). Keeping it external lets Node resolve
  // it normally instead.
  //
  // @napi-rs/canvas supplies the DOM globals pdfjs-dist expects (DOMMatrix,
  // ImageData, Path2D), which Node does not have. Without it pdf-parse throws
  // "DOMMatrix is not defined" at load on Vercel and every PDF read silently
  // falls back to reading the PDF itself — confirmed in production logs, and it had been
  // degrading Banks' Insights the same way. It is a native module, so it must
  // stay external too: bundling a .node binary breaks its resolution.
  // exceljs: mass-upload template build/parse (lib/insurance/caseImportXlsx.ts) —
  // plain Node package, loaded at runtime rather than bundled.
  serverExternalPackages: ["pdf-parse", "pdfjs-dist", "@napi-rs/canvas", "exceljs"],

  // Installing @napi-rs/canvas is not enough on Vercel. pdfjs-dist require()s
  // it dynamically inside a try/catch, so Next's output file tracing never sees
  // a static import to follow and leaves it out of the deployed function —
  // producing "Cannot find module '@napi-rs/canvas'" from
  // /var/task/node_modules at runtime even though it is in package.json.
  // Force-include it for every route that reads a PDF. The glob covers the
  // whole @napi-rs scope on purpose: the platform binary installs as its OWN
  // package (@napi-rs/canvas-linux-x64-gnu on Vercel), so including only
  // @napi-rs/canvas would ship the wrapper without the .node it loads.
  //
  // pdfjs-dist/legacy/build is here for the same reason, one file over: pdfjs
  // loads pdf.worker.mjs by PATH at runtime rather than importing it, so the
  // tracer never sees it either. With canvas fixed, production then failed on
  // "Setting up fake worker failed: Cannot find module .../pdf.worker.mjs" —
  // the same class of miss. Scoped to legacy/build (what pdf-parse v2 uses)
  // rather than the whole package, to keep the function small; if a CJK PDF
  // ever fails on missing character maps, cmaps/ would need adding too.
  outputFileTracingIncludes: {
    "/api/insurance/cases/extract-lo": ["./node_modules/@napi-rs/**", "./node_modules/pdfjs-dist/legacy/build/**"],
    "/api/property/cases/extract-lo": ["./node_modules/@napi-rs/**", "./node_modules/pdfjs-dist/legacy/build/**"],
    "/api/cron/bank-intelligence": ["./node_modules/@napi-rs/**", "./node_modules/pdfjs-dist/legacy/build/**"],
    "/api/admin/insurance/bank-intelligence": ["./node_modules/@napi-rs/**", "./node_modules/pdfjs-dist/legacy/build/**"],
    "/api/admin/insurance/bank-intelligence/refresh": ["./node_modules/@napi-rs/**", "./node_modules/pdfjs-dist/legacy/build/**"],
  },
  // One login page for every plan and for admins (/login, /forgot-password).
  // The old per-app addresses stay alive as permanent redirects so bookmarks,
  // iPad home-screen icons and links in old emails keep working. The query
  // string (?registered=true, ?reason=…) is carried over automatically.
  async redirects() {
    return [
      { source: "/insurance/login", destination: "/login", permanent: true },
      { source: "/property/login", destination: "/login", permanent: true },
      { source: "/insurance/forgot-password", destination: "/forgot-password", permanent: true },
      { source: "/property/forgot-password", destination: "/forgot-password", permanent: true },
      // Premium's pages moved from /insurance/dashboard/* to /premium/* (2026-12-03,
      // visible address only: API routes, DB values and admin URLs keep "insurance").
      // These keep old links alive: Privyr "Case URL"s already sent, bookmarks,
      // iPad home-screen icons, invite links (/insurance/signup?token=…) still
      // in inboxes. First match wins, so the login lines above stay ahead.
      { source: "/insurance", destination: "/premium", permanent: true },
      { source: "/insurance/dashboard", destination: "/premium", permanent: true },
      { source: "/insurance/dashboard/:path*", destination: "/premium/:path*", permanent: true },
      { source: "/insurance/:path*", destination: "/premium/:path*", permanent: true },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

// Source-map upload turns a minified production stack trace ("a.f is not a
// function" at bundle-3f2a.js:1:48210) into real file names and line numbers.
// Sentry.init() in instrumentation.ts/instrumentation-client.ts reports errors
// either way; this is purely about them being readable.
//
// Gated on SENTRY_AUTH_TOKEN rather than switched on outright: a local `npm run
// build` has no token and must not fail because of it. Set the token in Vercel
// and production builds start uploading; leave it unset anywhere else and the
// build behaves exactly as before.
const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN;

export default withSentryConfig(nextConfig, {
    silent: true,
    // Slugs, not secrets — they appear in the Sentry dashboard URL. Defaulted
    // here so the only thing that has to be configured in Vercel is the token.
    org: process.env.SENTRY_ORG ?? 'the-loan-connection',
    project: process.env.SENTRY_PROJECT ?? 'javascript-nextjs',
    authToken: sentryAuthToken,
    // Deliberately NOT pinned to a region. This org's data lives on Sentry's EU
    // instance, but an `sntrys_…` org token already carries its own region_url
    // and sentry-cli reads it — hardcoding de.sentry.io here would override the
    // token's own auth URL and can fail authentication instead of fixing it.
    // SENTRY_URL stays available as an escape hatch if upload ever 404s.
    sentryUrl: process.env.SENTRY_URL,
    sourcemaps: {
        disable: !sentryAuthToken,
        // Upload the maps to Sentry, then delete them from the build output.
        // Without this they are served publicly alongside the bundles and
        // anyone can reconstruct the entire source of the app.
        deleteSourcemapsAfterUpload: true,
    },
});
