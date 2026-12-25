"use client"

import { useState } from "react"
import { FloorCanvas, tonesFor } from "./FloorCanvas"
import type { FloorPlan } from "@/lib/floor"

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

// The plan as guests see it: on the event page, and on their ticket with their own seat marked.
export function FloorMap({ plan, types, mine, mineType }: { plan: FloorPlan; types: { id: string; name: string }[]; mine?: { item: string; seat: number }[]; mineType?: string[] }) {
  const own = mine?.[0]?.item
  const [at, setAt] = useState(() => Math.max(0, plan.levels.findIndex((l) => l.items.some((i) => (own ? i.id === own : i.k !== "mark" && !!i.tt && !!mineType?.includes(i.tt))))))
  const level = plan.levels[at] ?? plan.levels[0]
  return (
    <div className="fp__wrap">
      <FloorTabs plan={plan} at={at} onPick={setAt} />
      <FloorCanvas key={level.id} level={level} tones={tonesFor(types)} label={`Floor plan: ${level.name}`} mine={mine} mineType={mineType} foot={<FloorLegend plan={plan} types={types} />} />
    </div>
  )
}
