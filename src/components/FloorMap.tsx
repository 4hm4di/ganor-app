"use client"

import { useState } from "react"
import { FloorCanvas, tonesFor } from "./FloorCanvas"
import type { FloorPlan } from "@/lib/floor"
import { Icon } from "./Icon"

export function FloorTabs({ plan, at, onPick }: { plan: FloorPlan; at: number; onPick: (n: number) => void }) {
  if (plan.levels.length < 2) return null
  return (
    <div className="fp__tabs" role="group" aria-label="Floors">
      {plan.levels.map((l, n) => <button key={l.id} type="button" aria-pressed={n === at} className={n === at ? "is-on" : ""} onClick={() => onPick(n)}>{l.name}</button>)}
    </div>
  )
}

export function FloorLegend({ plan, types, notes }: { plan: FloorPlan; types: { id: string; name: string }[]; notes?: Map<string, string> }) {
  const tones = tonesFor(types)
  const used = new Set(plan.levels.flatMap((l) => l.items.map((i) => (i.k === "mark" ? null : i.tt))))
  const shown = types.filter((t) => used.has(t.id))
  if (!shown.length) return null
  return (
    <ul className="fp__legend">
      {shown.map((t) => <li key={t.id}><i data-tone={tones.get(t.id)} aria-hidden="true" /><span>{t.name}{notes?.get(t.id) && <small>{notes.get(t.id)}</small>}</span></li>)}
    </ul>
  )
}

// The plan to look at: on the event page and the host's event tools.
export function FloorMap({ plan, types }: { plan: FloorPlan; types: { id: string; name: string }[] }) {
  const [at, setAt] = useState(0)
  const level = plan.levels[at] ?? plan.levels[0]
  return (
    <div className="fp__wrap">
      <FloorTabs plan={plan} at={at} onPick={setAt} />
      <FloorCanvas key={level.id} level={level} tones={tonesFor(types)} label={`Floor plan: ${level.name}`} foot={<FloorLegend plan={plan} types={types} />} />
    </div>
  )
}

// The plan as a PDF: opens in a new tab, ready to print or save. With names, it adds who sits where.
export function FloorPrint({ eventId, seats }: { eventId: string; seats: boolean }) {
  const href = `/dashboard/events/${eventId}/floor-plan/pdf`
  return (
    <div className="dl fp__print">
      <a className="dl__btn" href={href} target="_blank" rel="noopener"><Icon name="doc" size={18} /><span><b>Print or save as PDF</b><small>The floor plan</small></span></a>
      {seats && <a className="dl__btn" href={`${href}?names=1`} target="_blank" rel="noopener"><Icon name="users" size={18} /><span><b>With guest names</b><small>Plan, then who sits where</small></span></a>}
    </div>
  )
}
