import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { siteOrigin } from "@/lib/rsvp-guard"
import { formatDate, formatTime } from "@/lib/ganor"
import { TicketView } from "./TicketView"
import { getTicket } from "./ticket"

// Shared on WhatsApp, the link shows the event's details as a ticket. The guest's name and code stay out of it.
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params
  const base: Metadata = { title: "Your ticket", robots: { index: false, follow: false }, referrer: "no-referrer" }
  const v = await getTicket(token).catch(() => null)
  if (!v) return base
  const ev = v.event
  const title = `Your ticket: ${ev.title}`
  const description = `${formatDate(ev.starts_at)} · ${formatTime(ev.starts_at)} · ${ev.venue_name}, ${ev.city}. Tap to open your QR code.`
  const images = [{ url: `/t/${token}/preview.png`, width: 1200, height: 630, alt: `Ticket for ${ev.title}` }]
  return { ...base, title, description, openGraph: { title, description, type: "website", siteName: "Ganor", images }, twitter: { card: "summary_large_image", title, description, images } }
}

// Read once per request (kept out of render purity checks).
const nowMs = () => Date.now()
const gcal = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")

// A guest's private ticket. The link (sent by the guest to their own WhatsApp, emailed, or resent by
// the host) is the only key; there is no account to sign in to.
export default async function TicketPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ paid?: string }> }) {
  const { token } = await params
  const { paid } = await searchParams
  const v = await getTicket(token)
  if (!v) notFound()
  const ev = v.event
  const link = `${await siteOrigin()}/t/${token}`
  const end = ev.ends_at ?? new Date(new Date(ev.starts_at).getTime() + 3 * 3_600_000).toISOString()
  const place = [ev.venue_name, ev.venue_address, ev.city].filter(Boolean).join(", ")
  const calendar = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(ev.title)}&dates=${gcal(ev.starts_at)}/${gcal(end)}&location=${encodeURIComponent(place)}&details=${encodeURIComponent(`Your ticket: ${link}`)}`
  const cancelled = ev.status === "cancelled"
  const refunded = v.status === "refunded"
  const ended = new Date(end).getTime() < nowMs()

  return <TicketView v={v} link={link} calendar={calendar} place={place} cancelled={cancelled} refunded={refunded} ended={ended} paid={paid === "1"} />
}
