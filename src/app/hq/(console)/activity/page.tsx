import type { Metadata } from "next"
import { requireHqPage } from "@/lib/hq"
import { hqAllows } from "@/lib/hq-roles"
import { PERIODS, inDaysIso, type Activity } from "@/lib/hq-activity"
import { ActivityView, type SoonEvent } from "./ActivityView"

export const metadata: Metadata = { title: { absolute: "Ganor" }, robots: { index: false } }

// Monitoring for HQ: what hosts are doing and how events are going, against the period before.
export default async function HqActivity({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const sp = await searchParams
  const days = (PERIODS as readonly number[]).includes(Number(sp.days)) ? Number(sp.days) : 7
  const { supabase, me } = await requireHqPage("activity")
  const [{ data: raw }, { data: daily }, { data: soon }] = await Promise.all([
    supabase.rpc("admin_activity", { p_days: days }),
    supabase.rpc("admin_daily", { p_days: Math.max(days, 35) }),
    supabase.from("events").select("id, title, slug, starts_at, published_at, created_at, profiles(display_name), ticket_types(quantity, sold)")
      .eq("status", "published").gte("starts_at", inDaysIso(0)).lte("starts_at", inDaysIso(14)).order("starts_at").limit(40),
  ])
  return <ActivityView a={raw as unknown as Activity | null} daily={daily ?? []} soon={(soon ?? []) as unknown as SoonEvent[]} days={days} canHosts={hqAllows(me.role, "hosts")} canEvents={hqAllows(me.role, "events")} />
}
