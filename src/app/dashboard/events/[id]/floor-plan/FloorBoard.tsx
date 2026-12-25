"use client"

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { saveFloorPlan } from "../../../actions"
import { FloorCanvas, tonesFor } from "@/components/FloorCanvas"
import { FloorLegend, FloorPrint, FloorTabs } from "@/components/FloorMap"
import { Icon } from "@/components/Icon"
import { toast } from "@/lib/toast"
import {
  MARKS, MAX_ITEMS, MAX_LEVELS, MAX_ROW_SEATS, MAX_ROWS, MAX_TABLE, NAME_MAX, ROOMS, STARTERS,
  findItem, freeSpots, itemTitle, keepInside, lostSeats, newId, nextBlockName, nextTableNumber, planSeats, resizeLevel, seatCount, starter,
  type FloorGuest, type FloorItem, type FloorLevel, type FloorPlan, type FloorType,
} from "@/lib/floor"
import { SeatGuests } from "./SeatGuests"

// -, value, + with typing allowed. Big enough for thumbs.
export function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const set = (v: number) => onChange(Math.min(max, Math.max(min, Math.round(v) || min)))
  return (
    <div className="fb__step">
      <span id={`st-${label}`}>{label}</span>
      <div>
        <button type="button" onClick={() => set(value - 1)} disabled={value <= min} aria-label={`Fewer: ${label}`}>−</button>
        <input inputMode="numeric" aria-labelledby={`st-${label}`} value={draft ?? value} onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => { const v = e.target.value.replace(/\D/g, "").slice(0, 3); setDraft(v); if (v && Number(v) >= min && Number(v) <= max) onChange(Number(v)) }}
          onBlur={() => { if (draft !== null) { set(Number(draft)); setDraft(null) } }} />
        <button type="button" onClick={() => set(value + 1)} disabled={value >= max} aria-label={`More: ${label}`}>+</button>
      </div>
    </div>
  )
}

function TwoTap({ children, armed, onConfirm, className = "btn btn--danger btn--xs btn--plain", disabled }: { children: ReactNode; armed: string; onConfirm: () => void; className?: string; disabled?: boolean }) {
  const [on, setOn] = useState(false)
  useEffect(() => { if (!on) return; const t = setTimeout(() => setOn(false), 4000); return () => clearTimeout(t) }, [on])
  return <button type="button" disabled={disabled} className={`${className}${on ? " is-armed" : ""}`} onClick={() => { if (on) { setOn(false); onConfirm() } else setOn(true) }}>{on ? armed : children}</button>
}

function TypeSelect({ types, value, onChange }: { types: FloorType[]; value: string | null; onChange: (v: string) => void }) {
  return (
    <label className="field"><span className="field__label">Who it&rsquo;s for</span>
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        <option value="">Any ticket</option>
      </select>
    </label>
  )
}

type AddKind = "table" | "rows" | "zone" | "mark"
const ADD: { k: AddKind; label: string }[] = [{ k: "table", label: "Tables" }, { k: "rows", label: "Rows" }, { k: "zone", label: "Area" }, { k: "mark", label: "Fixtures" }]

export function FloorBoard({ eventId, types, initial, initialShown, initialGuests, initialTotal, startTab }: {
  eventId: string
  types: FloorType[]
  initial: FloorPlan | null
  initialShown: boolean
  initialGuests: FloorGuest[]
  initialTotal: number
  startTab: "layout" | "seats"
}) {
  const [plan, setPlan] = useState<FloorPlan | null>(initial)
  const [saved, setSaved] = useState<FloorPlan | null>(initial)
  const [shown, setShown] = useState(initialShown)
  const [savedShown, setSavedShown] = useState(initialShown)
  const [guests, setGuests] = useState(initialGuests)
  // Every guest, including waiting ones this page hasn't loaded.
  const [total, setTotal] = useState(initialTotal)
  const [tab, setTab] = useState<"layout" | "seats">(initial ? startTab : "layout")
  const [at, setAt] = useState(0)
  const [sel, setSel] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [past, setPast] = useState<FloorPlan[]>([])
  const [add, setAdd] = useState<AddKind>("table")
  const [form, setForm] = useState({ shape: "round" as "round" | "long", seats: 10, count: 5, rows: 5, rowSeats: 12, tt: types[0]?.id ?? "" })
  const before = useRef<FloorPlan | null>(null)
  const lastRun = useRef("")

  const tones = useMemo(() => tonesFor(types), [types])
  const dirty = !!plan && (shown !== savedShown || (plan !== saved && JSON.stringify(plan) !== JSON.stringify(saved)))
  const lost = plan ? lostSeats(plan, guests).length : 0

  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])

  if (!plan) {
    return (
      <div className="card fb__start">
        <div>
          <h2 className="section-t">How will people sit?</h2>
          <p className="muted">Pick the closest one. You can move, add and remove everything after.</p>
        </div>
        <div className="fb__starters">
          {STARTERS.map((s) => {
            const p = starter(s.id, types)
            return (
              <button key={s.id} type="button" onClick={() => { setPlan(p); setAt(0); setSel(null) }}>
                <span className="fb__mini" aria-hidden="true"><FloorCanvas level={p.levels[0]} tones={tones} label="" bare /></span>
                <b>{s.name}</b><small>{s.note}</small>
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  const level = plan.levels[Math.min(at, plan.levels.length - 1)]
  const item = level.items.find((i) => i.id === sel) ?? null

  /* ---------- Changing the plan ---------- */
  // Typing a name, dragging a slider or nudging with the arrow keys counts as one step to undo.
  const change = (next: FloorPlan, run = "") => { if (!run || run !== lastRun.current) setPast((p) => [...p.slice(-39), plan]); lastRun.current = run; setPlan(next) }
  const withLevel = (fn: (l: FloorLevel) => FloorLevel): FloorPlan => ({ ...plan, levels: plan.levels.map((l) => (l.id === level.id ? fn(l) : l)) })
  const withItem = (id: string, fn: (i: FloorItem) => FloorItem) => withLevel((l) => ({ ...l, items: l.items.map((i) => (i.id === id ? keepInside(fn(i), l) : i)) }))
  const edit = (patch: Record<string, unknown>, run = "") => item && change(withItem(item.id, (i) => ({ ...i, ...patch }) as FloorItem), run && `${run}${item.id}`)
  const undo = () => { lastRun.current = ""; const last = past.at(-1); if (!last) return; setPast(past.slice(0, -1)); setPlan(last); if (sel && !findItem(last, sel)) setSel(null); if (at >= last.levels.length) setAt(0) }
  const remove = () => { if (!item) return; change(withLevel((l) => ({ ...l, items: l.items.filter((i) => i.id !== item.id) }))); setSel(null) }

  // Add things in the first free places; the room grows when they don't fit.
  function place(make: (n: number) => FloorItem, count: number, pick = count === 1) {
    if (!plan) return
    const total = plan.levels.reduce((n, l) => n + l.items.length, 0)
    if (total + count > MAX_ITEMS) return toast(`A floor plan holds up to ${MAX_ITEMS} items.`, "error")
    const first = make(0)
    const most = ROOMS[ROOMS.length - 1]
    for (let grow = 1; grow === 1 || level.w * grow <= most.w + 1; grow += 0.1) {
      const room = grow === 1 ? level : resizeLevel(level, Math.round((level.w * grow) / 10) * 10, Math.round((level.h * grow) / 10) * 10)
      const spots = freeSpots(room, first, count)
      if (!spots) continue
      const items = spots.map((p, n) => ({ ...make(n), ...p }) as FloorItem)
      change({ ...plan, levels: plan.levels.map((l) => (l.id === level.id ? { ...room, items: [...room.items, ...items] } : l)) })
      setSel(pick ? items[0].id : null)
      if (room !== level) toast("We made the room bigger so everything fits.")
      return
    }
    toast(plan.levels.length < MAX_LEVELS ? "This floor is full. Add fewer, or add another floor." : "This floor is full. Add fewer.", "error")
  }
  const tt = types.some((t) => t.id === form.tt) ? form.tt : null
  const addNow = () => {
    if (add === "table") { const n0 = nextTableNumber(plan); place((n) => ({ id: newId(), k: "table", shape: form.shape, seats: form.seats, name: String(n0 + n), x: 0, y: 0, tt }), form.count) }
    else if (add === "rows") place(() => ({ id: newId(), k: "rows", rows: form.rows, seats: form.rowSeats, name: nextBlockName(plan), x: 0, y: 0, tt }), 1)
    else if (add === "zone") place(() => ({ id: newId(), k: "zone", name: (types.find((t) => t.id === tt)?.name ?? "Standing").slice(0, NAME_MAX), w: 400, h: 160, x: 0, y: 0, tt }), 1)
  }
  function duplicate() {
    if (!item || !plan) return
    const n0 = nextTableNumber(plan)
    place(() => ({ ...item, id: newId(), name: item.k === "table" && /^\d+$/.test(item.name) ? String(n0) : item.k === "rows" ? nextBlockName(plan) : item.name }), 1)
  }
  function addFloor(copy: boolean) {
    if (!plan || plan.levels.length >= MAX_LEVELS) return
    const names = new Set(plan.levels.map((l) => l.name))
    const name = ["Balcony", "First floor", "Second floor", "Third floor", "Fourth floor", "Fifth floor"].find((n) => !names.has(n)) ?? "Floor"
    let n = nextTableNumber(plan)
    const items = copy ? level.items.map((i) => ({ ...i, id: newId(), name: i.k === "table" && /^\d+$/.test(i.name) ? String(n++) : i.name })) : []
    if (plan.levels.reduce((c, l) => c + l.items.length, 0) + items.length > MAX_ITEMS) return toast(`A floor plan holds up to ${MAX_ITEMS} items.`, "error")
    change({ ...plan, levels: [...plan.levels, { id: newId(), name, w: level.w, h: level.h, items }] })
    setAt(plan.levels.length); setSel(null)
  }

  const onItemKey = (e: KeyboardEvent, i: FloorItem) => {
    const step = e.shiftKey ? 50 : 10
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
    if (d) { e.preventDefault(); setSel(i.id); change(withItem(i.id, (x) => ({ ...x, x: x.x + d[0], y: x.y + d[1] })), `nudge${i.id}`) }
    else if ((e.key === "Delete" || e.key === "Backspace") && sel === i.id) { e.preventDefault(); remove() }
  }

  /* ---------- Saving ---------- */
  async function save(): Promise<boolean> {
    if (!plan) return false
    setBusy(true)
    const res = await saveFloorPlan(eventId, plan, shown).catch(() => ({ ok: false, message: "" }))
    setBusy(false)
    if (!res.ok) { if (!res.message) toast("That didn't save. Check your connection and try again.", "error"); return false }
    setSaved(plan); setSavedShown(shown)
    const gone = new Set(lostSeats(plan, guests).map((g) => g.id))
    if (gone.size) setGuests(guests.map((g) => (gone.has(g.id) ? { ...g, item: null, seat: null } : g)))
    return true
  }
  async function clearPlan() {
    if (saved) {
      setBusy(true)
      const res = await saveFloorPlan(eventId, null, false).catch(() => ({ ok: false }))
      setBusy(false)
      if (!res.ok) return
    }
    setPlan(null); setSaved(null); setShown(false); setSavedShown(false); setPast([]); setSel(null); setAt(0); setTab("layout")
    setGuests(guests.map((g) => ({ ...g, item: null, seat: null })))
  }
  async function goSeats() {
    if ((dirty || !saved) && !(await save())) return
    setSel(null); setTab("seats")
  }

  // Seats on the plan against tickets, per ticket type.
  const seatNotes = new Map(types.flatMap((t) => {
    const items = plan.levels.flatMap((l) => l.items).filter((i) => i.k !== "mark" && i.tt === t.id)
    const n = items.reduce((m, i) => m + seatCount(i), 0)
    return n ? [[t.id, `${n.toLocaleString("en-NG")} seats for ${t.quantity.toLocaleString("en-NG")} tickets`] as const] : []
  }))
  const room = ROOMS.findIndex((r) => r.w === level.w)
  return (
    <div className="fb">
      <div className="fb__bar">
        <div className="dpe__seg fb__tabs" role="group" aria-label="Floor plan step">
          <button type="button" aria-pressed={tab === "layout"} className={tab === "layout" ? "is-on" : ""} onClick={() => { setTab("layout"); setSel(null) }}>Layout</button>
          <button type="button" aria-pressed={tab === "seats"} className={tab === "seats" ? "is-on" : ""} onClick={goSeats} disabled={busy}>Seat guests</button>
        </div>
        {tab === "layout" && (
          <div className="fb__save">
            <span className="small muted" role="status">{busy ? "Saving…" : dirty || !saved ? "Not saved yet" : "Saved"}</span>
            <button type="button" className="btn btn--ghost btn--sm btn--plain" onClick={undo} disabled={!past.length || busy}>Undo</button>
            <button type="button" className="btn btn--primary btn--sm btn--plain" onClick={save} disabled={busy || (!dirty && !!saved)}>Save</button>
          </div>
        )}
      </div>
      {tab === "layout" && lost > 0 && <div className="alert alert--warn" role="status"><Icon name="warning" /><span>{lost === 1 ? "1 seated guest loses" : `${lost} seated guests lose`} their seat when you save, because you removed it. Undo to keep it.</span></div>}

      {tab === "seats" ? (
        <SeatGuests eventId={eventId} plan={plan} types={types} guests={guests} setGuests={setGuests} total={total} setTotal={setTotal} at={Math.min(at, plan.levels.length - 1)} setAt={setAt} shown={savedShown} />
      ) : (
        <div className="fb__grid">
          <div className="fb__main">
            <div className="fb__floors">
              <FloorTabs plan={plan} at={Math.min(at, plan.levels.length - 1)} onPick={(n) => { setAt(n); setSel(null) }} />
              {plan.levels.length < MAX_LEVELS && <button type="button" className="fb__link" onClick={() => addFloor(false)}><Icon name="add-circle" size={18} />Add floor</button>}
            </div>
            <FloorCanvas key={level.id} level={level} tones={tones} label={`${level.name}, floor plan editor`} grid selected={sel} onSelect={setSel} onItemKey={onItemKey}
              onDragStart={() => { before.current = plan; lastRun.current = "" }}
              onDragEnd={() => { const b = before.current; if (b) setPast((p) => [...p.slice(-39), b]); before.current = null }}
              onMove={(id, x, y) => setPlan(withItem(id, (i) => ({ ...i, x, y })))}
              onResize={(id, w, h) => setPlan(withItem(id, (i) => {
                // The top-left corner stays put.
                if (i.k !== "zone" && i.k !== "mark") return i
                const left = i.x - i.w / 2, top = i.y - i.h / 2
                const nw = Math.min(level.w - left, Math.max(60, w)), nh = Math.min(level.h - top, Math.max(30, h))
                return { ...i, w: nw, h: nh, x: left + nw / 2, y: top + nh / 2 }
              }))}
              foot={<p className="small muted fb__hint">{item ? "Drag to move it." : "Tap a table to change it or move it."} {planSeats(plan).toLocaleString("en-NG")} seats on this plan.</p>} />
            <FloorLegend plan={plan} types={types} notes={seatNotes} />
          </div>

          <div className="fb__side">
            {item ? (
              <section className="card fb__panel" aria-label={`Change ${itemTitle(item)}`}>
                <header className="card__head"><h2 className="card__title">{itemTitle(item)}</h2><button type="button" className="fb__link" onClick={() => setSel(null)}>Done</button></header>
                <label className="field"><span className="field__label">{item.k === "table" ? "Table number or name" : "Name"}</span>
                  <input key={item.id} defaultValue={item.name} maxLength={NAME_MAX} autoComplete="off" onChange={(e) => edit({ name: e.target.value.replace(/\s+/g, " ").trim() }, "name")} />
                </label>
                {item.k === "table" && (
                  <>
                    <div className="dpe__seg" role="group" aria-label="Table shape">
                      <button type="button" aria-pressed={item.shape === "round"} className={item.shape === "round" ? "is-on" : ""} onClick={() => edit({ shape: "round" })}>Round</button>
                      <button type="button" aria-pressed={item.shape === "long"} className={item.shape === "long" ? "is-on" : ""} onClick={() => edit({ shape: "long" })}>Long</button>
                    </div>
                    <Stepper label="Seats" value={item.seats} min={1} max={MAX_TABLE} onChange={(v) => edit({ seats: v })} />
                  </>
                )}
                {item.k === "rows" && (
                  <>
                    <Stepper label="Rows" value={item.rows} min={1} max={MAX_ROWS} onChange={(v) => edit({ rows: v })} />
                    <Stepper label="Seats in a row" value={item.seats} min={1} max={MAX_ROW_SEATS} onChange={(v) => edit({ seats: v })} />
                  </>
                )}
                {(item.k === "zone" || item.k === "mark") && (
                  <>
                    <label className="dpe__range"><span>Width</span><input type="range" min={60} max={level.w} step={10} value={item.w} onChange={(e) => edit({ w: Number(e.target.value) }, "w")} /></label>
                    <label className="dpe__range"><span>Height</span><input type="range" min={30} max={level.h} step={10} value={item.h} onChange={(e) => edit({ h: Number(e.target.value) }, "h")} /></label>
                  </>
                )}
                {item.k !== "mark" && <TypeSelect types={types} value={types.some((t) => t.id === item.tt) ? item.tt : null} onChange={(v) => edit({ tt: v || null })} />}
                <div className="fb__btns">
                  <button type="button" className="btn btn--ghost btn--xs btn--plain" onClick={duplicate}>Duplicate</button>
                  {((item.k === "table" && item.shape === "long") || item.k === "rows") && <button type="button" className="btn btn--ghost btn--xs btn--plain" onClick={() => edit({ turn: !item.turn })}>Turn</button>}
                  <button type="button" className="btn btn--danger btn--xs btn--plain" onClick={remove}>Remove</button>
                </div>
              </section>
            ) : (
              <>
                <section className="card fb__panel" aria-label="Add to the plan">
                  <h2 className="card__title"><Icon name="add-circle" />Add</h2>
                  <div className="fb__kinds" role="group" aria-label="What to add">
                    {ADD.map((a) => <button key={a.k} type="button" aria-pressed={add === a.k} className={add === a.k ? "is-on" : ""} onClick={() => setAdd(a.k)}>{a.label}</button>)}
                  </div>
                  {add === "table" && (
                    <>
                      <div className="dpe__seg" role="group" aria-label="Table shape">
                        <button type="button" aria-pressed={form.shape === "round"} className={form.shape === "round" ? "is-on" : ""} onClick={() => setForm({ ...form, shape: "round" })}>Round</button>
                        <button type="button" aria-pressed={form.shape === "long"} className={form.shape === "long" ? "is-on" : ""} onClick={() => setForm({ ...form, shape: "long" })}>Long</button>
                      </div>
                      <Stepper label="Tables" value={form.count} min={1} max={100} onChange={(v) => setForm({ ...form, count: v })} />
                      <Stepper label="Seats at each" value={form.seats} min={1} max={MAX_TABLE} onChange={(v) => setForm({ ...form, seats: v })} />
                    </>
                  )}
                  {add === "rows" && (
                    <>
                      <Stepper label="Rows" value={form.rows} min={1} max={MAX_ROWS} onChange={(v) => setForm({ ...form, rows: v })} />
                      <Stepper label="Seats in a row" value={form.rowSeats} min={1} max={MAX_ROW_SEATS} onChange={(v) => setForm({ ...form, rowSeats: v })} />
                    </>
                  )}
                  {add === "zone" && <p className="small muted">An open area without seats, like standing room. Drag its corner to size it.</p>}
                  {add === "mark" ? (
                    <div className="fb__marks">
                      {MARKS.map((m) => <button key={m.mark} type="button" onClick={() => place(() => ({ id: newId(), k: "mark", mark: m.mark, name: m.name, w: m.w, h: m.h, x: 0, y: 0 }), 1)}>{m.name}</button>)}
                    </div>
                  ) : (
                    <>
                      <TypeSelect types={types} value={tt} onChange={(v) => setForm({ ...form, tt: v })} />
                      <button type="button" className="btn btn--primary btn--sm btn--plain btn--block" onClick={addNow}>{add === "table" ? (form.count === 1 ? "Add table" : `Add ${form.count} tables`) : add === "rows" ? "Add rows" : "Add area"}</button>
                    </>
                  )}
                </section>
                <section className="card fb__panel" aria-label="This floor">
                  <h2 className="card__title"><Icon name="map" />This floor</h2>
                  <label className="field"><span className="field__label">Name</span>
                    <input key={level.id} defaultValue={level.name} maxLength={NAME_MAX} autoComplete="off" onChange={(e) => { const v = e.target.value.replace(/\s+/g, " ").trim(); if (v) change(withLevel((l) => ({ ...l, name: v })), `floor${level.id}`) }} />
                  </label>
                  <label className="field"><span className="field__label">Room size</span>
                    <select value={room < 0 ? "" : room} onChange={(e) => { const r = ROOMS[Number(e.target.value)]; if (r) change(withLevel((l) => resizeLevel(l, r.w, r.h))) }}>
                      {room < 0 && <option value="">Custom</option>}
                      {ROOMS.map((r, n) => <option key={r.label} value={n}>{r.label}</option>)}
                    </select>
                  </label>
                  <div className="fb__btns">
                    {plan.levels.length < MAX_LEVELS && level.items.length > 0 && <button type="button" className="btn btn--ghost btn--xs btn--plain" onClick={() => addFloor(true)}>Copy to a new floor</button>}
                    {plan.levels.length > 1 && <TwoTap armed="Tap again to remove" onConfirm={() => { change({ ...plan, levels: plan.levels.filter((l) => l.id !== level.id) }); setAt(0); setSel(null) }}>Remove floor</TwoTap>}
                  </div>
                </section>
              </>
            )}
            <section className="card fb__panel">
              <label className="fb__switch">
                <span><b>Show to guests</b><small>The plan on your event page, and each guest&rsquo;s seat on their ticket.</small></span>
                <input type="checkbox" role="switch" checked={shown} onChange={(e) => setShown(e.target.checked)} />
              </label>
              {saved && !dirty ? <FloorPrint eventId={eventId} seats={planSeats(plan) > 0} /> : <p className="small muted">Save the plan to print it or download it as a PDF.</p>}
              <TwoTap armed="Tap again to delete the plan" disabled={busy} onConfirm={clearPlan}>Start over</TwoTap>
            </section>
          </div>
        </div>
      )}
    </div>
  )
}
