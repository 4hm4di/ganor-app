"use client"

import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react"
import { findGuests, loadSeating, seatGuests } from "../../../actions"
import { FloorCanvas, tonesFor } from "@/components/FloorCanvas"
import { FloorLegend, FloorPrint, FloorTabs } from "@/components/FloorMap"
import { Icon } from "@/components/Icon"
import { toast } from "@/lib/toast"
import { autoSeat, findItem, firstFree, isSeated, itemTitle, placeName, planSeats, seatCount, seatName, takenSeats, type FloorGuest, type FloorPlan, type FloorType, type SeatMove } from "@/lib/floor"

const LIST = 60
// Seat changes go to the database in groups of this size.
const GROUP = 3000

// Seat guests by hand (pick a guest, then a table, or the other way round) or all at once.
export function SeatGuests({ eventId, plan, types, guests, setGuests, total, setTotal, at, setAt, shown }: {
  eventId: string
  plan: FloorPlan
  types: FloorType[]
  guests: FloorGuest[]
  setGuests: Dispatch<SetStateAction<FloorGuest[]>>
  total: number
  setTotal: Dispatch<SetStateAction<number>>
  at: number
  setAt: (n: number) => void
  shown: boolean
}) {
  const [sel, setSel] = useState<string | null>(null)
  // The guest waiting for a table, and (when moving someone into a chosen chair) the chair.
  const [who, setWho] = useState<string | null>(null)
  const [q, setQ] = useState("")
  const [list, setList] = useState<"wait" | "all">("wait")
  const [busy, setBusy] = useState(false)
  const [armed, setArmed] = useState(false)
  const tones = useMemo(() => tonesFor(types), [types])
  const taken = useMemo(() => takenSeats(guests), [guests])
  const typeName = useMemo(() => new Map(types.map((t) => [t.id, t.name])), [types])

  const seats = planSeats(plan)
  const seated = guests.filter((g) => g.item).length
  const waiting = Math.max(0, total - seated)
  const partial = guests.length < total
  const found = sel ? findItem(plan, sel) : null
  const table = found && isSeated(found.item) ? found.item : null
  const chairs = table ? taken.get(table.id) : undefined
  const guest = who ? guests.find((g) => g.id === who) ?? null : null

  // Show the change straight away; put it back if it doesn't save.
  async function apply(moves: SeatMove[], okText?: string, base = guests) {
    if (!moves.length || busy) return false
    const by = new Map(moves.map((m) => [m.t, m]))
    const old = new Map(base.filter((g) => by.has(g.id)).map((g) => [g.id, g]))
    setGuests((gs) => gs.map((g) => { const m = by.get(g.id); return m ? { ...g, item: m.i, seat: m.s } : g }))
    setBusy(true)
    for (let n = 0; n < moves.length; n += GROUP) {
      const res = await seatGuests(eventId, moves.slice(n, n + GROUP)).catch(() => ({ ok: false, message: "That didn't save. Check your connection and try again." }))
      if (res.ok) continue
      // Groups already saved stay; the rest go back.
      const undo = new Set(moves.slice(n).map((m) => m.t))
      setGuests((gs) => gs.map((g) => (undo.has(g.id) ? old.get(g.id) ?? g : g)))
      setBusy(false)
      toast(res.message ?? "That didn't save.", "error")
      return false
    }
    setBusy(false)
    if (okText) toast(okText)
    return true
  }
  function put(g: FloorGuest, itemId: string, seat?: number) {
    const f = findItem(plan, itemId)
    if (!f) return
    const s = seat ?? firstFree(f.item, taken.get(itemId))
    if (!s) return toast(`${itemTitle(f.item)} is full.`, "error")
    setWho(null)
    void apply([{ t: g.id, i: itemId, s }], `${g.name}: ${placeName(plan, itemId, s)}`)
  }
  function pickTable(id: string | null) {
    if (id && guest) { setSel(id); put(guest, id); return }
    setSel(id); setArmed(false)
  }
  function pickGuest(g: FloorGuest) {
    // With a table open, a waiting guest goes straight to its next free chair.
    if (table && !g.item) return put(g, table.id)
    if (g.item) {
      const f = findItem(plan, g.item)
      if (f) { setAt(plan.levels.indexOf(f.level)); setSel(g.item); setWho(null) }
      return
    }
    setWho(who === g.id ? null : g.id)
  }
  // At a very big event only some of the waiting guests are loaded, so it seats those, loads more, and goes on until the seats or the guests run out.
  async function everyone() {
    let now = guests, all = total, done = 0
    for (;;) {
      const { moves } = autoSeat(plan, now)
      if (!moves.length) break
      if (!(await apply(moves, undefined, now))) return
      done += moves.length
      if (now.length >= all) break
      setBusy(true)
      const more = await loadSeating(eventId).catch(() => null)
      setBusy(false)
      if (!more) break
      now = more.guests; all = more.total
      setGuests(now); setTotal(all)
    }
    if (!done) return toast(waiting ? "No free seats match the guests who are waiting." : "Everyone has a seat.", waiting ? "error" : "ok")
    const left = Math.max(0, waiting - done), n = (x: number) => x.toLocaleString("en-NG")
    toast(left ? `${n(done)} seated. ${n(left)} still need a seat: add tables, or open some to any ticket.` : `${n(done)} ${done === 1 ? "guest" : "guests"} seated.`)
  }

  const term = q.trim().toLowerCase()
  // Names that aren't loaded yet are looked up in the database a moment after typing stops.
  useEffect(() => {
    if (!partial || term.length < 2) return
    const t = setTimeout(() => {
      findGuests(eventId, term).then((found) => setGuests((gs) => {
        const have = new Set(gs.map((g) => g.id)), add = found.filter((g) => !have.has(g.id))
        return add.length ? [...gs, ...add] : gs
      })).catch(() => {})
    }, 300)
    return () => clearTimeout(t)
  }, [term, partial, eventId, setGuests])
  const rows = guests.filter((g) => (term ? g.name.toLowerCase().includes(term) : list === "all" || !g.item))
  const more = (term ? rows.length : list === "all" ? total : waiting) - Math.min(LIST, rows.length)
  const level = plan.levels[at] ?? plan.levels[0]

  if (!seats) return <div className="card"><p className="muted">This plan has no seats yet. Add tables or rows in Layout first. Guests with open areas don&rsquo;t need seats.</p></div>

  return (
    <div className="fb__grid">
      <div className="fb__main">
        <div className="fb__floors"><FloorTabs plan={plan} at={at} onPick={(n) => { setAt(n); setSel(null) }} /></div>
        {guest && <div className="fb__picking" role="status"><span>Tap a table for <b>{guest.name}</b></span><button type="button" className="fb__link" onClick={() => setWho(null)}>Cancel</button></div>}
        <FloorCanvas key={level.id} level={level} tones={tones} label={`${level.name}, seating`} selected={sel} onSelect={pickTable} canPick={isSeated} taken={taken}
          foot={<p className="small muted fb__hint">Filled chairs are taken. {shown ? "Guests see their seat on their ticket." : "Guests don\u2019t see seats yet: turn on Show to guests in Layout."}</p>} />
        <FloorLegend plan={plan} types={types} />
      </div>
      <div className="fb__side">
        {table ? (
          <section className="card fb__panel" aria-label={itemTitle(table)}>
            <header className="card__head">
              <h2 className="card__title">{itemTitle(table)}</h2>
              <button type="button" className="fb__link" onClick={() => setSel(null)}>Done</button>
            </header>
            <p className="small muted">{chairs?.size ?? 0} of {seatCount(table)} seats taken{table.tt && typeName.get(table.tt) ? ` · for ${typeName.get(table.tt)}` : ""}</p>
            {chairs && chairs.size > 0 ? (
              <ul className="fb__chairs">
                {[...chairs.entries()].sort((a, b) => a[0] - b[0]).map(([s, g]) => (
                  <li key={g.id}>
                    <span><b>{g.name}</b><small>{seatName(table, s)}{g.tt !== table.tt && typeName.get(g.tt) ? ` · ${typeName.get(g.tt)}` : ""}</small></span>
                    <button type="button" className="fb__link" disabled={busy} onClick={() => setWho(g.id)}>Move</button>
                    <button type="button" className="fb__link fb__link--bad" disabled={busy} onClick={() => apply([{ t: g.id, i: null, s: null }])} aria-label={`Take ${g.name} off this table`}>Remove</button>
                  </li>
                ))}
              </ul>
            ) : <p className="small muted">No one here yet. Tap a guest below to seat them.</p>}
          </section>
        ) : (
          <section className="card fb__panel">
            <p className="fb__count"><b>{seated.toLocaleString("en-NG")}</b> of {total.toLocaleString("en-NG")} guests seated<small>{seats.toLocaleString("en-NG")} seats on the plan</small></p>
            <div className="meter"><i style={{ transform: `scaleX(${total ? seated / total : 0})` }} /></div>
            <button type="button" className="btn btn--primary btn--sm btn--plain btn--block" onClick={everyone} disabled={busy || !waiting}>{waiting ? "Seat everyone who\u2019s waiting" : "Everyone has a seat"}</button>
            <p className="small muted">Fills tables kept for each ticket type first, and keeps people on one order together.</p>
            {seated > 0 && (
              <button type="button" className={`btn btn--danger btn--xs btn--plain${armed ? " is-armed" : ""}`} style={{ justifySelf: "start" }} disabled={busy}
                onClick={() => { if (!armed) { setArmed(true); setTimeout(() => setArmed(false), 4000); return } setArmed(false); void apply(guests.filter((g) => g.item).map((g) => ({ t: g.id, i: null, s: null })), "All seats cleared.") }}>
                {armed ? "Tap again to clear all" : "Clear all seats"}
              </button>
            )}
            <FloorPrint eventId={eventId} seats />
          </section>
        )}
        <section className="card fb__panel" aria-label="Guests">
          <label className="field"><span className="field__label">Find a guest</span>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Guest name" autoComplete="off" enterKeyHint="search" />
          </label>
          {!term && (
            <div className="dpe__seg" role="group" aria-label="Which guests">
              <button type="button" aria-pressed={list === "wait"} className={list === "wait" ? "is-on" : ""} onClick={() => setList("wait")}>Waiting ({waiting.toLocaleString("en-NG")})</button>
              <button type="button" aria-pressed={list === "all"} className={list === "all" ? "is-on" : ""} onClick={() => setList("all")}>All ({total.toLocaleString("en-NG")})</button>
            </div>
          )}
          {rows.length ? (
            <ul className="fb__guests">
              {rows.slice(0, LIST).map((g) => (
                <li key={g.id}>
                  <button type="button" aria-pressed={who === g.id} className={who === g.id ? "is-on" : ""} onClick={() => pickGuest(g)} disabled={busy}>
                    <i data-tone={tones.get(g.tt)} aria-hidden="true" />
                    <span><b>{g.name}</b><small>{g.item ? placeName(plan, g.item, g.seat) : typeName.get(g.tt) ?? "Ticket"}</small></span>
                    {!g.item && <em>{table ? "Seat here" : who === g.id ? "Tap a table" : "Seat"}</em>}
                  </button>
                </li>
              ))}
              {more > 0 && <li className="small muted">+ {more.toLocaleString("en-NG")} more. {term ? "Type more of the name to narrow it down." : "Search by name to find them."}</li>}
            </ul>
          ) : <p className="card__empty"><Icon name="users" size={18} /> {term ? "No guest with that name." : guests.length ? "Everyone has a seat." : "No guests yet. They show up here as they get tickets."}</p>}
        </section>
      </div>
    </div>
  )
}
