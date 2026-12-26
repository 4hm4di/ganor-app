import { formatDate, formatTime } from "./ganor"
import type { TicketIcon } from "./ticketIcons.generated"

// What a ticket says, for the picture guests send on WhatsApp and the message that goes with the link.
export type TicketEvent = { title: string; starts_at: string; ends_at: string | null; venue_name: string; city: string; host?: string | null }
export type TicketPicture = TicketEvent & { name: string; type: string; code: string; ref?: string; seat?: [string, string][] }

export const ticketDate = (ev: TicketEvent) => formatDate(ev.starts_at, { weekday: "short", day: "numeric", month: "short", year: "numeric" })
export const ticketTime = (ev: TicketEvent) => `${formatTime(ev.starts_at)}${ev.ends_at ? ` – ${formatTime(ev.ends_at)}` : ""}`
export const ticketVenue = (ev: TicketEvent) => [ev.venue_name, ev.city].filter(Boolean).join(", ")

// The icon beside each detail, the same on the ticket page, the picture and the link preview.
export const FACT_ICONS: Record<string, TicketIcon | undefined> = {
  Date: "calendar", Time: "clock", Venue: "location", Name: "user", Ticket: "ticket", Host: "users", Order: "receipt",
  Floor: "venue", Area: "map", Section: "map", Table: "group", Row: "users", Seat: "chair",
}

// Laid out like a receipt. *Stars* make WhatsApp bold, so they're taken out of what people typed.
const plain = (s: string) => s.replace(/[*_~`]/g, "").replace(/\s+/g, " ").trim()
export function ticketMessage(ev: TicketEvent, link: string, o: { hello?: string; name?: string; tickets?: { type: string; code: string }[] } = {}) {
  const rows: [string, string][] = [["Date", ticketDate(ev)], ["Time", ticketTime(ev)], ["Venue", plain(ticketVenue(ev))]]
  if (o.name) rows.push(["Name", plain(o.name)])
  for (const t of o.tickets ?? []) rows.push([plain(t.type), t.code])
  return [
    ...(o.hello ? [o.hello, ""] : []),
    `*${plain(ev.title)}*`,
    ...rows.map(([k, v]) => `${k}: *${v}*`),
    "",
    `Your ticket and QR code: ${link}`,
  ].join("\n")
}
