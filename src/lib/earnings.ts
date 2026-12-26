import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "@/lib/database.types"

type Db = SupabaseClient<Database>
export type Sale = { id: string; at: string; buyer: string; event: string; count: number; paid: number; share: number; refunded: boolean; price?: number; cancelled?: boolean }
export type EventEarnings = { id: string; title: string; starts_at: string; tickets: number; sales: number; fees: number; refunds: number; take: number }
export type Earnings = { count: number; tickets: number; takeHome: number; month: number; fees: number; refunded: number; events: EventEarnings[]; sales: Sale[] }

const NONE: Earnings = { count: 0, tickets: 0, takeHome: 0, month: 0, fees: 0, refunded: 0, events: [], sales: [] }

// The signed-in host's paid sales and what they earned: share after the Ganor fee (when the host absorbs it), fees, refunds.
// Totals cover every sale; `sales` holds the latest ones. Free tickets and free RSVPs never count towards earnings.
export async function hostEarnings(supabase: Db, latest = 100): Promise<Earnings> {
  const { data, error } = await supabase.rpc("host_earnings", { p_latest: latest })
  if (error) throw new Error("Earnings didn't load")
  return (data as unknown as Earnings | null) ?? NONE
}
