// Floor plan board. A plan is one or more floors ("levels"), each a rectangle in its own units, holding
// tables, blocks of rows, open areas and fixtures. Tables, rows and areas can belong to a ticket type,
// which gives them their colour. Seats are numbered per table or block; who sits where lives in the
// database (public.seats), never in the plan. The database checks the same shape (private.floor_ok).
import { isPaidPlan } from "./plans"

type Base = { id: string; name: string; x: number; y: number }
export type FloorTable = Base & { k: "table"; shape: "round" | "long"; seats: number; turn?: boolean; tt: string | null }
export type FloorRows = Base & { k: "rows"; rows: number; seats: number; turn?: boolean; tt: string | null }
export type FloorZone = Base & { k: "zone"; w: number; h: number; tt: string | null }
export type FloorMark = Base & { k: "mark"; mark: MarkKind; w: number; h: number }
export type FloorItem = FloorTable | FloorRows | FloorZone | FloorMark
export type FloorLevel = { id: string; name: string; w: number; h: number; items: FloorItem[] }
export type FloorPlan = { v: 1; levels: FloorLevel[] }
export type FloorGuest = { id: string; name: string; tt: string; order: string; in: boolean; item: string | null; seat: number | null }
export type FloorType = { id: string; name: string; price_kobo: number; quantity: number }
// Everyone seated and the first guests waiting; `total` counts every guest.
export type Seating = { guests: FloorGuest[]; total: number }
export type SeatMove = { t: string; i: string | null; s: number | null }

export const MARKS = [
  { mark: "stage", name: "Stage", w: 320, h: 70 },
  { mark: "entrance", name: "Entrance", w: 130, h: 40 },
  { mark: "exit", name: "Exit", w: 90, h: 40 },
  { mark: "desk", name: "Registration", w: 150, h: 40 },
  { mark: "food", name: "Food", w: 150, h: 50 },
  { mark: "screen", name: "Screen", w: 180, h: 30 },
  { mark: "toilets", name: "Toilets", w: 110, h: 50 },
  { mark: "prayer", name: "Prayer area", w: 140, h: 70 },
] as const
export type MarkKind = (typeof MARKS)[number]["mark"]

// Room sizes. Tables stay the same size, so a bigger room holds more of them.
export const ROOMS = [
  { label: "Small", w: 1000, h: 700 },
  { label: "Medium", w: 1500, h: 1050 },
  { label: "Large", w: 2200, h: 1540 },
  { label: "Extra large", w: 3000, h: 2100 },
] as const
export const MAX_LEVELS = 6
export const MAX_ITEMS = 700
export const MAX_TABLE = 24
export const MAX_ROWS = 26
export const MAX_ROW_SEATS = 40
export const NAME_MAX = 30
const SEAT_R = 9
export const seatRadius = SEAT_R

export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join("")
const int = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : null)
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "")
const ID = /^[a-z0-9]{4,12}$/
const UUID = /^[0-9a-f-]{36}$/

export function parseFloorPlan(raw: unknown): FloorPlan | null {
  const p = raw as { v?: unknown; levels?: unknown } | null
  if (!p || typeof p !== "object" || p.v !== 1 || !Array.isArray(p.levels) || p.levels.length < 1 || p.levels.length > MAX_LEVELS) return null
  const seen = new Set<string>()
  let count = 0
  const levels: FloorLevel[] = []
  for (const l of p.levels as Record<string, unknown>[]) {
    const w = int(l?.w, 600, 3200), h = int(l?.h, 400, 2400)
    if (!l || typeof l.id !== "string" || !ID.test(l.id) || !w || !h || !Array.isArray(l.items)) return null
    const items: FloorItem[] = []
    for (const i of l.items as Record<string, unknown>[]) {
      const x = int(i?.x, 0, w), y = int(i?.y, 0, h)
      if (!i || typeof i.id !== "string" || !ID.test(i.id) || seen.has(i.id) || x === null || y === null || ++count > MAX_ITEMS) return null
      seen.add(i.id)
      const base = { id: i.id, name: text(i.name, NAME_MAX), x, y }
      const tt = typeof i.tt === "string" && UUID.test(i.tt) ? i.tt : null
      const turn = i.turn === true ? { turn: true } : {}
      if (i.k === "table") {
        const seats = int(i.seats, 1, MAX_TABLE)
        if (!seats) return null
        items.push({ ...base, k: "table", shape: i.shape === "long" ? "long" : "round", seats, ...turn, tt })
      } else if (i.k === "rows") {
        const rows = int(i.rows, 1, MAX_ROWS), seats = int(i.seats, 1, MAX_ROW_SEATS)
        if (!rows || !seats) return null
        items.push({ ...base, k: "rows", rows, seats, ...turn, tt })
      } else if (i.k === "zone" || i.k === "mark") {
        const iw = int(i.w, 40, w), ih = int(i.h, 30, h)
        if (!iw || !ih) return null
        items.push(i.k === "zone" ? { ...base, k: "zone", w: iw, h: ih, tt } : { ...base, k: "mark", mark: MARKS.find((m) => m.mark === i.mark)?.mark ?? "desk", w: iw, h: ih })
      } else return null
    }
    levels.push({ id: l.id, name: text(l.name, NAME_MAX) || "Floor", w, h, items })
  }
  return { v: 1, levels }
}

/* ---------- Seats and shapes ---------- */
export const seatCount = (i: FloorItem) => (i.k === "table" ? i.seats : i.k === "rows" ? i.rows * i.seats : 0)
export const isSeated = (i: FloorItem): i is FloorTable | FloorRows => i.k === "table" || i.k === "rows"
export const planSeats = (p: FloorPlan) => p.levels.reduce((n, l) => n + l.items.reduce((m, i) => m + seatCount(i), 0), 0)
export const findItem = (p: FloorPlan, id: string) => {
  for (const level of p.levels) { const item = level.items.find((i) => i.id === id); if (item) return { level, item } }
  return null
}
// Rounded, because server and browser can differ in the last decimals of a cosine.
const r1 = (v: number) => Math.round(v * 10) / 10
export const roundRadius = (seats: number) => r1(Math.max(38, (seats * 23) / (2 * Math.PI)))
const longSide = (seats: number) => Math.ceil(seats / 2)
const ROW_X = 22, ROW_Y = 28

// Drawn body of a table (without its chairs), before turning.
export const longBody = (seats: number) => ({ w: Math.max(56, longSide(seats) * 23 + 10), h: 36 })

const spots = new Map<string, { x: number; y: number }[]>()
// Seat centres relative to the item's centre, seat 1 first.
export function seatSpots(i: FloorTable | FloorRows): { x: number; y: number }[] {
  const key = i.k === "table" ? `${i.shape}${i.seats}${i.turn ? "t" : ""}` : `rows${i.rows}x${i.seats}${i.turn ? "t" : ""}`
  const hit = spots.get(key)
  if (hit) return hit
  const out: { x: number; y: number }[] = []
  if (i.k === "table" && i.shape === "round") {
    const r = roundRadius(i.seats)
    for (let n = 0; n < i.seats; n++) { const a = (n / i.seats) * 2 * Math.PI - Math.PI / 2; out.push({ x: r1(Math.cos(a) * r), y: r1(Math.sin(a) * r) }) }
  } else if (i.k === "table") {
    const top = longSide(i.seats)
    for (let n = 0; n < i.seats; n++) {
      const up = n < top, m = up ? n : n - top, of = up ? top : i.seats - top
      out.push({ x: (m - (of - 1) / 2) * 23, y: up ? -30 : 30 })
    }
  } else {
    for (let r = 0; r < i.rows; r++) for (let s = 0; s < i.seats; s++) out.push({ x: (s - (i.seats - 1) / 2) * ROW_X, y: (r - (i.rows - 1) / 2) * ROW_Y })
  }
  const done = i.turn && !(i.k === "table" && i.shape === "round") ? out.map((p) => ({ x: -p.y, y: p.x })) : out
  spots.set(key, done)
  return done
}

// Full width and height an item takes on the floor.
export function itemSize(i: FloorItem): { w: number; h: number } {
  if (i.k === "zone" || i.k === "mark") return { w: i.w, h: i.h }
  if (i.k === "table" && i.shape === "round") { const d = (roundRadius(i.seats) + SEAT_R) * 2; return { w: d, h: d } }
  const s = i.k === "table" ? { w: longBody(i.seats).w, h: 78 } : { w: Math.max(80, i.seats * ROW_X + 34), h: i.rows * ROW_Y + 40 }
  return i.turn ? { w: s.h, h: s.w } : s
}

const clamp = (v: number, lo: number, hi: number) => (hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)))
export function keepInside<T extends FloorItem>(i: T, l: { w: number; h: number }): T {
  const sized = i.k === "zone" || i.k === "mark" ? { ...i, w: Math.min(i.w, l.w), h: Math.min(i.h, l.h) } : i
  const s = itemSize(sized)
  return { ...sized, x: Math.round(clamp(i.x, s.w / 2, l.w - s.w / 2)), y: Math.round(clamp(i.y, s.h / 2, l.h - s.h / 2)) }
}

/* ---------- Names ---------- */
export const rowLetter = (n: number) => String.fromCharCode(65 + n)
export const itemTitle = (i: FloorItem) =>
  i.k === "table" ? (/^\d+[A-Za-z]?$/.test(i.name) ? `Table ${i.name}` : i.name || "Table") : i.name || (i.k === "rows" ? "Rows" : i.k === "zone" ? "Area" : "Fixture")
export const seatName = (i: FloorItem, seat: number) => (i.k === "rows" ? `Row ${rowLetter(Math.floor((seat - 1) / i.seats))} · Seat ${((seat - 1) % i.seats) + 1}` : `Seat ${seat}`)
export function placeName(p: FloorPlan, itemId: string | null, seat: number | null) {
  const f = itemId && seat ? findItem(p, itemId) : null
  return f && seat ? [p.levels.length > 1 ? f.level.name : "", itemTitle(f.item), seatName(f.item, seat)].filter(Boolean).join(" · ") : ""
}

/* ---------- Adding things ---------- */
// Room above a block for its name.
const headroom = (i: FloorItem) => (i.k === "rows" ? 32 : 0)
const box = (i: FloorItem) => { const s = itemSize(i); return { l: i.x - s.w / 2, r: i.x + s.w / 2, t: i.y - s.h / 2 - headroom(i), b: i.y + s.h / 2 } }

// A bigger or smaller room keeps the layout centred, and things along the back wall (the entrance) stay there.
export function resizeLevel(l: FloorLevel, w: number, h: number): FloorLevel {
  const dx = (w - l.w) / 2
  return { ...l, w, h, items: l.items.map((i) => keepInside({ ...i, x: i.x + dx, y: i.k === "mark" && i.y > l.h * 0.85 ? h - (l.h - i.y) : i.y }, { w, h })) }
}

// Free places for `count` copies of an item, on a centred grid from the stage end down. Null when they don't fit.
export function freeSpots(l: FloorLevel, item: FloorItem, count: number): { x: number; y: number }[] | null {
  return spotsIn(l, item, count, true) ?? spotsIn(l, item, count, false)
}
function spotsIn(l: FloorLevel, item: FloorItem, count: number, centred: boolean, gap = 18): { x: number; y: number }[] | null {
  const s = itemSize(item), taken = l.items.map(box), out: { x: number; y: number }[] = []
  const cw = s.w + gap, m = 24
  const most = Math.floor((l.w - m * 2 + gap) / cw), cols = centred ? Math.min(most, count) : most
  if (cols < 1 || s.h > l.h - m * 2) return null
  const x0 = (l.w - (cols * cw - gap)) / 2 + s.w / 2
  // Nothing goes beside or behind a stage at the front.
  const front = Math.max(m, ...l.items.filter((i) => i.k === "mark" && i.mark === "stage" && i.y < l.h / 3 && !(item.k === "mark")).map((i) => box(i).b + gap))
  const head = headroom(item)
  for (let y = Math.ceil((front + head + s.h / 2) / 10) * 10; y <= l.h - m - s.h / 2 + 0.5; y += 10) {
    const row: { x: number; y: number }[] = []
    for (let c = 0; c < cols && out.length + row.length < count; c++) {
      const x = x0 + c * cw
      if (!taken.some((t) => x + s.w / 2 + 6 > t.l && x - s.w / 2 - 6 < t.r && y + s.h / 2 + 10 > t.t && y - s.h / 2 - head - 10 < t.b)) row.push({ x: Math.round(x), y: Math.round(y) })
    }
    if (!row.length) continue
    out.push(...row)
    if (out.length >= count) return out
    row.forEach((p) => taken.push(box({ ...item, ...p } as FloorItem)))
  }
  return null
}

export const nextTableNumber = (p: FloorPlan) =>
  p.levels.reduce((n, l) => l.items.reduce((m, i) => (i.k === "table" && /^\d+$/.test(i.name) ? Math.max(m, Number(i.name)) : m), n), 0) + 1
export function nextBlockName(p: FloorPlan) {
  const used = new Set(p.levels.flatMap((l) => l.items.map((i) => i.name)))
  for (let n = 0; n < 26; n++) if (!used.has(`Block ${rowLetter(n)}`)) return `Block ${rowLetter(n)}`
  return "Block"
}

/* ---------- Ready-made starts ---------- */
export type StarterId = "dinner" | "conference" | "show" | "blank"
export const STARTERS: { id: StarterId; name: string; note: string }[] = [
  { id: "dinner", name: "Tables", note: "Dinners, weddings, galas" },
  { id: "conference", name: "Rows", note: "Conferences, lectures" },
  { id: "show", name: "Standing areas", note: "Concerts, shows" },
  { id: "blank", name: "Empty room", note: "Start from nothing" },
]
export function starter(id: StarterId, types: FloorType[]): FloorPlan {
  const byPrice = [...types].sort((a, b) => b.price_kobo - a.price_kobo)
  const front = byPrice[0]?.id ?? null, back = byPrice[byPrice.length - 1]?.id ?? null
  const { w, h } = ROOMS[0]
  const mark = (kind: MarkKind, x: number, y: number, size?: { w: number; h: number }): FloorMark => {
    const m = MARKS.find((k) => k.mark === kind)!
    return { id: newId(), k: "mark", mark: kind, name: m.name, x, y, w: size?.w ?? m.w, h: size?.h ?? m.h }
  }
  const items: FloorItem[] = []
  if (id === "dinner") {
    items.push(mark("stage", 500, 60), mark("entrance", 500, 670))
    for (let n = 0; n < 15; n++) items.push({ id: newId(), k: "table", shape: "round", seats: 10, name: String(n + 1), x: 140 + (n % 5) * 180, y: 200 + Math.floor(n / 5) * 170, tt: n < 5 ? front : back })
  } else if (id === "conference") {
    items.push(mark("stage", 500, 60, { w: 420, h: 70 }), mark("entrance", 500, 670), mark("desk", 840, 670))
    ;[["Block A", 265, 200, 3, front], ["Block B", 735, 200, 3, front], ["Block C", 265, 475, 9, back], ["Block D", 735, 475, 9, back]].forEach(([name, x, y, rows, tt]) =>
      items.push({ id: newId(), k: "rows", rows: rows as number, seats: 16, name: name as string, x: x as number, y: y as number, tt: tt as string | null }))
  } else if (id === "show") {
    items.push(mark("stage", 500, 70, { w: 560, h: 100 }),
      { id: newId(), k: "zone", name: byPrice.length > 1 ? byPrice[0].name.slice(0, NAME_MAX) : "Front", x: 500, y: 230, w: 700, h: 160, tt: front },
      { id: newId(), k: "zone", name: byPrice.length > 1 ? byPrice[byPrice.length - 1].name.slice(0, NAME_MAX) : "Main area", x: 500, y: 470, w: 860, h: 260, tt: back },
      mark("entrance", 500, 660), mark("food", 120, 660), mark("toilets", 890, 660))
  }
  return { v: 1, levels: [{ id: newId(), name: "Ground floor", w, h, items }] }
}

/* ---------- Seating ---------- */
// Seats taken, per table or block.
export function takenSeats(guests: FloorGuest[]) {
  const m = new Map<string, Map<number, FloorGuest>>()
  for (const g of guests) if (g.item && g.seat) { if (!m.has(g.item)) m.set(g.item, new Map()); m.get(g.item)!.set(g.seat, g) }
  return m
}
export function firstFree(i: FloorItem, taken: Map<number, unknown> | undefined) {
  for (let s = 1; s <= seatCount(i); s++) if (!taken?.has(s)) return s
  return null
}
// Guests whose table or seat is no longer on the plan.
export const lostSeats = (p: FloorPlan, guests: FloorGuest[]) => {
  const size = new Map(p.levels.flatMap((l) => l.items.map((i) => [i.id, seatCount(i)] as const)))
  return guests.filter((g) => g.item && (g.seat ?? 0) > (size.get(g.item) ?? 0))
}
// Seats everyone who has no seat yet: first at tables kept for their ticket type, then at open tables.
// People on one order stay at the same table when it has room.
export function autoSeat(p: FloorPlan, guests: FloorGuest[]): { moves: SeatMove[]; left: number } {
  const taken = takenSeats(guests)
  const places = p.levels.flatMap((l) => l.items).filter(isSeated).map((i) => {
    const t = taken.get(i.id), free: number[] = []
    for (let s = 1; s <= seatCount(i); s++) if (!t?.has(s)) free.push(s)
    return { item: i, free }
  })
  const orders = new Map<string, FloorGuest[]>()
  for (const g of guests) if (!g.item) { const k = `${g.order}|${g.tt}`; if (!orders.has(k)) orders.set(k, []); orders.get(k)!.push(g) }
  const moves: SeatMove[] = []
  let left = 0
  // Biggest groups first, so they find a table with room.
  for (const group of [...orders.values()].sort((a, b) => b.length - a.length)) {
    const mine = [...places.filter((q) => q.item.tt === group[0].tt), ...places.filter((q) => !q.item.tt)]
    const whole = mine.find((q) => q.free.length >= group.length)
    for (const g of group) {
      const q = whole ?? mine.find((m) => m.free.length > 0)
      const s = q?.free.shift()
      if (q && s) moves.push({ t: g.id, i: q.item.id, s })
      else left++
    }
  }
  return { moves, left }
}

/* ---------- Who can use it ---------- */
type FloorEvent = { event_kind: string; rsvp_plan: string }
// Paid-ticket events, and RSVP events on a paid plan (Basic and up). The database enforces it too.
export const floorPlanOk = (ev: FloorEvent) => ev.event_kind !== "rsvp" || isPaidPlan(ev.rsvp_plan)
