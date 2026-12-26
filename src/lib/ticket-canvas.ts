// Draws a ticket as a picture on the guest's own phone, so it can be sent to WhatsApp as an image:
// event details on top like a receipt, the QR code below, readable at the gate without a connection.
import QRCode from "qrcode"
import { loadImage } from "./dp-canvas"
import { TICKET_ICONS } from "./ticketIcons.generated"
import { FACT_ICONS, ticketDate, ticketTime, ticketVenue, type TicketPicture } from "./ticketPicture"

const W = 1080, EDGE = 44, PAD = 64
const L = EDGE + PAD, R = W - EDGE - PAD, INNER = R - L
const INDIGO = "#3730B8", INK = "#15132A", SAND = "#F6F1E7", MUTED = "#55526B", LINE = "#E3DDD0", GOLD = "#FFB21E"

type Fonts = { display: string; body: string }

async function ticketFonts(text: string): Promise<Fonts> {
  const css = getComputedStyle(document.body)
  const display = css.getPropertyValue("--ganor-font-display").trim() || "system-ui, sans-serif"
  const body = css.getPropertyValue("--ganor-font-body").trim() || "system-ui, sans-serif"
  // Loading with the real text also brings in the extra letters (Hausa hooks, ₦) when they're used.
  await Promise.all([`800 40px ${display}`, `600 40px ${body}`, `700 40px ${body}`].map((f) => document.fonts.load(f, text).catch(() => []))).catch(() => [])
  return { display, body }
}

// Breaks text to fit, splitting words that are too long on their own, and ends with … if it runs out of lines.
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number, lines: number) {
  const out: string[] = []
  let line = ""
  const fits = (s: string) => ctx.measureText(s).width <= max
  for (let word of text.trim().split(/\s+/)) {
    if (line && fits(`${line} ${word}`)) { line = `${line} ${word}`; continue }
    if (line) out.push(line)
    while (!fits(word) && word.length > 1) {
      let n = word.length - 1
      while (n > 1 && !fits(word.slice(0, n))) n--
      out.push(word.slice(0, n))
      word = word.slice(n)
    }
    line = word
  }
  if (line) out.push(line)
  if (out.length <= lines) return out
  let last = out[lines - 1]
  while (last && !fits(`${last}…`)) last = last.slice(0, -1).trimEnd()
  return [...out.slice(0, lines - 1), `${last}…`]
}

export async function ticketImage(t: TicketPicture): Promise<Blob> {
  const facts: [string, string][] = [["Date", ticketDate(t)], ["Time", ticketTime(t)]]
  const people: [string, string][] = [["Name", t.name], ["Ticket", t.type], ...(t.host ? [["Host", t.host] as [string, string]] : []), ...(t.ref ? [["Order", t.ref] as [string, string]] : [])]
  const seat = t.seat ?? []
  const [fonts, logo] = await Promise.all([
    ticketFonts([t.title, t.name, t.type, t.host, ticketVenue(t), ...seat.flat()].join(" ")),
    loadImage("/brand/ganor-lockup-white.svg").catch(() => null),
  ])
  const canvas = document.createElement("canvas")
  const ctx = canvas.getContext("2d")!
  const display = (px: number) => `800 ${px}px ${fonts.display}`
  const body = (px: number, w = 600) => `${w} ${px}px ${fonts.body}`

  // Measure first: the picture is as tall as the details need.
  const COL = (INNER - 40) / 2
  // A long event name gets smaller letters before it loses any words.
  let size = 68, title: string[] = []
  for (size of [68, 58, 50, 44]) { ctx.font = display(size); title = wrap(ctx, t.title, INNER, 9); if (title.length <= 4) break }
  title = wrap(ctx, t.title, INNER, 6)
  const lead = Math.round(size * 1.18)
  ctx.font = body(38)
  const venue = wrap(ctx, ticketVenue(t), INNER, 3)
  const cells = people.map(([k, v]) => [k, wrap(ctx, v, COL, 3)] as const)
  const rows: (typeof cells)[] = []
  for (let i = 0; i < cells.length; i += 2) rows.push(cells.slice(i, i + 2))
  const rowH = (r: typeof cells) => 40 + Math.max(...r.map(([, v]) => v.length)) * 48 + 38
  const perRow = seat.length === 4 ? 2 : Math.min(3, Math.max(1, seat.length))
  const seatW = (INNER - 16 * (perRow - 1)) / perRow
  ctx.font = display(38)
  const seats = seat.map(([k, v]) => [k, wrap(ctx, v, seatW - 32, 2)] as const)
  const seatH = seats.length ? 76 + Math.max(...seats.map(([, v]) => v.length)) * 46 : 0
  const seatRows = Math.ceil(seats.length / perRow)

  const headH = 60 + 56 + 52 + title.length * lead + 28 + 44 + 48 + 38 + 44 + venue.length * 48 + 48
  const midH = 48 + rows.reduce((n, r) => n + rowH(r), 0) + (seatRows ? seatRows * (seatH + 16) + 14 : 0) + 18
  const QR = 460
  const qrH = 56 + QR + 44 + 64 + 56 + 60
  const top = EDGE, cut1 = top + headH, cut2 = cut1 + midH, bottom = cut2 + qrH
  const H = bottom + EDGE + 62
  canvas.width = W
  canvas.height = H
  ctx.textBaseline = "alphabetic"

  // Paper, with a notch at each tear line and a torn receipt edge at the bottom.
  ctx.fillStyle = SAND
  ctx.fillRect(0, 0, W, H)
  const paper = new Path2D()
  const r = 40, x0 = EDGE, x1 = W - EDGE, teeth = 31, step = (x1 - x0) / teeth
  paper.moveTo(x0 + r, top)
  paper.arcTo(x1, top, x1, top + r, r)
  for (const c of [cut1, cut2]) { paper.lineTo(x1, c - 26); paper.arc(x1, c, 26, -Math.PI / 2, Math.PI / 2, true) }
  paper.lineTo(x1, bottom)
  for (let i = 0; i < teeth; i++) { paper.lineTo(x1 - step * (i + 0.5), bottom - 18); paper.lineTo(x1 - step * (i + 1), bottom) }
  for (const c of [cut2, cut1]) { paper.lineTo(x0, c + 26); paper.arc(x0, c, 26, Math.PI / 2, -Math.PI / 2, true) }
  paper.lineTo(x0, top + r)
  paper.arcTo(x0, top, x0 + r, top, r)
  paper.closePath()
  ctx.save()
  ctx.shadowColor = "rgba(21,19,42,.16)"
  ctx.shadowBlur = 36
  ctx.shadowOffsetY = 12
  ctx.fillStyle = "#fff"
  ctx.fill(paper)
  ctx.restore()
  ctx.save()
  ctx.clip(paper)
  ctx.fillStyle = INDIGO
  ctx.fillRect(x0, top, x1 - x0, headH)
  ctx.restore()

  const icon = (name: string, x: number, y: number, px: number, color: string) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(px / 24, px / 24)
    ctx.strokeStyle = color
    ctx.lineWidth = 1.8
    ctx.lineCap = ctx.lineJoin = "round"
    for (const s of TICKET_ICONS[FACT_ICONS[name] ?? "ticket"]) { ctx.globalAlpha = "dim" in s && s.dim ? 0.6 : 1; ctx.stroke(new Path2D(s.d)) }
    ctx.restore()
  }
  const label = (s: string, x: number, y: number, color: string) => { ctx.font = body(24, 700); ctx.fillStyle = color; ctx.fillText(s.toUpperCase(), x, y) }
  // The icon and its label share one line; the value starts under the icon.
  const ICON = 32, NEXT = ICON + 12
  const named = (k: string, x: number, y: number, color: string, tint: string) => { icon(k, x - 2, y - 25, ICON, tint); label(k, x + NEXT - 2, y, color) }
  const value = (v: string[], x: number, y: number, color: string) => { ctx.font = body(38); ctx.fillStyle = color; v.forEach((s, i) => ctx.fillText(s, x, y + i * 48)) }

  // Event
  let y = top + 60
  if (logo) ctx.drawImage(logo, L, y, 56 * (logo.width / logo.height), 56)
  else { ctx.font = display(48); ctx.fillStyle = "#fff"; ctx.fillText("Ganor", L, y + 46) }
  ctx.textAlign = "right"
  label("Event ticket", R, y + 37, "#C9C3E8")
  ctx.textAlign = "left"
  y += 56 + 52
  ctx.font = display(size)
  ctx.fillStyle = "#fff"
  title.forEach((s, i) => ctx.fillText(s, L, y + size * 0.9 + i * lead))
  y += title.length * lead + 28
  facts.forEach(([k, v], i) => { const x = L + i * (COL + 40); named(k, x, y + 26, "#C9C3E8", GOLD); value([v], x, y + 78, "#fff") })
  y += 44 + 48 + 38
  named("Venue", L, y + 26, "#C9C3E8", GOLD)
  value(venue, L, y + 78, "#fff")

  // Guest
  y = cut1 + 48
  for (const row of rows) {
    row.forEach(([k, v], i) => { const x = L + i * (COL + 40); named(k, x, y + 26, MUTED, INDIGO); value(v, x, y + 78, INK) })
    y += rowH(row)
  }
  if (seatRows) {
    y += 6
    seats.forEach(([k, v], i) => {
      // The last row stretches to the edge, so five facts sit as 3 + 2 without a gap.
      const rowI = Math.floor(i / perRow), inRow = Math.min(perRow, seats.length - rowI * perRow), w = (INNER - 16 * (inRow - 1)) / inRow
      const x = L + (i % perRow) * (w + 16), sy = y + rowI * (seatH + 16), main = k === "Seat"
      ctx.fillStyle = main ? GOLD : SAND
      ctx.beginPath()
      ctx.roundRect(x, sy, w, seatH, 20)
      ctx.fill()
      ctx.textAlign = "center"
      ctx.font = body(24, 700)
      const lw = ctx.measureText(k.toUpperCase()).width, lx = x + (w - lw - 36) / 2
      icon(k, lx, sy + 21, 28, main ? INK : INDIGO)
      ctx.textAlign = "left"
      label(k, lx + 36, sy + 44, main ? INK : MUTED)
      ctx.textAlign = "center"
      ctx.font = display(38)
      ctx.fillStyle = INK
      v.forEach((s, j) => ctx.fillText(s, x + w / 2, sy + 92 + j * 46))
      ctx.textAlign = "left"
    })
  }

  // Tear line above the QR code
  ctx.strokeStyle = LINE
  ctx.lineWidth = 4
  ctx.setLineDash([14, 14])
  ctx.beginPath()
  ctx.moveTo(x0 + 44, cut2)
  ctx.lineTo(x1 - 44, cut2)
  ctx.stroke()
  ctx.setLineDash([])

  // QR code: whole pixels, so every square stays sharp after WhatsApp shrinks it.
  const qr = QRCode.create(t.code, { errorCorrectionLevel: "M" }).modules
  const px = Math.floor(QR / qr.size), side = px * qr.size, qx = Math.round((W - side) / 2), qy = cut2 + 56 + Math.round((QR - side) / 2)
  ctx.fillStyle = INK
  for (let i = 0; i < qr.size; i++) for (let j = 0; j < qr.size; j++) if (qr.get(i, j)) ctx.fillRect(qx + j * px, qy + i * px, px, px)
  y = cut2 + 56 + QR + 44
  ctx.textAlign = "center"
  ctx.font = "800 56px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
  if ("letterSpacing" in ctx) ctx.letterSpacing = "6px" // older iPhones: plain spacing
  ctx.fillText(t.code, W / 2 + 3, y + 44)
  if ("letterSpacing" in ctx) ctx.letterSpacing = "0px"
  ctx.font = body(30)
  ctx.fillStyle = MUTED
  ctx.fillText("Show this at the gate. One entry only: keep it private.", W / 2, y + 64 + 40)
  ctx.font = body(28, 700)
  ctx.fillText("ganor.ng", W / 2, H - 40)

  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"))
  canvas.width = canvas.height = 0
  if (!blob) throw new Error("ticket picture")
  return blob
}

export const ticketFileName = (t: TicketPicture) =>
  `${t.title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "event"}-ticket-${t.code.toLowerCase()}.png`
