import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { cache } from "react"
import { createClient, getUserId } from "@/lib/supabase/server"
import { dpOpen, parseDpFrame } from "@/lib/dp"
import { formatDate, formatTime } from "@/lib/ganor"
import { Icon } from "@/components/Icon"
import { DpMaker } from "./DpMaker"

// Row Level Security returns published events to everyone (private ones only with their link), and drafts only to their host.
const getEvent = cache(async (slug: string) => {
  const supabase = await createClient(undefined, { eventSlug: slug })
  const { data } = await supabase
    .from("events")
    .select("id, host_id, slug, title, starts_at, venue_name, city, status, visibility, event_kind, rsvp_plan, plan_paid_at, dp_frame")
    .eq("slug", slug)
    .maybeSingle()
  return data
})

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  const ev = await getEvent(slug)
  const frame = ev ? parseDpFrame(ev.dp_frame) : null
  if (!ev || !frame) return { title: "Get your DP" }
  const description = `Add your photo to the ${ev.title} design and post it. Made with Ganor.`
  return {
    title: `Get your DP · ${ev.title}`,
    description,
    robots: ev.status === "published" && ev.visibility === "public" ? undefined : { index: false, follow: false },
    openGraph: { title: `Get your DP · ${ev.title}`, description, type: "website", siteName: "Ganor", images: [{ url: frame.url, width: frame.w, height: frame.h, alt: ev.title }] },
    twitter: { card: "summary_large_image", title: `Get your DP · ${ev.title}`, description, images: [frame.url] },
  }
}

export default async function DpPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const ev = await getEvent(slug)
  if (!ev) notFound()
  const frame = parseDpFrame(ev.dp_frame)
  const { userId } = await getUserId()
  const isHost = userId === ev.host_id
  const open = dpOpen(ev)
  // Guests only see it once it's open; the host can try it any time from the dashboard.
  if (!frame || (!open && !isHost)) notFound()

  return (
    <>
      {!open && (
        <div className="draftbar" role="status">
          Preview: guests can use this once {ev.event_kind === "rsvp" && !ev.plan_paid_at ? "Ganor confirms your plan payment" : "your event is live"}.{" "}
          <Link href={`/dashboard/events/${ev.id}#dp`} style={{ color: "inherit" }}>Back to editing</Link>
        </div>
      )}
      <div className="wrap dpage">
        <header className="dpage__head">
          <span className="kicker"><Icon name="image" size={18} />Get your DP</span>
          <h1>{ev.title}</h1>
          <div className="ev-facts">
            <span><Icon name="calendar" />{formatDate(ev.starts_at, { weekday: "short", day: "numeric", month: "short" })} · {formatTime(ev.starts_at)}</span>
            <span><Icon name="location" />{ev.venue_name}, {ev.city}</span>
          </div>
        </header>
        <DpMaker frame={frame} slug={ev.slug} title={ev.title} />
        <p className="small muted dpage__back"><Link href={`/e/${ev.slug}`}>Event page</Link></p>
      </div>
    </>
  )
}
