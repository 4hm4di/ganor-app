// Host overview: what each number means, and alerts measured against the host's own normal.
import type { Health } from "./event-health"

export const HOST_HOW = {
  tickets: "Tickets and free RSVPs on completed orders in the period, by the day the order went through (Lagos time).",
  takeHome: "What you keep from paid tickets sold in the period: the ticket price, minus Ganor's fee when you chose to absorb it. Free RSVPs are ₦0.",
  checkins: "Guests scanned in at the gate in the period, by the day they were scanned.",
  showup: "Guests scanned in, out of tickets and RSVPs, for your events that ended in the period. Cancelled events are left out.",
  left: "Places still open on your events that haven't ended: capacity minus tickets and RSVPs already taken.",
} as const

export type HostAlert = { tone: "bad" | "warn" | "info"; title: string; detail: string; href: string; cta: string }
export type HostHealthData = {
  events: { event_id: string; tickets: number; checked_in: number }[]
  daily: { day: string; tickets: number }[]
  showup: { cur: { tickets: number; checked_in: number; events: number }; prev: { tickets: number; checked_in: number; events: number } }
  last_ended: { event_id: string; title: string; end_at: string; tickets: number; checked_in: number } | null
}
type Upcoming = { id: string; title: string; live: boolean; onSale: boolean; h: Health }

const when = (d: number) => (d === 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`)

export function hostAlerts({ daily, upcoming, gateTeam, lastEnded }: {
  daily: HostHealthData["daily"]; upcoming: Upcoming[]; gateTeam: number; lastEnded: HostHealthData["last_ended"]
}): HostAlert[] {
  const out: HostAlert[] = []
  const onSale = upcoming.filter((u) => u.onSale && !u.live)
  // Sales: the last 3 full days against the weeks before, and yesterday against the 4 weeks before it.
  if (daily.length >= 31) {
    const xs = daily.map((d) => d.tickets)
    const last3 = xs.slice(-4, -1)
    const before = xs.slice(0, -4)
    const usual = before.reduce((a, b) => a + b, 0) / before.length
    const y = xs[xs.length - 2]
    const base = xs.slice(-30, -2)
    const mean = base.reduce((a, b) => a + b, 0) / base.length
    const sd = Math.sqrt(base.reduce((a, b) => a + (b - mean) ** 2, 0) / base.length)
    if (onSale.length && usual >= 2 && last3.every((x) => x === 0)) {
      out.push({ tone: "bad", title: "No tickets or RSVPs in 3 days", detail: `You usually get about ${Math.round(usual)} a day. Share your event link again: WhatsApp status and groups work best.`, href: `/dashboard/events/${onSale[0].id}#share`, cta: "Share" })
    } else if (sd > 0 && y > mean + 2 * sd && y >= 5) {
      out.push({ tone: "info", title: `Busy day yesterday: ${y.toLocaleString("en-NG")} tickets and RSVPs`, detail: `${Math.max(0, Math.floor(mean - 2 * sd))}–${Math.ceil(mean + 2 * sd)} a day is normal for you. Whatever you shared, it worked.`, href: "/dashboard/events", cta: "See events" })
    }
  }
  // Each upcoming event against its capacity and selling time.
  for (const u of upcoming) {
    if (u.live) continue
    if (u.h.tone === "bad") out.push({ tone: "bad", title: `“${u.title}” has no guests yet`, detail: `It starts ${when(u.h.daysLeft)}. Check tickets are on sale and share the link.`, href: `/dashboard/events/${u.id}#share`, cta: "Share" })
    else if (u.h.tone === "warn") out.push({ tone: "warn", title: `“${u.title}” is behind`, detail: `${u.h.sold.toLocaleString("en-NG")} of ${u.h.cap.toLocaleString("en-NG")} taken, ${when(u.h.daysLeft)}. Sales are under half the pace you'd expect by now.`, href: `/dashboard/events/${u.id}#share`, cta: "Share" })
  }
  // The gate: an event today, tomorrow or live with nobody set up to scan.
  const soon = upcoming.find((u) => u.live || u.h.daysLeft <= 2)
  if (soon && gateTeam === 0) out.push({ tone: "warn", title: `“${soon.title}” is ${soon.live ? "on now" : when(soon.h.daysLeft)} and you have no gate team`, detail: "Add someone to scan tickets at the gate, or scan from your own phone with the Scanner.", href: "/dashboard/team", cta: "Add gate team" })
  // Show-up at the last event, so the host knows who came.
  const endedRecently = !!lastEnded && Date.now() - Date.parse(lastEnded.end_at) < 14 * 86400000
  if (lastEnded && endedRecently && lastEnded.tickets >= 20 && lastEnded.checked_in / lastEnded.tickets < 0.5) {
    const pct = Math.round((lastEnded.checked_in / lastEnded.tickets) * 100)
    out.push({ tone: "warn", title: `Only ${pct}% of guests checked in at “${lastEnded.title}”`, detail: lastEnded.checked_in === 0 ? "Nobody was scanned in. Scan tickets at the gate next time so you can see who came." : "If some guests weren't scanned, scan everyone next time so the count is right.", href: `/dashboard/events/${lastEnded.event_id}#guests`, cta: "Guest list" })
  }
  return out
}
