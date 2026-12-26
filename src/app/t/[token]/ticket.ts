import "server-only"
import { cache } from "react"
import { createClient } from "@/lib/supabase/server"
import type { View } from "./TicketView"

// The ticket behind a private link, read once per request.
export const getTicket = cache(async (token: string): Promise<View | null> => {
  if (!/^[0-9a-f]{32}$/.test(token)) return null
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("ticket_view", { p_token: token })
  if (error) throw new Error(`Ticket lookup failed: ${error.message}`) // a busy database isn't a missing ticket
  return data as View | null
})
