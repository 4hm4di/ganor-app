import type { Metadata } from "next"
import Link from "next/link"
import { requireHqPage } from "@/lib/hq"
import { Icon } from "@/components/Icon"
import { eventPhase, formatDate, formatTime } from "@/lib/ganor"
import { PhasePill } from "@/components/PhasePill"
import { setEventStatus } from "../actions"
import { CancelEventForm } from "../AdminForms"

export const metadata: Metadata = { title: { absolute: "Ganor" }, robots: { index: false } }

const FILTERS: { value: string; label: string }[] = [
  { value: "active", label: "Live and upcoming" },
  { value: "live", label: "Happening now" },
  { value: "ended", label: "Ended" },
  { value: "draft", label: "Drafts" },
  { value: "cancelled", label: "Cancelled" },
  { value: "all", label: "All" },
]

export default async function AdminEvents({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const { status = "active", q = "" } = await searchParams
  const { supabase, me } = await requireHqPage("events")
  let query = supabase
    .from("events")
    .select("id, title, slug, city, starts_at, ends_at, status, visibility, created_at, profiles(display_name), ticket_types(quantity, sold, on_sale), event_hq_notes(note, created_at)")
    .order("starts_at", { ascending: false })
    .limit(500)
  if (q.trim()) query = query.ilike("title", `%${q.trim()}%`)
  const { data: all } = await query
  const events = (all ?? [])
    .map((e) => ({ ...e, phase: eventPhase(e, e.ticket_types) }))
    .filter((e) => status === "all" || (status === "active" ? ["live", "upcoming", "soldout"].includes(e.phase) : e.phase === status))
  return (
    <div className="stack">
      <h1 className="hq__h1"><Icon name="calendar" size={26} />Events</h1>
      <form className="afilter" role="search">
        <input name="q" defaultValue={q} placeholder="Search title…" aria-label="Search events" autoComplete="off" />
        <select name="status" defaultValue={status} aria-label="Status">
          {FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>
        <button className="btn btn--primary btn--sm btn--plain">Filter</button>
      </form>
      <p className="small muted">{events.length} {events.length === 1 ? "event" : "events"}</p>
      <div className="alist">
        {events.map((e) => {
          const sold = e.ticket_types.reduce((n, t) => n + t.sold, 0)
          const total = e.ticket_types.reduce((n, t) => n + t.quantity, 0)
          return (
            <article key={e.id} className="card arow">
              <span className={`arow__ic${e.phase === "live" ? " arow__ic--live" : e.phase === "cancelled" ? " arow__ic--bad" : ""}`} aria-hidden="true"><Icon name={e.phase === "live" ? "scan" : e.phase === "ended" ? "check-circle" : e.phase === "cancelled" ? "close-circle" : "calendar"} size={20} /></span>
              <div className="arow__main">
                <b>{e.title} <PhasePill phase={e.phase} />{e.visibility === "private" && <span className="pill pill--draft"><Icon name="lock" size={12} />Private</span>}</b>
                <small>{formatDate(e.starts_at)} · {formatTime(e.starts_at)} · {e.city} · by {(e.profiles as unknown as { display_name: string } | null)?.display_name}</small>
                <small>{sold.toLocaleString("en-NG")} of {total.toLocaleString("en-NG")} tickets sold · <Link href={`/e/${e.slug}`}>public page</Link></small>
                {e.status === "cancelled" && e.event_hq_notes && <small className="arow__note"><Icon name="warning" size={14} />Cancelled by HQ: {(e.event_hq_notes as unknown as { note: string }).note}</small>}
              </div>
              {me?.can.moderate && <div className="arow__side stack" style={{ gap: 6 }}>
                <form action={setEventStatus} className="actions" style={{ gap: 6 }}>
                  <input type="hidden" name="event_id" value={e.id} />
                  {e.status === "published" && <button className="btn btn--ghost btn--xs btn--plain" name="status" value="draft">Unpublish</button>}
                  {e.status !== "published" && <button className="btn btn--ghost btn--xs btn--plain" name="status" value="published">Publish</button>}
                </form>
                {e.status !== "cancelled" && <CancelEventForm eventId={e.id} title={e.title} action={setEventStatus} />}
              </div>}
            </article>
          )
        })}
      </div>
    </div>
  )
}
