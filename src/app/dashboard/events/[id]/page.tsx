import type { Metadata } from "next"
import { siteOrigin } from "@/lib/requestInfo"
import { notFound, redirect } from "next/navigation"
import { getUserId } from "@/lib/supabase/server"
import { EventToolsView, type ToolsGuest } from "./EventToolsView"
import { paidSalesState } from "@/lib/sales"
import { payMode } from "@/lib/paystack"

export const metadata: Metadata = { title: "Event tools" }

const nowMs = () => Date.now()

type GuestStats = { guests: number; checked_in: number; daily: { day: string; count: number }[]; scans: { hour: number; count: number }[]; latest: ToolsGuest[] }

export default async function EventTools({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ again?: string; created?: string; published?: string; error?: string; upgraded?: string; paid?: string }>
}) {
  const { id } = await params
  const sp = await searchParams
  const { supabase, userId } = await getUserId()
  if (!userId) redirect("/login")

  // Everything this page needs, in one round of parallel queries.
  const [{ data: ev }, { data: counted, error: countError }, { data: prof }, { data: gate }, { data: payout }, { data: hqNote }] = await Promise.all([
    supabase
      .from("events")
      .select("*, ticket_types(*), floor_plans(plan, shown), seats(count)")
      .eq("id", id)
      .eq("host_id", userId)
      .order("sort_order", { referencedTable: "ticket_types", ascending: true })
      .single(),
    supabase.rpc("event_guest_stats", { p_event: id }),
    supabase.from("profiles").select("contact_whatsapp, contact_phone").eq("id", userId).maybeSingle(),
    supabase.from("host_staff_events").select("host_staff(display_name, active)").eq("event_id", id),
    supabase.from("payout_accounts").select("status, status_note, paystack_subaccount_code").eq("host_id", userId).maybeSingle(),
    supabase.from("event_hq_notes").select("note, created_at").eq("event_id", id).maybeSingle(),
  ])
  if (!ev) notFound()
  // Showing 0 guests when the count failed would be worse than the "try again" page.
  if (countError) throw new Error("Guest counts didn't load")

  const publicUrl = `${await siteOrigin()}/e/${ev.slug}`
  // Counted in the database, so a stadium's guest list never has to be downloaded to show a total.
  const g = (counted ?? { guests: 0, checked_in: 0, daily: [], scans: [], latest: [] }) as unknown as GuestStats
  const at = new Map(g.scans.map((x) => [x.hour, x.count]))
  const hours = [...at.keys()]
  const scanHours = hours.length
    ? Array.from({ length: Math.max(...hours) - Math.min(...hours) + 1 }, (_, i) => { const h = Math.min(...hours) + i; return { hour: h, count: at.get(h) ?? 0 } })
    : []
  const daysLeft = Math.max(0, Math.ceil((new Date(ev.starts_at).getTime() - nowMs()) / 86_400_000))
  const team = (gate ?? []).map((g) => g.host_staff as unknown as { display_name: string; active: boolean } | null).filter((s): s is { display_name: string; active: boolean } => !!s)
  // Plans are paid online once Paystack is set up for this host; until then, by bank transfer.
  const owesPlan = ev.event_kind === "rsvp" && ev.rsvp_plan !== "free" && !ev.plan_paid_at
  const mode = payMode()
  const payState = owesPlan && mode ? ((await supabase.rpc("my_pay_state")).data as { mode: string; open: boolean } | null) : null
  const pay = payState?.open && payState.mode === mode ? mode : null
  const hasContact = Boolean(prof?.contact_whatsapp || prof?.contact_phone)
  return <EventToolsView ev={ev} userId={userId} publicUrl={publicUrl} sp={sp} guests={g.latest} guestCount={g.guests} checkedIn={g.checked_in} daily={g.daily} scanHours={scanHours} daysLeft={daysLeft} hasContact={hasContact} team={team} pay={pay} sales={paidSalesState(payout)} hqNote={ev.status === "cancelled" ? hqNote : null} />
}
