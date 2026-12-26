import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { cache, type ReactNode } from "react"
import { createClient, getUserId } from "@/lib/supabase/server"
import { publicClient } from "@/lib/supabase/public"
import { remember } from "@/lib/shortMemory"
import { RsvpForm } from "./RsvpForm"
import { BuyForm } from "./BuyForm"
import { payMode } from "@/lib/paystack"
import { parseRsvpFields } from "@/lib/rsvp"
import { planById } from "@/lib/plans"
import { dpOpen, dpPath } from "@/lib/dp"
import { parseFloorPlan } from "@/lib/floor"
import { FloorMap } from "@/components/FloorMap"
import { Icon } from "@/components/Icon"
import { SocialIcon } from "@/components/SocialIcon"
import { ShareButtons } from "@/components/ShareButtons"
import { Stars } from "@/components/Stars"
import { HostRating } from "@/components/HostRating"
import { ReportReview } from "@/components/ReportReview"
import { TicketBar } from "./TicketBar"
import { CATEGORY_ICON, feeKobo, formatDate, formatNaira, formatTime , eventPhase, RATINGS_ENABLED, FEE_LABEL, FEE_INCLUDES } from "@/lib/ganor"
import { PhasePill } from "@/components/PhasePill"
import { formStamp } from "@/lib/rsvp-guard"
import { siteOrigin } from "@/lib/requestInfo"

type Host = {
  display_name: string
  logo_url: string | null
  bio: string | null
  contact_whatsapp: string | null
  contact_phone: string | null
  contact_email: string | null
  website: string | null
  instagram: string | null
} | null

const readEvent = async (supabase: Awaited<ReturnType<typeof createClient>>, slug: string) => {
  const { data, error } = await supabase
    .from("events")
    .select("*, ticket_types(*), floor_plans(plan, shown), profiles(display_name, logo_url, bio, contact_whatsapp, contact_phone, contact_email, website, instagram)")
    .eq("slug", slug)
    .order("sort_order", { referencedTable: "ticket_types", ascending: true })
    .maybeSingle()
  if (error) throw new Error(`Event lookup failed: ${error.message}`) // a busy database isn't a missing event
  return data
}

// Row Level Security returns published events to everyone, and drafts only to their host.
// Signed-out guests share one copy for a few seconds; anyone signed in always gets a fresh read.
const getEvent = cache(async (slug: string) => {
  const { userId } = await getUserId()
  if (userId) return readEvent(await createClient(undefined, { eventSlug: slug }), slug)
  return remember(`event:${slug}`, () => readEvent(publicClient(slug), slug))
})

// Paid tickets can only be sold once the host's payout account is verified and set up with Paystack.
// The database enforces this at checkout; here it only decides what guests are shown.
async function paidSalesOpen(eventId: string) {
  try {
    return await remember(`paid-open:${eventId}`, async () => {
      const { data, error } = await publicClient().rpc("event_paid_sales_open", { p_event: eventId })
      if (error) throw new Error(error.message)
      return data === true
    })
  } catch {
    return false
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  const ev = await getEvent(slug)
  if (!ev) return { title: "Event not found" }
  const when = `${formatDate(ev.starts_at)} · ${formatTime(ev.starts_at)}`
  const description = `${when} · ${ev.venue_name}, ${ev.city}. Get your ticket on Ganor.`
  // The host's banner, or a ticket with the event's details when there isn't one.
  const preview = ev.cover_url ? { url: ev.cover_url, width: 1600, height: 800, alt: ev.title } : { url: `/e/${ev.slug}/preview.png`, width: 1200, height: 630, alt: ev.title }
  return {
    title: ev.title,
    description,
    robots: ev.status === "published" && ev.visibility === "public" ? undefined : { index: false, follow: false },
    openGraph: {
      title: ev.title,
      description,
      type: "website",
      siteName: "Ganor",
      images: [preview],
    },
    twitter: { card: "summary_large_image", title: ev.title, description, images: [preview] },
  }
}

export default async function EventPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const ev = await getEvent(slug)
  if (!ev) notFound()
  const { supabase, userId } = await getUserId()
  const isHost = userId === ev.host_id
  const [{ data: summary }, { data: reviews }] = !RATINGS_ENABLED ? [{ data: null }, { data: null }] : await Promise.all([
    supabase.from("host_review_summary").select("*").eq("host_id", ev.host_id).maybeSingle(),
    supabase
      .from("event_reviews")
      .select("id, rating, comment, display_name, attendance, publish_at, event_id")
      .eq("host_id", ev.host_id)
      .neq("comment", "")
      .order("publish_at", { ascending: false })
      .limit(5),
  ])
  const tickets = (ev.ticket_types ?? []).filter((t) => t.on_sale)
  // Guest limit = the plan actually paid for (an unpaid upgrade still counts as Free).
  const capPlan = ev.plan_paid_at ? ev.rsvp_plan : "free"
  const capLeft = ev.event_kind === "rsvp" ? Math.max(0, planById(capPlan).cap - tickets.filter((t) => t.price_kobo === 0).reduce((n, t) => n + t.sold, 0)) : Infinity
  const freeOptions = tickets.filter((t) => t.price_kobo === 0).map((t) => ({ id: t.id, name: t.name, left: Math.min(t.quantity - t.sold, capLeft) }))
  const host = ev.profiles as Host
  const phase = eventPhase(ev, ev.ticket_types)
  const ended = phase === "ended"
  const live = ev.status === "published"
  const dp = dpOpen(ev)
  const fp = ev.floor_plans as unknown as { plan: unknown; shown: boolean } | null
  const floor = fp?.shown ? parseFloorPlan(fp.plan) : null
  const hasPaidTickets = tickets.some((t) => t.price_kobo > 0)
  const paidOpen = live && !ended && hasPaidTickets && payMode() !== null ? await paidSalesOpen(ev.id) : false
  const url = `${await siteOrigin()}/e/${ev.slug}`
  const when = `${formatDate(ev.starts_at)} · ${formatTime(ev.starts_at)}`
  const buyerPays = ev.fee_mode !== "absorb"
  const contacts = host
    ? [
        host.contact_whatsapp && { key: "wa", label: "WhatsApp", href: `https://wa.me/${host.contact_whatsapp}?text=${encodeURIComponent(`Hi, I have a question about ${ev.title}`)}`, icon: <SocialIcon name="whatsapp" size={18} /> },
        host.contact_phone && { key: "call", label: "Call", href: `tel:+${host.contact_phone}`, icon: <Icon name="phone" size={18} /> },
        host.contact_email && { key: "mail", label: "Email", href: `mailto:${host.contact_email}?subject=${encodeURIComponent(ev.title)}`, icon: <Icon name="mail" size={18} /> },
        host.website && { key: "web", label: host.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""), href: host.website, icon: <Icon name="globe" size={18} /> },
        host.instagram && { key: "ig", label: `@${host.instagram}`, href: `https://instagram.com/${host.instagram}`, icon: <SocialIcon name="instagram" size={18} /> },
      ].filter(Boolean) as { key: string; label: string; href: string; icon: ReactNode }[]
    : []

  return (
    <>
      {ev.status !== "published" && (
        <div className="draftbar" role="status">
          {ev.status === "cancelled" ? "This event was cancelled." : "Preview: only you can see this page until you publish."}
          {isHost && <> <Link href={`/dashboard/events/${ev.id}`} style={{ color: "inherit" }}>Back to editing</Link></>}
        </div>
      )}
      <section className={`ev-hero${ev.cover_url ? " ev-hero--banner" : ""}`}>
        {ev.cover_url && (
          <div className="wrap">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="ev-banner" src={ev.cover_url} alt="" width={1600} height={800} fetchPriority="high" />
          </div>
        )}
        <div className="wrap ev-hero__in">
          <div className="actions" style={{ gap: 10 }}>
            <span className="kicker"><Icon name={CATEGORY_ICON[ev.category] ?? "calendar"} size={18} />{ev.category}</span>
            {phase !== "upcoming" && phase !== "draft" && <PhasePill phase={phase} />}
            {ev.halal_friendly && <span className="pill pill--halal"><Icon name="halal" size={14} />Halal-friendly</span>}
          </div>
          <h1>{ev.title}</h1>
          <div className="ev-facts">
            <span><Icon name="calendar" />{formatDate(ev.starts_at, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</span>
            <span><Icon name="clock" />{formatTime(ev.starts_at)}{ev.ends_at ? ` – ${formatTime(ev.ends_at)}` : ""}</span>
            <span><Icon name="location" />{ev.venue_name}, {ev.city}</span>
          </div>
        </div>
      </section>

      <div className="wrap ev-body">
        <div className="stack">
          {ev.description ? (
            <div className="card">
              <span className="kicker"><Icon name="doc" size={18} />About</span>
              <p className="prose" style={{ marginTop: 12 }}>{ev.description}</p>
            </div>
          ) : null}
          <div className="card stack">
            <span className="kicker"><Icon name="location" size={18} />Where</span>
            <div>
              <p style={{ fontWeight: 700 }}>{ev.venue_name}</p>
              <p className="muted">{[ev.venue_address, ev.city].filter(Boolean).join(", ")}</p>
            </div>
            <a
              className="btn btn--ghost btn--sm btn--plain"
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([ev.venue_name, ev.venue_address, ev.city, "Nigeria"].filter(Boolean).join(", "))}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{ justifySelf: "start", gap: 8 }}
            >
              <Icon name="map" size={18} /><span>Open in Maps</span>
            </a>
          </div>
          {floor && (
            <div className="card stack">
              <span className="kicker"><Icon name="map" size={18} />Floor plan</span>
              <FloorMap plan={floor} types={ev.ticket_types ?? []} />
            </div>
          )}
          {host && (
            <div className="card hostcard">
              <span className="kicker"><Icon name="users" size={18} />Hosted by</span>
              <div className="hostcard__who">
                {host.logo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="hostcard__logo" src={host.logo_url} alt="" width={56} height={56} loading="lazy" decoding="async" />
                ) : (
                  <span className="hostcard__logo hostcard__logo--empty" aria-hidden="true">{host.display_name.slice(0, 1).toUpperCase()}</span>
                )}
                <div>
                  <p className="hostcard__name">{host.display_name}</p>
                  {RATINGS_ENABLED && <HostRating summary={summary} />}
                  {host.bio && <p className="small muted" style={{ marginTop: 4 }}>{host.bio}</p>}
                </div>
              </div>
              {contacts.length > 0 ? (
                <div className="hostcard__links">
                  {contacts.map((c) => (
                    <a key={c.key} className="share__btn" href={c.href} target={c.key === "mail" ? undefined : "_blank"} rel="noopener noreferrer">
                      {c.icon}<span>{c.label}</span>
                    </a>
                  ))}
                </div>
              ) : (
                <p className="small muted">Questions about the event? Contact the host.</p>
              )}
            </div>
          )}
          {RATINGS_ENABLED && host && reviews && reviews.length > 0 && (
            <div className="card stack">
              <span className="kicker"><Icon name="star" size={18} />What guests say</span>
              <HostRating summary={summary} showSpread />
              <ul className="reviews">
                {reviews.map((r) => (
                  <li key={r.id}>
                    <div className="actions" style={{ gap: 8 }}>
                      <Stars value={r.rating} size={14} />
                      <span className={`badge${r.attendance === "scanned" ? " badge--ok" : ""}`}>{r.attendance === "scanned" ? "Attended" : "Ticket holder"}</span>
                    </div>
                    <p>{r.comment}</p>
                    <small>{r.display_name} · {formatDate(r.publish_at, { day: "numeric", month: "short", year: "numeric" })}{r.event_id !== ev.id ? " · another event" : ""}</small>
                    <ReportReview reviewId={r.id} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {RATINGS_ENABLED && host && live && ended && !isHost && (
            <div className="card stack">
              <span className="kicker"><Icon name="star" size={18} />Rate this event</span>
              <p className="small muted">Guests with a paid ticket get a private rating link on WhatsApp after the event, if they agreed to it at checkout. Lost yours? Email <a href="mailto:support@ganor.ng">support@ganor.ng</a> with your order number.</p>
            </div>
          )}
          {live && (
            <div className="card stack">
              <span className="kicker"><Icon name="share" size={18} />Share this event</span>
              <ShareButtons url={url} title={ev.title} text={`${ev.title} · ${when} · ${ev.venue_name}, ${ev.city}`} compact />
            </div>
          )}
        </div>

        <aside id="tickets" tabIndex={-1} className="ev-side card stack" aria-labelledby="tickets-h">
          <span className="kicker"><Icon name="ticket" size={18} />Tickets</span>
          <h2 id="tickets-h" className="section-t">{ended ? "This event has ended" : tickets.length && tickets.every((t) => t.price_kobo === 0) ? "Free entry" : "Get your ticket"}</h2>
          {paidOpen ? (
            <BuyForm eventId={ev.id} stamp={formStamp(ev.id)} buyerPays={buyerPays} test={payMode() === "test"} feeNote={buyerPays ? `The ticket fee is ${FEE_LABEL} per ticket, ${FEE_INCLUDES}.` : ""}
              options={tickets.filter((t) => t.price_kobo > 0).map((t) => ({ id: t.id, name: t.name, description: t.description, price: t.price_kobo, left: t.quantity - t.sold, max: t.max_per_order, on: t.on_sale }))} />
          ) : tickets.length ? (
            <div className="tt">
              {tickets.map((t) => {
                const left = t.quantity - t.sold
                return (
                  <div className="tt__row" key={t.id}>
                    <div>
                      <div className="tt__name">{t.name}</div>
                      <div className="tt__meta">{left <= 0 ? "Sold out" : t.price_kobo > 0 && !paidOpen ? "Not on sale yet" : t.description || `${left} left`}</div>
                    </div>
                    <div className="tt__end">
                      <span className="tt__price">{formatNaira(t.price_kobo)}</span>
                      {buyerPays && t.price_kobo > 0 && <small>+ {formatNaira(feeKobo(t.price_kobo))} fee</small>}
                    </div>
                  </div>
                )
              })}
              {buyerPays && hasPaidTickets && <p className="small muted">Ticket fee: {FEE_LABEL} per paid ticket, {FEE_INCLUDES}.</p>}
            </div>
          ) : (
            <p className="muted">Tickets will be added soon.</p>
          )}
          {!ended && live && freeOptions.length > 0 && (
            <div className="stack" style={{ gap: 12 }}>
              <h3 className="section-t" style={{ fontSize: 18 }}>RSVP</h3>
              <RsvpForm eventId={ev.id} event={{ title: ev.title, starts_at: ev.starts_at, ends_at: ev.ends_at, venue_name: ev.venue_name, city: ev.city, host: host?.display_name }} options={freeOptions} fields={parseRsvpFields(ev.rsvp_fields)} stamp={formStamp(ev.id)} full={capLeft <= 0} dpHref={dp ? dpPath(ev.slug) : undefined} />
            </div>
          )}
          {!ended && hasPaidTickets && !paidOpen && (
            <div className="alert alert--info"><Icon name="info" /><span>Paid tickets for this event aren&rsquo;t on sale yet. Check back soon, or message the host.</span></div>
          )}
        </aside>
        {live && !ended && tickets.length > 0 && (() => {
          const paid = tickets.filter((t) => t.price_kobo > 0)
          const from = paid.length ? Math.min(...paid.map((t) => t.price_kobo)) : 0
          const soldOut = tickets.every((t) => t.quantity - t.sold <= 0)
          // The bar only promises "Get tickets" once they can really be bought here.
          const label = soldOut ? "See tickets" : !paid.length ? "RSVP" : paidOpen ? "Get tickets" : "See tickets"
          const note = soldOut ? "Sold out" : paid.length && !paidOpen ? "Sales open soon" : undefined
          return <TicketBar label={label} price={paid.length ? `From ${formatNaira(from)}` : "Free entry"} note={note} />
        })()}
      </div>
    </>
  )
}
