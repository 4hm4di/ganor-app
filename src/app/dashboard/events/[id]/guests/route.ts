import { getUserId } from "@/lib/supabase/server"
import { buildGuestPdf, guestCsv, type Guest } from "@/lib/guestPdf"
import { formatDate, formatTime, PDF_GUESTS, slugify } from "@/lib/ganor"
import { streamBytes, streamText } from "@/lib/stream"
import { parseRsvpFields } from "@/lib/rsvp"
import { parseFloorPlan, placeName } from "@/lib/floor"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 120

type GuestRow = { c: string; in: string | null; o: string; t: string; n: string; p: string | null; e: string | null; a: Record<string, string> | null; i: string | null; s: number | null }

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

  const format = new URL(request.url).searchParams.get("format")
  const [{ data: totals, error: noTotals }, { data: fp }, { data: types }] = await Promise.all([
    supabase.rpc("gate_totals", { p_event: id }),
    supabase.from("floor_plans").select("plan").eq("event_id", id).maybeSingle(),
    supabase.from("ticket_types").select("id, name").eq("event_id", id),
  ])
  const total = (totals as { total: number } | null)?.total ?? 0
  if (noTotals) return new Response("We couldn't read the guest list. Try again later.", { status: 500 })
  if (format !== "csv" && total > PDF_GUESTS) return new Response(`The PDF is for up to ${PDF_GUESTS.toLocaleString("en-NG")} guests. Use the spreadsheet for this event.`, { status: 413 })

  // Big lists are read in slices, four at a time. Ticket ids are random, so equal slices of the id range hold about
  // equal numbers of guests; the first and last slice are open-ended, so nobody falls between them.
  const parts = Math.min(1024, Math.max(1, Math.ceil(total / 4000)))
  const cut = (n: number) => `${Math.floor((n * 0x1_0000_0000) / parts).toString(16).padStart(8, "0")}-0000-0000-0000-000000000000`
  const slices: GuestRow[][] = []
  let failed = false, nextPart = 0
  await Promise.all(Array.from({ length: Math.min(4, parts) }, async () => {
    while (nextPart < parts && !failed) {
      const n = nextPart++
      const read = () => supabase.rpc("guest_rows", { p_event: id, p_from: cut(n), ...(n + 1 < parts ? { p_to: cut(n + 1) } : {}) })
      let res = await read()
      if (res.error) res = await read()
      if (res.error) failed = true
      else slices[n] = res.data as unknown as GuestRow[]
    }
  }))
  // A list with people missing is worse than no list.
  if (failed) return new Response("We couldn't read the whole guest list. Try again later.", { status: 500 })
  const plan = parseFloorPlan(fp?.plan)
  const typeName = new Map((types ?? []).map((t) => [t.id, t.name]))

  const byName = new Intl.Collator("en").compare
  const guests: Guest[] = slices.flat()
    .map((r) => ({
      name: r.n,
      phone: r.p ? `0${r.p.replace(/^\+?234/, "")}` : "",
      email: r.e,
      answers: r.a ?? {},
      ticketType: typeName.get(r.t) ?? "Ticket",
      code: `GNR-${r.c.slice(0, 5)}-${r.c.slice(5)}`,
      checkedInAt: r.in,
      seat: plan && r.i && r.s ? placeName(plan, r.i, r.s) : "",
      order: r.o.slice(0, 8).toUpperCase(),
    }))
    .sort((a, b) => byName(a.name, b.name) || (a.code < b.code ? -1 : 1))

  const when = (iso: string) => `${formatDate(iso, { day: "numeric", month: "short" })}, ${formatTime(iso)}`
  const file = `ganor-guest-list-${slugify(ev.title).slice(0, 40) || "event"}`

  if (format === "csv") {
    return new Response(streamText(guestCsv(guests, when, parseRsvpFields(ev.rsvp_fields))), {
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
  return new Response(streamBytes(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${file}.pdf"`,
      "Cache-Control": "no-store",
    },
  })
}
