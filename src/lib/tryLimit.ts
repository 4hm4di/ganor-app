import "server-only"
import { visitorIp } from "./requestInfo"

// How often one visitor may try something, counted by Cloudflare (limits are in wrangler.jsonc).
// Supabase sees every sign-in as coming from this server, so without this one person guessing
// passwords could use up everybody's allowance. Off Cloudflare there is no counter: always allowed.
type Limiter = { limit(o: { key: string }): Promise<{ success: boolean }> }
type Name = "SIGN_IN_LIMIT" | "EMAIL_LIMIT"

export const TOO_MANY_TRIES = "Too many tries just now. Try again later."

export async function mayTry(name: Name) {
  const ctx = (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")] as { env?: Record<string, unknown> } | undefined
  const limiter = ctx?.env?.[name] as Limiter | undefined
  const ip = limiter ? await visitorIp() : ""
  if (!limiter || !ip) return true
  try {
    return (await limiter.limit({ key: ip })).success
  } catch {
    return true
  }
}
