import type { NextConfig } from "next"
import { FILE_CSP } from "./src/lib/csp"

// Content Security Policy: pages get a per-request nonce policy from the proxy (src/lib/csp.ts).
// Files served as they are (images, SVGs, fonts) get a no-script policy below. It must not match pages:
// Vercel lets the page's own policy win, Cloudflare lets this one win.
const SECURITY_HEADERS = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(self), usb=(), interest-cohort=()" },
  // Asks AI tools not to train on pages or images (honoured by some; robots.txt and the proxy do the rest).
  { key: "X-Robots-Tag", value: "noai, noimageai" },
]

// Signed-in and private pages: never stored by browsers, proxies or search engines.
const PRIVATE_HEADERS = [
  { key: "Cache-Control", value: "private, no-store, max-age=0" },
  { key: "X-Robots-Tag", value: "noindex, nofollow, noai, noimageai" },
]

// Pages depend on the signed-in host (cookies), so they render per request.
// Cache Components can come later for public event pages.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Rating (/r) and ticket (/t) links carry a private token: never leak it in referrers, caches or search indexes.
  // The homepage is the ganor.ng landing page, exported in launch mode into public/ (tools/export_app.py in the site repo).
  // The public homepage and legal pages live on ganor.ng; app.ganor.ng is for hosts and gate teams.
  async redirects() {
    return [
      { source: "/index.html", destination: "/", permanent: true },
      ...["docs", "terms", "privacy", "refunds", "acceptable-use", "ticket-delivery"].map((p) => ({ source: `/${p}.html`, destination: `https://ganor.ng/${p}.html`, permanent: true })),
      // The host money page was called Wallet; it shows earnings only (Ganor holds no balance).
      { source: "/dashboard/wallet", destination: "/dashboard/earnings", permanent: true },
    ]
  },
  async rewrites() {
    return { beforeFiles: [], afterFiles: [], fallback: [] }
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      { source: "/:file(.*\\.[a-z0-9]+)", headers: [{ key: "Content-Security-Policy", value: FILE_CSP }] },
      { source: "/dashboard/:path*", headers: PRIVATE_HEADERS },
      { source: "/dashboard", headers: PRIVATE_HEADERS },
      { source: "/gate/:path*", headers: PRIVATE_HEADERS },
      { source: "/gate", headers: PRIVATE_HEADERS },
      { source: "/hq/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noai, noimageai" }, { key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "private, no-store, max-age=0" }] },
      { source: "/hq", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noai, noimageai" }, { key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "private, no-store, max-age=0" }] },
      {
        source: "/t/:token*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow, noai, noimageai" },
        ],
      },
      {
        source: "/pay/:reference*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow, noai, noimageai" },
        ],
      },
      {
        source: "/r/:token*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ]
  },
}

export default nextConfig
