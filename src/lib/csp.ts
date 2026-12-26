// Content Security Policy. Pages get a fresh nonce on every request (set by the proxy):
// only scripts carrying it run, so an injected <script> or inline handler does nothing.
// Next.js adds the nonce to its own scripts; the two tiny head scripts in the root layout read it.
// Styles keep 'unsafe-inline' (React style attributes need it); scripts no longer do.
const SUPABASE = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://*.supabase.co"
const SUPABASE_WS = SUPABASE.replace(/^https:/, "wss:")

export const NONCE_HEADER = "x-nonce"

// 128 random bits, base64.
export function newNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return btoa(String.fromCharCode(...bytes))
}

const shared = [
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${SUPABASE}`,
  "font-src 'self' data:",
  `connect-src 'self' ${SUPABASE} ${SUPABASE_WS} https://formsubmit.co https://*.sibforms.com https://api.paystack.co`,
  // Paystack is listed ahead of checkout going live. challenges.cloudflare.com is the bot check on RSVPs.
  "frame-src https://checkout.paystack.com https://challenges.cloudflare.com",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://formsubmit.co https://*.sibforms.com",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
]

export function pageCsp(nonce: string, dev = process.env.NODE_ENV === "development") {
  // 'strict-dynamic': scripts the nonced ones load (Next's page chunks) are trusted too.
  // The host list is only a fallback for old browsers that don't understand nonces.
  const script = `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://js.paystack.co https://challenges.cloudflare.com${dev ? " 'unsafe-eval'" : ""}`
  return ["default-src 'self'", script, ...shared].join("; ")
}

// Files served as they are (images, SVGs, fonts, the web manifest): no scripts at all.
export const FILE_CSP = ["default-src 'none'", "img-src 'self' data:", "style-src 'unsafe-inline'", "font-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'"].join("; ")
