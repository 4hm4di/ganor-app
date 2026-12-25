"use client"

import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import { itemSize, itemTitle, longBody, rowLetter, roundRadius, seatCount, seatName, seatRadius, seatSpots, isSeated, type FloorItem, type FloorLevel } from "@/lib/floor"

// Ticket type -> colour slot (0 to 5). Anything not tied to a ticket type is neutral.
export type Tones = Map<string, number>
export const tonesFor = (types: { id: string }[]): Tones => new Map(types.map((t, i) => [t.id, i % 6]))
const toneOf = (i: FloorItem, tones: Tones) => (i.k === "mark" || !i.tt ? undefined : tones.get(i.tt))

type ShapeProps = { item: FloorItem; tone?: number; fs: number; selected?: boolean; taken?: ReadonlyMap<number, unknown>; mine?: number; hot?: number | null; dim?: boolean }

// One table, block, area or fixture, drawn around its own centre.
const Shape = memo(function Shape({ item, tone, fs, selected, taken, mine, hot, dim }: ShapeProps) {
  const s = itemSize(item)
  const label = (max: number, y = 0, size = fs) => {
    const t = item.name
    if (!t) return null
    // Shrink to fit, then give up on text that would be unreadably small.
    const f = Math.min(size, (max / Math.max(1, t.length)) * 1.75)
    return <text className="fp__t" y={y} fontSize={f} dominantBaseline="central">{t}</text>
  }
  let body: ReactNode
  if (item.k === "zone") body = <><rect className="fp__zone" x={-s.w / 2} y={-s.h / 2} width={s.w} height={s.h} rx={16} />{label(s.w - 20, 0, Math.min(fs * 1.35, s.h * 0.5))}</>
  else if (item.k === "mark") body = <><rect className={`fp__mark fp__mark--${item.mark}`} x={-s.w / 2} y={-s.h / 2} width={s.w} height={s.h} rx={10} />{label(s.w - 12, 0, Math.min(fs * 1.1, s.h * 0.6))}</>
  else {
    const spots = seatSpots(item)
    const seats = spots.map((p, n) => (
      <circle key={n} className={`fp__s${taken?.has(n + 1) ? " is-taken" : ""}${mine === n + 1 ? " is-mine" : ""}${hot === n + 1 ? " is-hot" : ""}`} cx={p.x} cy={p.y} r={seatRadius} />
    ))
    if (item.k === "rows") {
      const letters = Array.from({ length: item.rows }, (_, r) => {
        const p = spots[r * item.seats]
        return <text key={r} className="fp__l" x={item.turn ? p.x : p.x - 21} y={item.turn ? p.y - 21 : p.y} fontSize={14} dominantBaseline="central">{rowLetter(r)}</text>
      })
      body = <><rect className="fp__block" x={-s.w / 2} y={-s.h / 2} width={s.w} height={s.h} rx={12} />{seats}{letters}{item.name && <text className="fp__t fp__t--block" y={-s.h / 2 - 4} fontSize={Math.min(fs, 34)}>{item.name}</text>}</>
    } else if (item.shape === "round") {
      const r = roundRadius(item.seats) - 13
      body = <><circle className="fp__table" r={r} />{seats}{label(r * 1.7, 0, Math.min(fs * 1.15, r * 1.05))}</>
    } else {
      const b = longBody(item.seats), w = item.turn ? b.h : b.w, h = item.turn ? b.w : b.h
      body = <><rect className="fp__table" x={-w / 2} y={-h / 2} width={w} height={h} rx={9} />{seats}{label(w - 6, 0, Math.min(fs * 1.15, 27))}</>
    }
  }
  return (
    <g className={`fp__in${dim ? " is-dim" : ""}`} data-tone={tone}>
      {selected && <rect className="fp__sel" x={-s.w / 2 - 6} y={-s.h / 2 - 6} width={s.w + 12} height={s.h + 12} rx={18} />}
      {/* A generous invisible target, so small tables are easy to tap. */}
      <rect className="fp__hit" x={-s.w / 2 - 4} y={-s.h / 2 - 4} width={s.w + 8} height={s.h + 8} rx={14} />
      {body}
    </g>
  )
})

export type CanvasProps = {
  level: FloorLevel
  tones: Tones
  label: string
  selected?: string | null
  onSelect?: (id: string | null) => void
  // Editor only: move and resize.
  onMove?: (id: string, x: number, y: number) => void
  onResize?: (id: string, w: number, h: number) => void
  onDragStart?: () => void
  onDragEnd?: () => void
  onItemKey?: (e: KeyboardEvent, item: FloorItem) => void
  // Which items can be picked (all, when left out).
  canPick?: (i: FloorItem) => boolean
  taken?: ReadonlyMap<string, ReadonlyMap<number, unknown>>
  // The guest's own seat, or their ticket type's area.
  mine?: { item: string; seat: number }[]
  mineType?: string[]
  hot?: { item: string; seat: number } | null
  grid?: boolean
  // Shown under the drawing, next to the zoom buttons.
  foot?: ReactNode
  // A still picture: no zoom.
  bare?: boolean
}

const ZOOMS = [1, 1.5, 2.2, 3.2, 4.6, 6.5]

type Drag = { id: string; pid: number; kind: "move" | "size"; sx: number; sy: number; x: number; y: number; w: number; h: number; moved: boolean }

export function FloorCanvas({ level, tones, label, selected, onSelect, onMove, onResize, onDragStart, onDragEnd, onItemKey, canPick, taken, mine, mineType, hot, grid, foot, bare }: CanvasProps) {
  const box = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<Drag | null>(null)
  const centre = useRef<{ x: number; y: number } | null>(null)
  const [zoom, setZoom] = useState(0)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const z = ZOOMS[zoom]
  // Screen pixels per floor unit, and a label size that stays readable at this zoom.
  const k = ((width || 640) * z) / level.w
  const fs = Math.round(Math.min(46, Math.max(18, 11.5 / k)))

  // Keep the same spot in the middle when zooming.
  function zoomTo(next: number) {
    const el = box.current
    if (!el || next < 0 || next >= ZOOMS.length) return
    const sel = selected ? level.items.find((i) => i.id === selected) : mine?.[0] ? level.items.find((i) => i.id === mine[0].item) : undefined
    centre.current = sel ? { x: sel.x / level.w, y: sel.y / level.h } : { x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth, y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight }
    setZoom(next)
  }
  useLayoutEffect(() => {
    const el = box.current, c = centre.current
    if (!el || !c) return
    centre.current = null
    el.scrollLeft = c.x * el.scrollWidth - el.clientWidth / 2
    el.scrollTop = c.y * el.scrollHeight - el.clientHeight / 2
  }, [zoom])

  function down(e: PointerEvent<SVGGElement>, i: FloorItem, kind: Drag["kind"]) {
    if (e.button !== 0) return
    // On touch, the first tap picks a table and a second touch moves it, so scrolling never drags the room apart.
    const ready = kind === "size" || e.pointerType === "mouse" || selected === i.id
    if (!onMove || !ready) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const s = itemSize(i)
    drag.current = { id: i.id, pid: e.pointerId, kind, sx: e.clientX, sy: e.clientY, x: i.x, y: i.y, w: s.w, h: s.h, moved: false }
    if (selected !== i.id) onSelect?.(i.id)
  }
  function move(e: PointerEvent) {
    const d = drag.current
    if (!d || d.pid !== e.pointerId) return
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy
    if (!d.moved) { if (Math.hypot(dx, dy) < 4) return; d.moved = true; onDragStart?.() }
    const snap = (v: number) => Math.round(v / 10) * 10
    if (d.kind === "move") onMove?.(d.id, snap(d.x + dx / k), snap(d.y + dy / k))
    else onResize?.(d.id, snap(d.w + dx / k), snap(d.h + dy / k))
  }
  function up(e: PointerEvent) {
    const d = drag.current
    if (!d || d.pid !== e.pointerId) return
    drag.current = null
    if (d.moved) onDragEnd?.()
  }

  const pickable = (i: FloorItem) => !!onSelect && (!canPick || canPick(i))
  const sel = selected ? level.items.find((i) => i.id === selected) : undefined
  // Areas go underneath, so tables on top of them can still be picked.
  const drawn = [...level.items.filter((i) => i.k === "zone"), ...level.items.filter((i) => i.k !== "zone")]
  const describe = (i: FloorItem) => {
    const n = seatCount(i), t = taken?.get(i.id)?.size
    return `${itemTitle(i)}${n ? `, ${taken ? `${t ?? 0} of ${n} seats taken` : `${n} seats`}` : ""}`
  }

  return (
    <div className="fp">
      <div className="fp__box" ref={box}>
        <svg ref={svg} className={`fp__svg${grid ? " fp__svg--grid" : ""}`} viewBox={`0 0 ${level.w} ${level.h}`} style={{ width: `${z * 100}%` }} role={onSelect ? "group" : "img"} aria-label={label}
          onClick={(e) => { if (e.target === e.currentTarget || (e.target as Element).classList.contains("fp__floor")) onSelect?.(null) }}>
          {grid && <defs><pattern id="fp-grid" width={50} height={50} patternUnits="userSpaceOnUse"><circle cx={25} cy={25} r={1.6} className="fp__dot" /></pattern></defs>}
          <rect className="fp__floor" x={0} y={0} width={level.w} height={level.h} />
          {grid && <rect x={0} y={0} width={level.w} height={level.h} fill="url(#fp-grid)" pointerEvents="none" />}
          {drawn.map((i) => {
            const on = pickable(i), own = mine?.find((m) => m.item === i.id)
            const areaMine = !!mineType && i.k !== "mark" && !mine?.length && !!i.tt && mineType.includes(i.tt)
            return (
              <g key={i.id} transform={`translate(${i.x} ${i.y})`} className={`fp__it${on ? " can-pick" : ""}${selected === i.id ? " is-sel" : ""}`}
                role={on ? "button" : undefined} tabIndex={on ? 0 : undefined} aria-label={on ? describe(i) : undefined} aria-pressed={on ? selected === i.id : undefined}
                onPointerDown={on ? (e) => down(e, i, "move") : undefined} onPointerMove={onMove ? move : undefined} onPointerUp={onMove ? up : undefined} onPointerCancel={onMove ? up : undefined}
                onClick={on ? (e) => { e.stopPropagation(); onSelect?.(i.id) } : undefined}
                onKeyDown={on ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect?.(i.id) } else onItemKey?.(e, i) } : undefined}>
                <Shape item={i} tone={toneOf(i, tones)} fs={fs} selected={selected === i.id} taken={taken?.get(i.id)} mine={own?.seat} hot={hot?.item === i.id ? hot.seat : null}
                  dim={!!(mine?.length || mineType) && !own && !areaMine && i.k !== "mark"} />
              </g>
            )
          })}
          {mine?.map((m) => {
            const i = level.items.find((x) => x.id === m.item)
            if (!i || !isSeated(i)) return null
            const p = seatSpots(i)[m.seat - 1]
            return p ? <g key={`${m.item}${m.seat}`} transform={`translate(${i.x + p.x} ${i.y + p.y})`} className="fp__pin" aria-label={`${itemTitle(i)}, ${seatName(i, m.seat)}`}><circle r={26} className="fp__pulse" /><circle r={13} /></g> : null
          })}
          {sel && onResize && (sel.k === "zone" || sel.k === "mark") && (
            <g className="fp__handle" transform={`translate(${sel.x + sel.w / 2} ${sel.y + sel.h / 2})`}
              onPointerDown={(e) => down(e, sel, "size")} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
              <circle r={22 / k} className="fp__hit" /><circle r={8 / k} strokeWidth={2.5 / k} />
            </g>
          )}
        </svg>
      </div>
      {!bare && (
        <div className="fp__foot">
          <div>{foot}</div>
          <div className="fp__zoom" role="group" aria-label="Zoom">
            <button type="button" onClick={() => zoomTo(zoom - 1)} disabled={zoom === 0} aria-label="Zoom out">−</button>
            <button type="button" onClick={() => zoomTo(zoom + 1)} disabled={zoom === ZOOMS.length - 1} aria-label="Zoom in">+</button>
          </div>
        </div>
      )}
    </div>
  )
}
