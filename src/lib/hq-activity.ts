// HQ Activity page: the definitions behind every number, in one place so the page can show them.

export type Kpis = {
  active_hosts: number; new_hosts: number; activated: number; events_published: number; tickets: number
  gross_kobo: number; ended_tickets: number; ended_checkins: number; cancelled: number; refunds: number
}
export type FeedItem = { kind: string; at: string; host_id: string; host: string | null; event_id: string | null; event: string | null; slug: string | null }
export type Activity = {
  days: number
  kpis: { cur: Kpis; prev: Kpis }
  funnel: { signed_up: number; contact: number; created: number; published: number; first_guest: number; payout: number }
  by_city: { name: string; events: number; tickets: number }[]
  by_category: { name: string; events: number; tickets: number }[]
  feed: FeedItem[]
  stuck_drafts: { host_id: string; host: string | null; since: string; drafts: number; title: string }[]
  gone_quiet: { host_id: string; host: string | null; last_at: string }[]
}

export const PERIODS = [7, 30, 90] as const

export const HOW = {
  active_hosts: "Hosts who created or published an event, added gate staff or payout details, or got a ticket or RSVP in the period. HQ staff are left out.",
  new_hosts: "Sign-ups in the period. Published means they have put at least one event live.",
  events_published: "Events first put live in the period, by any host.",
  tickets: "Tickets and free RSVPs on completed orders, counted when the order went through.",
  gross: "What buyers paid in the period, before Ganor's fee and before refunds.",
  showup: "Guests checked in at the gate, out of all tickets and RSVPs for events that ended in the period. Cancelled events are left out.",
} as const

// Change against the previous period of the same length, as the card shows it.
export type Delta = { text: string; tone: "up" | "down" | "flat"; vs: boolean }
export function delta(cur: number, prev: number): Delta {
  if (cur === prev) return { text: "Same as the period before", tone: "flat", vs: false }
  if (prev === 0) return { text: "Up from none before", tone: "up", vs: false }
  const p = Math.round(((cur - prev) / prev) * 100)
  return { text: `${p > 0 ? "+" : ""}${p}%`, tone: p > 0 ? "up" : p < 0 ? "down" : "flat", vs: true }
}

export const rate = (part: number, whole: number) => (whole > 0 ? part / whole : null)

// ISO time n days from now (negative = the past).
export const inDaysIso = (n: number) => new Date(Date.now() + n * 86400000).toISOString()

export type Health = { label: string; tone: "bad" | "warn" | "ok" | "info"; pct: number; daysLeft: number; sold: number; cap: number }
type HealthEvent = { starts_at: string; published_at: string | null; created_at: string; ticket_types: { quantity: number; sold: number }[] }

// How an upcoming event is selling, judged against how much of its selling time has passed.
export function eventHealth(e: HealthEvent): Health {
  const now = Date.now()
  const start = Date.parse(e.starts_at)
  const pub = Date.parse(e.published_at ?? e.created_at)
  const cap = e.ticket_types.reduce((n, t) => n + t.quantity, 0)
  const sold = e.ticket_types.reduce((n, t) => n + t.sold, 0)
  const pct = cap ? sold / cap : 0
  const daysLeft = Math.max(0, Math.ceil((start - now) / 86400000))
  const elapsed = start > pub ? Math.min(1, Math.max(0, (now - pub) / (start - pub))) : 1
  const base = { pct, daysLeft, sold, cap }
  if (cap && sold >= cap) return { ...base, label: "Sold out", tone: "ok" }
  if (pct >= 0.9) return { ...base, label: "Nearly full", tone: "ok" }
  if (sold === 0 && daysLeft <= 7) return { ...base, label: "No guests yet", tone: "bad" }
  if (daysLeft <= 7 && pct < 0.5 * elapsed) return { ...base, label: "Behind", tone: "warn" }
  return { ...base, label: "On track", tone: "info" }
}
export const HEALTH_HOW = "Sold out or 90% full is good. No guests a week out is a problem. Behind means under half the sales you'd expect for how much of the selling time has passed."

export type Alert = { tone: "bad" | "warn" | "info"; title: string; detail: string }
type Day = { day: string; tickets: number; hosts: number; events: number }

// Yesterday against the 28 days before it: outside the mean ± 2 standard deviations is flagged.
export function outOfNormal(days: Day[]): Alert[] {
  const out: Alert[] = []
  if (days.length < 31) return out
  const y = days[days.length - 2]
  const base = days.slice(days.length - 30, days.length - 2)
  const metrics: { key: keyof Omit<Day, "day">; label: string; unit: string; lower: string }[] = [
    { key: "tickets", label: "Tickets and RSVPs", unit: "a day", lower: "tickets or RSVPs" },
    { key: "hosts", label: "New hosts", unit: "a day", lower: "new hosts" },
    { key: "events", label: "Events created", unit: "a day", lower: "new events" },
  ]
  for (const m of metrics) {
    const xs = base.map((d) => d[m.key])
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length)
    const lo = Math.max(0, Math.floor(mean - 2 * sd)), hi = Math.ceil(mean + 2 * sd)
    const v = y[m.key]
    const range = `Normal for the last 4 weeks: ${lo.toLocaleString("en-NG")}–${hi.toLocaleString("en-NG")} ${m.unit}.`
    const last3 = days.slice(days.length - 4, days.length - 1).map((d) => d[m.key])
    if (mean >= 2 && last3.every((x) => x === 0)) out.push({ tone: "bad", title: `No ${m.lower} for 3 days`, detail: range })
    else if (sd > 0 && v > mean + 2 * sd && v >= 5) out.push({ tone: "info", title: `${m.label} unusually high yesterday: ${v.toLocaleString("en-NG")}`, detail: range })
    else if (mean >= 5 && v < mean - 2 * sd) out.push({ tone: "warn", title: `${m.label} unusually low yesterday: ${v.toLocaleString("en-NG")}`, detail: range })
  }
  return out
}

// Period alerts: cancellations, refunds and no-shows that stand out against the period before.
export function periodAlerts(cur: Kpis, prev: Kpis, days: number): Alert[] {
  const out: Alert[] = []
  const per = `the previous ${days} days`
  if (cur.cancelled >= 2 && cur.cancelled > prev.cancelled) out.push({ tone: "warn", title: `${cur.cancelled} events cancelled`, detail: `Up from ${prev.cancelled} in ${per}.` })
  if (cur.refunds >= 3 && cur.refunds > 2 * prev.refunds) out.push({ tone: "warn", title: `${cur.refunds} refunds`, detail: `Up from ${prev.refunds} in ${per}.` })
  const show = rate(cur.ended_checkins, cur.ended_tickets)
  if (show !== null && cur.ended_tickets >= 50 && show < 0.5) out.push({ tone: "warn", title: `Only ${Math.round(show * 100)}% of guests showed up`, detail: "At events that ended in this period. Hosts may not be scanning at the gate, or guests are booking and not coming." })
  return out
}
