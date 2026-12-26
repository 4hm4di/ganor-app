import "server-only"
import { visitorIp } from "./requestInfo"
import { TURNSTILE_ACTION, TURNSTILE_HOST } from "./turnstile"

// Checks a Turnstile answer with Cloudflare. Each answer works once, for this site and this form only.
// If Cloudflare's checker itself is down, guests are let through: the database limits still apply.
export async function isHuman(token: string | undefined) {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim()
  if (!secret) return true
  if (!token || token.length > 2048) return false
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token, remoteip: await visitorIp() }),
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    })
    if (res.status >= 500) throw new Error(`siteverify ${res.status}`)
    const r = (await res.json()) as { success?: boolean; hostname?: string; action?: string; "error-codes"?: string[] }
    if (r["error-codes"]?.some((c) => c === "internal-error" || c.endsWith("-input-secret"))) throw new Error(r["error-codes"].join())
    return r.success === true && r.hostname === TURNSTILE_HOST && r.action === TURNSTILE_ACTION
  } catch (e) {
    console.error("Bot check unavailable, RSVP let through:", e instanceof Error ? e.message : e)
    return true
  }
}
