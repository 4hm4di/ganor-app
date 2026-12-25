import "server-only"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib"
import fontkit from "@pdf-lib/fontkit"
import { A4, fit, fontDir, INDIGO, INK, LINE, lockup, MUTED, WHITE } from "./guestPdf"
import { isSeated, itemSize, itemTitle, longBody, planSeats, roundRadius, rowLetter, seatCount, seatRadius, seatSpots, takenSeats, type FloorGuest, type FloorItem, type FloorPlan } from "./floor"

// Same six ticket colours as the board (--fp-0 to --fp-5).
const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255)
const TONES = ["#3730B8", "#E08A00", "#1C7A45", "#D1407A", "#1593B5", "#8A5A2B"].map(hex)
const NEUTRAL = hex("#6F6C80")
const tint = (c: RGB, k: number) => rgb(1 - (1 - c.red) * k, 1 - (1 - c.green) * k, 1 - (1 - c.blue) * k)

const W = A4.h, H = A4.w, M = 32 // A4 landscape

export type FloorPdfInput = {
  event: { title: string; when: string; venue: string }
  plan: FloorPlan
  types: { id: string; name: string }[]
  // Left out: the empty plan. Given: taken seats are filled in, and a list of who sits where follows.
  guests?: FloorGuest[]
  // Every guest, when more are waiting than the list holds.
  total?: number
}

// One landscape A4 page per floor, drawn from the same shapes as the board, then the seating list.
export async function buildFloorPdf({ event, plan, types, guests, total = 0 }: FloorPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const [reg, semi, display] = await Promise.all(["Inter-Regular.ttf", "Inter-SemiBold.ttf", "GanorSora-ExtraBold.ttf"].map((f) => readFile(path.join(fontDir, f))))
  const fReg = await doc.embedFont(reg!, { subset: true, features: { calt: false, kern: false } })
  const fSemi = await doc.embedFont(semi!, { subset: true, features: { calt: false, kern: false } })
  const fDisp = await doc.embedFont(display!, { subset: true })
  doc.setTitle(`Floor plan · ${event.title}`)
  doc.setAuthor("Ganor")
  doc.setCreator("Ganor · ganor.ng")

  const tone = new Map(types.map((t, n) => [t.id, TONES[n % 6]!]))
  const colour = (i: FloorItem) => (i.k !== "mark" && i.tt && tone.get(i.tt)) || NEUTRAL
  const taken = guests ? takenSeats(guests) : null
  const pages: PDFPage[] = []

  const newPage = (heading: string) => {
    const page = doc.addPage([W, H])
    pages.push(page)
    lockup(page, M, H - 26, 16, INDIGO)
    page.drawText(fit(event.title, fDisp, 18, W - M * 2 - 220), { x: M, y: H - 66, size: 18, font: fDisp, color: INK })
    page.drawText(fit(`${event.when} · ${event.venue}`, fReg, 9.5, W - M * 2 - 220), { x: M, y: H - 81, size: 9.5, font: fReg, color: MUTED })
    const t = fit(heading, fSemi, 13, 210)
    page.drawText(t, { x: W - M - fSemi.widthOfTextAtSize(t, 13), y: H - 66, size: 13, font: fSemi, color: INK })
    page.drawLine({ start: { x: M, y: H - 92 }, end: { x: W - M, y: H - 92 }, thickness: 0.6, color: LINE })
    return page
  }

  for (const level of plan.levels) {
    const page = newPage(plan.levels.length > 1 ? level.name : "Floor plan")
    const top = H - 104, bottom = 62
    const s = Math.min((W - M * 2) / level.w, (top - bottom) / level.h)
    const ox = (W - level.w * s) / 2, oy = top - (top - bottom - level.h * s) / 2
    const X = (x: number) => ox + x * s, Y = (y: number) => oy - y * s
    // Rounded rectangle around a centre, in floor units.
    const box = (cx: number, cy: number, w: number, h: number, r: number, fill: RGB | undefined, line?: RGB, dash?: number[], thick = 1) => {
      const a = w * s, b = h * s, q = Math.min(r * s, a / 2, b / 2)
      page.drawSvgPath(`M ${q} 0 H ${a - q} Q ${a} 0 ${a} ${q} V ${b - q} Q ${a} ${b} ${a - q} ${b} H ${q} Q 0 ${b} 0 ${b - q} V ${q} Q 0 0 ${q} 0 Z`,
        { x: X(cx - w / 2), y: Y(cy - h / 2), color: fill, borderColor: line, borderWidth: line ? thick : 0, ...(dash ? { borderDashArray: dash } : {}) })
    }
    const label = (text: string, cx: number, cy: number, max: number, size: number, color: RGB, font: PDFFont = fSemi) => {
      if (!text) return
      const w1 = font.widthOfTextAtSize(text, 1)
      const z = Math.min(size, (max * s) / w1)
      if (z < 2.5) return
      page.drawText(text, { x: X(cx) - (w1 * z) / 2, y: Y(cy) - z * 0.36, size: z, font, color })
    }
    box(level.w / 2, level.h / 2, level.w, level.h, 14, hex("#FCFBF8"), LINE, undefined, 0.8)
    for (const i of [...level.items.filter((x) => x.k === "zone"), ...level.items.filter((x) => x.k !== "zone")]) {
      const c = colour(i), z = itemSize(i)
      if (i.k === "zone") {
        box(i.x, i.y, i.w, i.h, 16, tint(c, 0.12), c, [5, 4])
        label(i.name, i.x, i.y, i.w - 20, Math.min(16, i.h * s * 0.5), INK)
        continue
      }
      if (i.k === "mark") {
        const stage = i.mark === "stage"
        box(i.x, i.y, i.w, i.h, 10, stage ? INK : hex("#E6E4EA"))
        label(i.name, i.x, i.y, i.w - 12, Math.min(13, i.h * s * 0.6), stage ? WHITE : INK)
        continue
      }
      if (i.k === "rows") {
        box(i.x, i.y, z.w, z.h, 12, tint(c, 0.05), tint(c, 0.5), undefined, 0.7)
        label(i.name, i.x, i.y - z.h / 2 - 14, z.w, 11, INK)
      } else if (i.shape === "round") page.drawCircle({ x: X(i.x), y: Y(i.y), size: (roundRadius(i.seats) - 13) * s, color: tint(c, 0.14), borderColor: c, borderWidth: 0.9 })
      else { const b = longBody(i.seats); box(i.x, i.y, i.turn ? b.h : b.w, i.turn ? b.w : b.h, 9, tint(c, 0.14), c, undefined, 0.9) }
      const spots = seatSpots(i), used = taken?.get(i.id)
      spots.forEach((p, n) => page.drawCircle({ x: X(i.x + p.x), y: Y(i.y + p.y), size: seatRadius * s, color: used?.has(n + 1) ? c : WHITE, borderColor: c, borderWidth: Math.min(0.8, 2 * s) }))
      if (i.k === "rows") for (let r = 0; r < i.rows; r++) { const p = spots[r * i.seats]!; label(rowLetter(r), i.x + (i.turn ? p.x : p.x - 21), i.y + (i.turn ? p.y - 21 : p.y), 20, 14 * s, MUTED) }
      else label(i.name, i.x, i.y, i.shape === "round" ? (roundRadius(i.seats) - 13) * 1.7 : (i.turn ? 30 : longBody(i.seats).w - 6), Math.min(15, 26 * s), INK)
    }
    // Key: ticket colours and seat counts for this floor.
    let x = M
    const seats = level.items.reduce((n, i) => n + seatCount(i), 0)
    for (const t of types) {
      if (!level.items.some((i) => i.k !== "mark" && i.tt === t.id)) continue
      const n = level.items.reduce((m, i) => m + (i.k !== "mark" && i.tt === t.id ? seatCount(i) : 0), 0)
      const text = fit(n ? `${t.name} (${n} seats)` : t.name, fSemi, 9.5, 180)
      if (x + 14 + fSemi.widthOfTextAtSize(text, 9.5) > W - M - 130) break
      page.drawCircle({ x: x + 4, y: 47, size: 4, color: tone.get(t.id)! })
      page.drawText(text, { x: x + 13, y: 43.5, size: 9.5, font: fSemi, color: INK })
      x += 13 + fSemi.widthOfTextAtSize(text, 9.5) + 18
    }
    if (seats) {
      const text = `${seats.toLocaleString("en-NG")} seats${taken ? ", filled = taken" : ""}`
      page.drawText(text, { x: W - M - fReg.widthOfTextAtSize(text, 9.5), y: 43.5, size: 9.5, font: fReg, color: MUTED })
    }
  }

  // Who sits where, three columns, one block per table or section.
  if (guests && taken) {
    const typeName = new Map(types.map((t) => [t.id, t.name]))
    const cw = (W - M * 2 - 40) / 3, floorY = 46
    let page = newPage("Seating list"), col = 0, y = H - 110
    const next = (need: number) => {
      if (y - need >= floorY) return
      col++; y = H - 110
      if (col === 3) { page = newPage("Seating list"); col = 0 }
    }
    const line = (left: string, name: string, bold = false, right = "") => {
      const x = M + col * (cw + 20), font = bold ? fSemi : fReg, size = bold ? 10.5 : 9.5
      if (left) page.drawText(left, { x, y, size: 9.5, font: fSemi, color: MUTED })
      const inset = left ? 30 : 0, rw = right ? fReg.widthOfTextAtSize(right, 8.5) + 8 : 0
      page.drawText(fit(name, font, size, cw - inset - rw), { x: x + inset, y, size, font, color: INK })
      if (right) page.drawText(right, { x: x + cw - rw + 8, y, size: 8.5, font: fReg, color: MUTED })
      y -= 14
    }
    for (const level of plan.levels) for (const i of level.items) {
      const here = taken.get(i.id)
      if (!isSeated(i) || !here?.size) continue
      const head = () => {
        line("", `${plan.levels.length > 1 ? `${level.name} · ` : ""}${itemTitle(i)}`, true, `${here.size} of ${seatCount(i)}`)
        const x = M + col * (cw + 20)
        page.drawLine({ start: { x, y: y + 9 }, end: { x: x + cw, y: y + 9 }, thickness: 0.5, color: LINE })
        y -= 3
      }
      next(46); head()
      for (const [seat, g] of [...here.entries()].sort((a, b) => a[0] - b[0])) {
        const was = col, p0 = page
        next(14)
        if (was !== col || p0 !== page) head()
        line(i.k === "rows" ? `${rowLetter(Math.floor((seat - 1) / i.seats))}${((seat - 1) % i.seats) + 1}` : String(seat), g.name, false, i.tt && g.tt !== i.tt ? fit(typeName.get(g.tt) ?? "", fReg, 8.5, 70) : "")
      }
      y -= 10
    }
    const wait = guests.filter((g) => !g.item).slice(0, 3000)
    const waiting = Math.max(wait.length, total - guests.filter((g) => g.item).length)
    if (!taken.size) line("", "No one has a seat yet.")
    if (planSeats(plan) && wait.length) {
      next(46); line("", "Not seated yet", true, waiting.toLocaleString("en-NG")); y -= 3
      for (const g of wait) { next(14); line("", g.name, false, fit(typeName.get(g.tt) ?? "", fReg, 8.5, 70)) }
      if (waiting > wait.length) { next(14); line("", `and ${(waiting - wait.length).toLocaleString("en-NG")} more. See the guest list spreadsheet.`) }
    }
  }

  pages.forEach((p, n) => {
    p.drawText(`Ganor · ganor.ng${guests ? " · Guest names are private. For the event team only." : ""}`, { x: M, y: 20, size: 7.5, font: fReg, color: MUTED })
    const t = `Page ${n + 1} of ${pages.length}`
    p.drawText(t, { x: W - M - fReg.widthOfTextAtSize(t, 7.5), y: 20, size: 7.5, font: fReg, color: MUTED })
  })
  return doc.save()
}
