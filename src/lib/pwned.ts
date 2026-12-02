import "server-only"
import { createHash } from "node:crypto"

// Leaked-password check (Have I Been Pwned "Pwned Passwords", k-anonymity): only the first
// 5 characters of the password's SHA-1 leave this server, never the password. Supabase's own
// check needs a paid plan, so Ganor checks every password it sets here.
// If the service can't be reached the password is allowed (sign-up never breaks on it).
export const LEAKED_PASSWORD = "That password has appeared in a data leak, so it's easy to guess. Choose a different one."

export async function isLeakedPassword(password: string): Promise<boolean> {
  if (!password) return false
  const sha1 = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase()
  const prefix = sha1.slice(0, 5)
  const suffix = sha1.slice(5)
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { "Add-Padding": "true", "User-Agent": "Ganor password check" },
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    })
    if (!res.ok) return false
    for (const line of (await res.text()).split("\n")) {
      const [hash, count] = line.trim().split(":")
      if (hash === suffix && Number(count) > 0) return true
    }
    return false
  } catch {
    return false
  }
}
