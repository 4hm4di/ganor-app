import "server-only"
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib"
import fontkit from "@pdf-lib/fontkit"
import { LOCKUP_H, LOCKUP_SYMBOL, LOCKUP_SYMBOL_SCALE, LOCKUP_SYMBOL_X, LOCKUP_TOP, LOCKUP_WORDMARK } from "./pdf-brand"

export type Guest = { name: string; ticketType: string; code: string; checkedInAt: string | null; order: string; seat?: string; phone?: string; email?: string | null; answers?: Record<string, string> }
export type GuestListInput = {
  event: { title: string; date: string; time: string; venue: string; city: string }
  host: string
  guests: Guest[]
  generatedAt: string
  formatTime: (iso: string) => string
}

export const INDIGO = rgb(0x37 / 255, 0x30 / 255, 0xb8 / 255)
export const INK = rgb(0x15 / 255, 0x13 / 255, 0x2a / 255)
export const MUTED = rgb(0x5b / 255, 0x58 / 255, 0x70 / 255)
export const SAND = rgb(0xf6 / 255, 0xf1 / 255, 0xe7 / 255)
export const LINE = rgb(0xe3 / 255, 0xdd / 255, 0xd0 / 255)
export const MARIGOLD = rgb(0xff / 255, 0xb2 / 255, 0x1e / 255)
const GREEN = rgb(0x1c / 255, 0x7a / 255, 0x45 / 255)
export const WHITE = rgb(1, 1, 1)

export const A4 = { w: 595.28, h: 841.89 }
const M = 40 // page margin

// The fonts travel inside the code (tools/pdf-fonts.mjs), because not every host has files to read.
export async function pdfFonts() {
  const f = await import("./pdfFonts.generated")
  return [f.interRegular, f.interSemiBold, f.soraExtraBold].map((s) => new Uint8Array(Buffer.from(s, "base64"))) as [Uint8Array, Uint8Array, Uint8Array]
}

// Draw the Ganor lockup with its top-left corner at (x, top), `height` points tall.
export function lockup(page: PDFPage, x: number, top: number, height: number, color = INDIGO) {
  const s = height / LOCKUP_H
  // drawSvgPath puts the path's (0,0) at (x, y) with SVG y pointing down
  page.drawSvgPath(LOCKUP_SYMBOL, { x, y: top, scale: LOCKUP_SYMBOL_SCALE * s, color })
  page.drawSvgPath(LOCKUP_WORDMARK, { x: x + LOCKUP_SYMBOL_X * s, y: top - LOCKUP_TOP * s, scale: s, color })
}

export function fit(text: string, font: PDFFont, size: number, max: number) {
  if (font.widthOfTextAtSize(text, size) <= max) return text
  let t = text
  while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, size) > max) t = t.slice(0, -1)
  return `${t.trimEnd()}…`
}

// Shaping text is the slow part of a long list. This remembers text that repeats ("Regular", "Not yet") and
// adds up letter widths instead of laying out every cell just to see that it fits.
function quick(font: PDFFont) {
  const done = new Map<string, ReturnType<PDFFont["encodeText"]>>(), letters = new Map<string, number>()
  const encode = font.encodeText.bind(font)
  font.encodeText = (t) => { let v = done.get(t); if (!v) { v = encode(t); if (done.size < 500) done.set(t, v) } return v }
  return (t: string) => { let n = 0; for (const c of t) { let w = letters.get(c); if (w === undefined) letters.set(c, (w = font.widthOfTextAtSize(c, 1000) / 1000)); n += w } return n }
}

// A4 guest list in Ganor branding: indigo header with the logo, event summary, a striped
// table that continues across pages, and a footer with page numbers.
export async function buildGuestPdf(input: GuestListInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const [reg, semi, display] = await pdfFonts()
  // Contextual shapes and kerning pairs cost most of the time on a long list, and PDF text here doesn't use the pairs.
  const features = { calt: false, kern: false }
  const fReg = await doc.embedFont(reg, { subset: true, features })
  const fSemi = await doc.embedFont(semi, { subset: true, features })
  const fDisp = await doc.embedFont(display, { subset: true })
  doc.setTitle(`Guest list · ${input.event.title}`)
  doc.setAuthor("Ganor")
  doc.setCreator("Ganor · ganor.ng")
  doc.setProducer("Ganor")

  const total = input.guests.length
  const inCount = input.guests.filter((g) => g.checkedInAt).length
  const byType = new Map<string, number>()
  input.guests.forEach((g) => byType.set(g.ticketType, (byType.get(g.ticketType) ?? 0) + 1))

  // The seat column only shows when the event has a floor plan with people seated.
  const seated = input.guests.some((g) => g.seat)
  const widths = seated ? [24, 108, 62, 124, 110] : [28, 158, 100, 0, 118]
  const cols = [
    { key: "#", w: widths[0]! },
    { key: "Guest", w: widths[1]! },
    { key: "Ticket", w: widths[2]! },
    ...(seated ? [{ key: "Seat", w: widths[3]! }] : []),
    { key: "Code", w: widths[4]! },
    { key: "Checked in", w: A4.w - 2 * M - widths.reduce((n, w) => n + w, 0) },
  ]
  const rowH = 24

  const pages: PDFPage[] = []
  const newPage = (first: boolean) => {
    const page = doc.addPage([A4.w, A4.h])
    pages.push(page)
    let y = A4.h
    if (first) {
      // Header band
      page.drawRectangle({ x: 0, y: A4.h - 96, width: A4.w, height: 96, color: INDIGO })
      lockup(page, M, A4.h - 34, 28, WHITE)
      const label = "GUEST LIST"
      page.drawText(label, { x: A4.w - M - fSemi.widthOfTextAtSize(label, 9) - 0, y: A4.h - 52, size: 9, font: fSemi, color: MARIGOLD, characterSpacing: 1.2 } as never)
      y = A4.h - 96 - 34
      page.drawText(fit(input.event.title, fDisp, 24, A4.w - 2 * M), { x: M, y, size: 24, font: fDisp, color: INK })
      y -= 20
      const meta = `${input.event.date} · ${input.event.time} · ${input.event.venue}, ${input.event.city} · Hosted by ${input.host}`
      page.drawText(fit(meta, fReg, 10, A4.w - 2 * M), { x: M, y, size: 10, font: fReg, color: MUTED })
      y -= 28
      // Summary tiles
      const tiles = [
        { k: "Guests", v: total.toLocaleString("en-NG") },
        { k: "Checked in", v: `${inCount.toLocaleString("en-NG")} of ${total.toLocaleString("en-NG")}` },
        { k: "Ticket types", v: [...byType.entries()].map(([t, n]) => `${t} ${n}`).join(" · ") || "-" },
      ]
      const tw = (A4.w - 2 * M - 16) / 3
      tiles.forEach((t, i) => {
        const x = M + i * (tw + 8)
        page.drawRectangle({ x, y: y - 46, width: tw, height: 50, color: SAND })
        page.drawText(t.k.toUpperCase(), { x: x + 12, y: y - 12, size: 7.5, font: fSemi, color: MUTED })
        page.drawText(fit(t.v, i === 2 ? fSemi : fDisp, i === 2 ? 9.5 : 16, tw - 24), { x: x + 12, y: y - 34, size: i === 2 ? 9.5 : 16, font: i === 2 ? fSemi : fDisp, color: INK })
      })
      y -= 70
    } else {
      lockup(page, M, A4.h - 30, 16, INDIGO)
      page.drawText(fit(input.event.title, fSemi, 9, 300), { x: A4.w - M - Math.min(300, fSemi.widthOfTextAtSize(input.event.title, 9)), y: A4.h - 42, size: 9, font: fSemi, color: MUTED })
      y = A4.h - 64
    }
    // Table head
    page.drawRectangle({ x: M, y: y - rowH + 6, width: A4.w - 2 * M, height: rowH, color: INK })
    let x = M + 8
    cols.forEach((c) => {
      page.drawText(c.key.toUpperCase(), { x, y: y - 10, size: 7.5, font: fSemi, color: WHITE })
      x += c.w
    })
    return { page, y: y - rowH - 2 }
  }

  let { page, y } = newPage(true)
  if (total === 0) {
    page.drawText("No guests yet. Guests appear here once they buy or claim tickets.", { x: M, y: y - 14, size: 10, font: fReg, color: MUTED })
  }
  const wide = new Map([[fReg, quick(fReg)], [fSemi, quick(fSemi)]])
  input.guests.forEach((g, i) => {
    if (y < M + 40) ({ page, y } = newPage(false))
    if (i % 2 === 0) page.drawRectangle({ x: M, y: y - rowH + 8, width: A4.w - 2 * M, height: rowH, color: SAND })
    let x = M + 8
    const ty = y - 8
    const cells: Record<string, string> = { "#": String(i + 1), Guest: g.name, Ticket: g.ticketType, Seat: g.seat || "-", Code: g.code, "Checked in": g.checkedInAt ? input.formatTime(g.checkedInAt) : "Not yet" }
    cols.forEach((c, ci) => {
      const font = c.key === "Guest" || c.key === "Code" ? fSemi : fReg
      const color = c.key === "Checked in" ? (g.checkedInAt ? GREEN : MUTED) : ci === 0 ? MUTED : INK
      // With a seat column, seats, codes and times shrink to fit: cutting off their end would lose the part that matters.
      const em = wide.get(font)!(cells[c.key]!)
      const whole = seated && (c.key === "Seat" || c.key === "Code" || c.key === "Checked in")
      const size = whole ? Math.min(9.5, Math.max(5.6, (9.5 * (c.w - 10)) / Math.max(1, em * 9.5))) : 9.5
      const max = c.w - (whole ? 8 : 10)
      page.drawText(em * size < max * 0.97 ? cells[c.key]! : fit(cells[c.key]!, font, size, max), { x, y: ty, size, font, color, characterSpacing: c.key === "Code" ? (seated ? 0.2 : 0.6) : 0 } as never)
      x += cols[ci]!.w
    })
    y -= rowH
  })

  // Footers on every page
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: 34 }, end: { x: A4.w - M, y: 34 }, thickness: 0.6, color: LINE })
    p.drawText(`Ganor · ganor.ng · Generated ${input.generatedAt} · For event entry only. Keep this list private.`, { x: M, y: 20, size: 7.5, font: fReg, color: MUTED })
    const pn = `Page ${i + 1} of ${pages.length}`
    p.drawText(pn, { x: A4.w - M - fReg.widthOfTextAtSize(pn, 7.5), y: 20, size: 7.5, font: fReg, color: MUTED })
  })
  return doc.save()
}

// RSVP answers become extra columns, one per question the host asked.
export function* guestCsv(guests: Guest[], formatTime: (iso: string) => string, questions: { key: string; label: string }[] = []): Generator<string> {
  // Cells that start with = + - @ are prefixed so spreadsheet apps don't run them as formulas.
  const esc = (raw: string) => { const v = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw; return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v }
  const seated = guests.some((g) => g.seat)
  const qs = questions.filter((q) => q.key !== "email")
  const line = (cells: string[]) => cells.map(esc).join(",")
  yield "\uFEFF" + line(["#", "Guest", "Phone", "Email", "Ticket type", ...(seated ? ["Seat"] : []), "Ticket code", "Order", "Checked in", ...qs.map((q) => q.label)])
  // 1,000 guests to a piece, so a very long list never has to sit in memory as one text.
  for (let from = 0; from < guests.length; from += 1000) {
    yield "\r\n" + guests.slice(from, from + 1000).map((g, i) =>
      line([String(from + i + 1), g.name, g.phone ?? "", g.email ?? "", g.ticketType, ...(seated ? [g.seat ?? ""] : []), g.code, g.order, g.checkedInAt ? formatTime(g.checkedInAt) : "", ...qs.map((q) => g.answers?.[q.key] ?? "")])).join("\r\n")
  }
}
