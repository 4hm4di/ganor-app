import type { Metadata } from "next"
import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { getUserId } from "@/lib/supabase/server"
import { BackLink } from "@/components/BackLink"
import { Icon } from "@/components/Icon"
import { floorPlanOk, parseFloorPlan, type Seating } from "@/lib/floor"
import { eventLocked } from "@/lib/ganor"
import { FloorMap, FloorPrint } from "@/components/FloorMap"
import { FloorBoard } from "./FloorBoard"

export const metadata: Metadata = { title: "Floor plan" }

export default async function FloorPlanPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params
  const { tab } = await searchParams
  const { supabase, userId } = await getUserId()
  if (!userId) redirect("/login")
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const [{ data: ev }, { data: seating, error }] = await Promise.all([
    supabase.from("events").select("id, title, starts_at, ends_at, published_at, event_kind, rsvp_plan, ticket_types(id, name, price_kobo, quantity, sort_order), floor_plans(plan, shown)").eq("id", id).eq("host_id", userId)
      .order("sort_order", { referencedTable: "ticket_types", ascending: true }).maybeSingle(),
    supabase.rpc("seating_guests", { p_event: id }),
  ])
  if (!ev) notFound()
  if (error) throw new Error("Guests didn't load")
  const s = (seating as unknown as Seating | null) ?? { guests: [], total: 0 }
  const saved = ev.floor_plans as unknown as { plan: unknown; shown: boolean } | null
  const locked = eventLocked(ev)
  const plan = parseFloorPlan(saved?.plan)

  return (
    <div className="wrap fb-page">
      <div className="pagehead">
        <div>
          <BackLink href={`/dashboard/events/${id}`} label={ev.title} />
          <h1 style={{ marginTop: 10 }}>Floor plan</h1>
          <p className="muted">{locked ? "This event has ended, so the plan can\u2019t be changed. You can still print it." : "Set out the room, then seat your guests."}</p>
        </div>
      </div>
      {locked ? (
        <div className="card stack">{plan ? <><FloorMap plan={plan} types={ev.ticket_types} /><FloorPrint eventId={id} seats /></> : <p className="muted">This event had no floor plan.</p>}</div>
      ) : floorPlanOk(ev) ? (
        <FloorBoard eventId={id} types={ev.ticket_types} initial={plan} initialShown={saved?.shown ?? false} initialGuests={s.guests} initialTotal={s.total} startTab={tab === "seats" ? "seats" : "layout"} />
      ) : (
        <div className="card dpe__locked">
          <p><b>Plan tables, rows and floors, and give every guest a seat.</b> The floor plan comes with Basic and higher RSVP plans, and with every paid-ticket event.</p>
          <Link href={`/dashboard/events/${id}#plan`} className="btn btn--ghost btn--sm btn--plain"><Icon name="wallet" size={18} />See plans</Link>
        </div>
      )}
    </div>
  )
}
