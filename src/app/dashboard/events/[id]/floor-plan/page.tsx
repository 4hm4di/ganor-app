import type { Metadata } from "next"
import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { getUserId } from "@/lib/supabase/server"
import { BackLink } from "@/components/BackLink"
import { Icon } from "@/components/Icon"
import { floorPlanOk, parseFloorPlan, type FloorGuest } from "@/lib/floor"
import { FloorBoard } from "./FloorBoard"

export const metadata: Metadata = { title: "Floor plan" }

export default async function FloorPlanPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params
  const { tab } = await searchParams
  const { supabase, userId } = await getUserId()
  if (!userId) redirect("/login")
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const [{ data: ev }, { data: guests }] = await Promise.all([
    supabase.from("events").select("id, title, event_kind, rsvp_plan, ticket_types(id, name, price_kobo, quantity, sort_order), floor_plans(plan, shown)").eq("id", id).eq("host_id", userId)
      .order("sort_order", { referencedTable: "ticket_types", ascending: true }).maybeSingle(),
    supabase.rpc("floor_guests", { p_event: id }),
  ])
  if (!ev) notFound()
  const saved = ev.floor_plans as unknown as { plan: unknown; shown: boolean } | null

  return (
    <div className="wrap fb-page">
      <div className="pagehead">
        <div>
          <BackLink href={`/dashboard/events/${id}`} label={ev.title} />
          <h1 style={{ marginTop: 10 }}>Floor plan</h1>
          <p className="muted">Set out the room, then seat your guests.</p>
        </div>
      </div>
      {floorPlanOk(ev) ? (
        <FloorBoard eventId={id} types={ev.ticket_types} initial={parseFloorPlan(saved?.plan)} initialShown={saved?.shown ?? false} initialGuests={(guests as FloorGuest[] | null) ?? []} startTab={tab === "seats" ? "seats" : "layout"} />
      ) : (
        <div className="card dpe__locked">
          <p><b>Plan tables, rows and floors, and give every guest a seat.</b> The floor plan comes with Basic and higher RSVP plans, and with every paid-ticket event.</p>
          <Link href={`/dashboard/events/${id}#plan`} className="btn btn--ghost btn--sm btn--plain"><Icon name="wallet" size={18} />See plans</Link>
        </div>
      )}
    </div>
  )
}
