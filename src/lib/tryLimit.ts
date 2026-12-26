import "server-only"
import { visitorIp } from "./requestInfo"

// How often one visitor may try something, counted by Cloudflare (limits are in wrangler.jsonc).
// Supabase sees every sign-in as coming from this server, so without this one person guessing
// passwords could use up everybody's allowance. Off Cloudflare there is no counter: always allowed.
type Limiter = { limit(o: { key: string }): Promise<{ success: boolean }> }
type Name = "SIGN_IN_LIMIT" | "EMAIL_LIMIT" | "UNSURE_LIMIT" | "UNSURE_EVENT_LIMIT" | "PAY_LIMIT"

export const TOO_MANY_TRIES = "Too many tries just now. Try again later."

// Counted per visitor, or against `key` when one is given (an event, say).
export async function mayTry(name: Name, key?: string) {
  const ctx = (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")] as { env?: Record<string, unknown> } | undefined
  const limiter = ctx?.env?.[name] as Limiter | undefined
  const who = limiter ? key ?? (await visitorIp()) : ""
  if (!limiter || !who) return true
  try {
    return (await limiter.limit({ key: who })).success
  } catch {
    return true
  }
}
