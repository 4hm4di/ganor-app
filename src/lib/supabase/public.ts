import "server-only"
import { createClient } from "@supabase/supabase-js"
import type { Database } from "@/lib/database.types"

// Reads the database as a signed-out visitor: no cookies, no session. Use it for data that is
// shared between visitors (src/lib/shortMemory.ts), so nobody's own access can leak into it.
export function publicClient(eventSlug?: string) {
  return createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(eventSlug ? { global: { headers: { "x-ganor-event": eventSlug } } } : {}),
  })
}
