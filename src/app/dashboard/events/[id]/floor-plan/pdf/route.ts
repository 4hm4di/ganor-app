import { getUserId } from "@/lib/supabase/server"
import { buildFloorPdf } from "@/lib/floorPdf"
import { parseFloorPlan, type FloorGuest, type Seating } from "@/lib/floor"
import { streamBytes } from "@/lib/stream"
import { formatDate, formatTime, slugify } from "@/lib/ganor"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// GET: the event's floor plan as a PDF, ready to print. ?names=1 adds who sits where. Hosts only
// (and Ganor staff); the database decides what these queries return.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, userId } = await getUserId()
  if (!userId) return new Response("Sign in first", { status: 401 })
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 })
  const names = new URL(request.url).searchParams.get("names") === "1"
  const { data: ev } = await supabase.from("events").select("title, starts_at, venue_name, city, host_id, ticket_types(id, name, sort_order), floor_plans(plan)").eq("id", id)
    .order("sort_order", { referencedTable: "ticket_types", ascending: true }).maybeSingle()
  const plan = parseFloorPlan((ev?.floor_plans as unknown as { plan: unknown } | null)?.plan)
  if (!ev || !plan) return new Response("This event has no floor plan yet.", { status: 404 })
  if (ev.host_id !== userId && (await supabase.rpc("is_staff")).data !== true) return new Response("Not found", { status: 404 })
  let guests: FloorGuest[] | undefined, total = 0
  if (names) {
    const { data, error } = await supabase.rpc("seating_guests", { p_event: id })
    if (error) return new Response("We couldn't read the guest list. Try again later.", { status: 500 })
    const s = data as unknown as Seating | null
    guests = s?.guests ?? []; total = s?.total ?? 0
  }
  const pdf = await buildFloorPdf({ event: { title: ev.title, when: `${formatDate(ev.starts_at)}, ${formatTime(ev.starts_at)}`, venue: `${ev.venue_name}, ${ev.city}` }, plan, types: ev.ticket_types, guests, total })
  return new Response(streamBytes(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="ganor-floor-plan-${slugify(ev.title).slice(0, 40) || "event"}${names ? "-seating" : ""}.pdf"`,
      "Cache-Control": "no-store",
    },
  })
}
