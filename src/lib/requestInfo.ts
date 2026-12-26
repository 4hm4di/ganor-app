import "server-only"
import { headers } from "next/headers"

// Who is asking, and on which address. The app runs on Cloudflare (Vercel kept as a fallback), and each one puts the
// visitor's real address in a different header. Only the header written by the host we are on can be
// trusted: a visitor can send any of the others themselves.
export const onCloudflare = () => typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers"

export async function visitorIp() {
  const h = await headers()
  if (onCloudflare()) return h.get("cf-connecting-ip") ?? ""
  return (h.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || h.get("x-real-ip") || ""
}

// The site's own address for links in pages, emails and sign-in messages, like https://app.ganor.ng
export async function siteOrigin() {
  const h = await headers()
  const host = (onCloudflare() ? null : h.get("x-forwarded-host")) ?? h.get("host") ?? "app.ganor.ng"
  const local = host.startsWith("localhost") || host.startsWith("127.")
  return `${local ? "http" : "https"}://${host}`
}
