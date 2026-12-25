import { getUserId } from "@/lib/supabase/server"
import { buildGuestPdf, guestCsv, type Guest } from "@/lib/guestPdf"
import { formatDate, formatTime, slugify } from "@/lib/ganor"
import { parseRsvpFields } from "@/lib/rsvp"
import { parseFloorPlan, placeName } from "@/lib/floor"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// GET ?format=pdf (default) or ?format=csv. Hosts download their own event's guest list;
// Ganor staff can download any. Row Level Security decides what the queries return.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, userId } = await getUserId()
  if (!userId) return new Response("Sign in first", { status: 401 })

  const { data: ev } = await supabase
    .from("events")
    .select("id, title, slug, starts_at, venue_name, city, host_id, rsvp_fields, profiles(display_name)")
    .eq("id", id)
    .maybeSingle()
  if (!ev) return new Response("Not found", { status: 404 })
  const staff = (await supabase.rpc("is_staff")).data === true
  if (ev.host_id !== userId && !staff) return new Response("Not found", { status: 404 })

  // The database answers at most 1,000 rows at a time, so big guest lists are read in pages.
  const PAGE = 1000
  const page = (from: number) => supabase
    .from("tickets")
    .select("code, checked_in_at, created_at, order_id, ticket_types(name), seats(item, seat), orders!inner(buyer_name, buyer_phone, buyer_email, answers, status)")
    .eq("event_id", id)
    .eq("orders.status", "paid")
    .order("created_at")
    .order("id")
    .range(from, from + PAGE - 1)
  const [first, { data: fp }] = await Promise.all([page(0), supabase.from("floor_plans").select("plan").eq("event_id", id).maybeSingle()])
  const rows = first.data ?? []
  for (let got = rows.length; got === PAGE;) {
    const more = (await page(rows.length)).data ?? []
    rows.push(...more)
    got = more.length
  }
  const plan = parseFloorPlan(fp?.plan)

  const guests: Guest[] = rows
    .map((r) => {
      const seat = r.seats as unknown as { item: string; seat: number } | null
      const o = r.orders as unknown as { buyer_name: string; buyer_phone: string; buyer_email: string | null; answers: Record<string, string> | null }
      return {
      name: o.buyer_name,
      phone: o.buyer_phone ? `0${o.buyer_phone.replace(/^\+?234/, "")}` : "",
      email: o.buyer_email,
      answers: o.answers ?? {},
      ticketType: (r.ticket_types as unknown as { name: string } | null)?.name ?? "Ticket",
      code: `GNR-${r.code.slice(0, 5)}-${r.code.slice(5)}`,
      checkedInAt: r.checked_in_at,
      seat: plan && seat ? placeName(plan, seat.item, seat.seat) : "",
      order: r.order_id.slice(0, 8).toUpperCase(),
    }})
    .sort((a, b) => a.name.localeCompare(b.name))

  const when = (iso: string) => `${formatDate(iso, { day: "numeric", month: "short" })}, ${formatTime(iso)}`
  const file = `ganor-guest-list-${slugify(ev.title).slice(0, 40) || "event"}`
  const format = new URL(request.url).searchParams.get("format")

  if (format === "csv") {
    return new Response(guestCsv(guests, when, parseRsvpFields(ev.rsvp_fields)), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${file}.csv"`,
        "Cache-Control": "no-store",
      },
    })
  }

  const pdf = await buildGuestPdf({
    event: { title: ev.title, date: formatDate(ev.starts_at), time: formatTime(ev.starts_at), venue: ev.venue_name, city: ev.city },
    host: (ev.profiles as unknown as { display_name: string } | null)?.display_name ?? "",
    guests,
    generatedAt: when(new Date().toISOString()),
    formatTime: when,
  })
  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${file}.pdf"`,
      "Cache-Control": "no-store",
    },
  })
}
