import Link from "next/link"
import { formatDate, formatTime } from "@/lib/ganor"
import { Icon } from "@/components/Icon"
import { TicketQr } from "@/components/TicketQr"
import { TicketLinkActions } from "@/components/TicketLinkActions"
import { GetDpLink } from "@/components/GetDpLink"
import { dpPath } from "@/lib/dp"
import { ticketMessage } from "@/lib/ticketPicture"

export type View = {
  name: string
  status: "paid" | "refunded"
  host: string | null
  // The event has a Get DP frame guests can use.
  dp?: boolean
  event: { title: string; slug: string; starts_at: string; ends_at: string | null; venue_name: string; venue_address: string | null; city: string; status: string; cover_url: string | null }
  // Order reference: the same one the host has on the guest list.
  ref?: string
  tickets: {
    code: string
    type: string | null
    checked_in: boolean
    // Where this ticket sits, once the host shows seats to guests.
    place?: { floor: string | null; table: string | null; section: string | null; row: string | null; seat: number } | null
    // No seat of its own: the area kept for this ticket type.
    area?: string | null
  }[]
}

// What an usher needs to point the way: floor, table or section, row and seat.
function seatFacts(t: View["tickets"][number]): [string, string][] {
  const p = t.place
  if (!p) return t.area ? [["Area", t.area]] : []
  const all: [string, string | null][] = [["Floor", p.floor], ["Table", p.table], ["Section", p.section], ["Row", p.row], ["Seat", String(p.seat)]]
  return all.filter((x): x is [string, string] => !!x[1])
}

export function TicketView({ v, link, calendar, place, cancelled, refunded, ended }: { v: View; link: string; calendar: string; place: string; cancelled: boolean; refunded: boolean; ended: boolean }) {
  const ev = v.event
  return (
    <div className="wrap tpage">
      <div className="card tcard">
        <span className="kicker"><Icon name="ticket" size={18} />Your ticket</span>
        <h1 className="tcard__title">{ev.title}</h1>
        <div className="ev-facts">
          <span><Icon name="calendar" />{formatDate(ev.starts_at, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</span>
          <span><Icon name="clock" />{formatTime(ev.starts_at)}{ev.ends_at ? ` – ${formatTime(ev.ends_at)}` : ""}</span>
          <span><Icon name="location" />{ev.venue_name}, {ev.city}</span>
        </div>
        {(cancelled || refunded) && (
          <div className="alert alert--error" role="alert"><Icon name="warning" /><span>{cancelled ? "The host cancelled this event." : "This ticket was refunded and no longer lets you in."}</span></div>
        )}
        {!cancelled && !refunded && ended && <div className="alert alert--info" role="status"><Icon name="info" /><span>This event has ended.</span></div>}
        <p className="tcard__who">For <b>{v.name}</b>{v.host ? <> · hosted by {v.host}</> : null}</p>
        <ul className="tcard__list">
          {v.tickets.map((t) => (
            <li key={t.code} className={refunded || cancelled ? "is-void" : ""}>
              <TicketQr text={t.code} size={220} />
              <span className="rsvpok__code">{t.code}</span>
              <span className="small muted">{t.type ?? "Ticket"}{t.checked_in ? " · checked in" : ""}{v.ref ? ` · Order ${v.ref}` : ""}</span>
              {seatFacts(t).length > 0 && (
                <dl className="tcard__seat">
                  {seatFacts(t).map(([k, val]) => <div key={k} className={k === "Seat" ? "is-main" : ""}><dt>{k}</dt><dd>{val}</dd></div>)}
                </dl>
              )}
            </li>
          ))}
        </ul>
        <p className="small muted" style={{ textAlign: "center" }}>Show the QR code, or read out the code, at the gate. Turn your screen brightness up.</p>
        {!cancelled && !refunded && !ended && (
          <>
            <TicketLinkActions link={link} whatsappLabel="Send to WhatsApp" showOpen={false}
              message={ticketMessage(ev, link, { name: v.name, tickets: v.tickets.map((t) => ({ type: t.type ?? "Ticket", code: t.code })) })}
              pictures={v.tickets.map((t) => ({ title: ev.title, starts_at: ev.starts_at, ends_at: ev.ends_at, venue_name: ev.venue_name, city: ev.city, host: v.host, name: v.name, type: t.type ?? "Ticket", code: t.code, ref: v.ref, seat: seatFacts(t) }))}
              extras={[{ href: calendar, label: "Calendar", icon: "calendar" }, { href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place}, Nigeria`)}`, label: "Directions", icon: "map" }]} />
            {v.dp && <GetDpLink href={dpPath(ev.slug)} name={v.name} />}
          </>
        )}
        <p className="small muted" style={{ textAlign: "center" }}>
          Keep this link private: anyone with it can open your ticket. <Link href={`/e/${ev.slug}`}>Event page</Link>
        </p>
      </div>
    </div>
  )
}
