import type { Metadata } from "next"
import { headers } from "next/headers"
import { notFound, redirect } from "next/navigation"
import { getUserId } from "@/lib/supabase/server"
import { EventToolsView } from "./EventToolsView"
import { paidSalesState } from "@/lib/sales"

export const metadata: Metadata = { title: "Event tools" }

const nowMs = () => Date.now()

export default async function EventTools({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ again?: string; created?: string; published?: string; error?: string; upgraded?: string }>
}) {
  const { id } = await params
  const sp = await searchParams
  const { supabase, userId } = await getUserId()
  if (!userId) redirect("/login")

  // Everything this page needs, in one round of parallel queries.
  const [{ data: ev }, { data: rows }, { data: prof }, { data: gate }, { data: payout }, { data: hqNote }] = await Promise.all([
    supabase
      .from("events")
      .select("*, ticket_types(*), floor_plans(plan, shown), seats(count)")
      .eq("id", id)
      .eq("host_id", userId)
      .order("sort_order", { referencedTable: "ticket_types", ascending: true })
      .single(),
    supabase
      .from("tickets")
      .select("checked_in_at, created_at, ticket_types(name), orders!inner(buyer_name, status, paid_at)")
      .eq("event_id", id)
      .eq("orders.status", "paid")
      .order("checked_in_at", { ascending: false, nullsFirst: false }),
    supabase.from("profiles").select("contact_whatsapp, contact_phone").eq("id", userId).maybeSingle(),
    supabase.from("host_staff_events").select("host_staff(display_name, active)").eq("event_id", id),
    supabase.from("payout_accounts").select("status, status_note, paystack_subaccount_code").eq("host_id", userId).maybeSingle(),
    supabase.from("event_hq_notes").select("note, created_at").eq("event_id", id).maybeSingle(),
  ])
  if (!ev) notFound()

  const h = await headers()
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "app.ganor.ng"
  const publicUrl = `${host.startsWith("localhost") ? "http" : "https"}://${host}/e/${ev.slug}`
  const guests = (rows ?? []).map((r) => ({
    name: (r.orders as unknown as { buyer_name: string }).buyer_name,
    ticket: (r.ticket_types as unknown as { name: string } | null)?.name ?? "Ticket",
    in: Boolean(r.checked_in_at),
  }))
  // Daily sales and gate scans, in Lagos days. The window ends today, or on the event day once it has passed.
  const lagosDay = (iso: string) => new Date(new Date(iso).getTime() + 3_600_000).toISOString().slice(0, 10)
  const sales = new Map<string, number>()
  const scans = new Map<string, number>()
  for (const r of rows ?? []) {
    const o = r.orders as unknown as { paid_at: string | null }
    const d = lagosDay(o.paid_at ?? r.created_at)
    sales.set(d, (sales.get(d) ?? 0) + 1)
    if (r.checked_in_at) { const h = new Date(new Date(r.checked_in_at).getTime() + 3_600_000).getUTCHours(); scans.set(String(h), (scans.get(String(h)) ?? 0) + 1) }
  }
  const end = Math.min(nowMs(), new Date(ev.ends_at ?? ev.starts_at).getTime() + 86_400_000)
  const daily = Array.from({ length: 14 }, (_, i) => {
    const d = lagosDay(new Date(end - (13 - i) * 86_400_000).toISOString())
    return { day: d, count: sales.get(d) ?? 0 }
  })
  const hours = [...scans.keys()].map(Number)
  const scanHours = hours.length
    ? Array.from({ length: Math.max(...hours) - Math.min(...hours) + 1 }, (_, i) => { const h = Math.min(...hours) + i; return { hour: h, count: scans.get(String(h)) ?? 0 } })
    : []
  const daysLeft = Math.max(0, Math.ceil((new Date(ev.starts_at).getTime() - nowMs()) / 86_400_000))
  const team = (gate ?? []).map((g) => g.host_staff as unknown as { display_name: string; active: boolean } | null).filter((s): s is { display_name: string; active: boolean } => !!s)
  const hasContact = Boolean(prof?.contact_whatsapp || prof?.contact_phone)
  return <EventToolsView ev={ev} userId={userId} publicUrl={publicUrl} sp={sp} guests={guests} daily={daily} scanHours={scanHours} daysLeft={daysLeft} hasContact={hasContact} team={team} sales={paidSalesState(payout)} hqNote={ev.status === "cancelled" ? hqNote : null} />
}
