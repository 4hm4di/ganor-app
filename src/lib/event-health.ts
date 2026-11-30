// How an upcoming event is selling against its capacity (its target), used by hosts and HQ.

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
