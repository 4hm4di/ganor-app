import "server-only"
import { ImageResponse } from "next/og"
import { formatDate } from "./ganor"
import { LOCKUP_H, LOCKUP_SYMBOL, LOCKUP_SYMBOL_SCALE, LOCKUP_SYMBOL_X, LOCKUP_TOP, LOCKUP_W, LOCKUP_WORDMARK } from "./pdf-brand"
import { interSemiBold, soraExtraBold } from "./pdfFonts.generated"
import { TICKET_ICONS } from "./ticketIcons.generated"
import { FACT_ICONS, ticketDate, ticketTime, ticketVenue, type TicketEvent } from "./ticketPicture"

// The picture WhatsApp and other apps show above a shared link: a ticket with the event's details on it.
// No guest name, code or QR here: previews are kept by the apps that show them.
const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer
let fonts: { name: string; data: ArrayBuffer; weight: 600 | 800; style: "normal" }[] | undefined

// The fonts have no emoji or symbols: leave them out rather than show empty boxes.
const clean = (s: string) => s.replace(/[^\p{L}\p{N}\p{P}\p{Zs}₦+$%=|&]/gu, " ").replace(/\s+/g, " ").trim()
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).replace(/[\s,;:&-]+$/, "")}…` : s)

export function eventPreview(ev: TicketEvent, o: { tag: string; stub: string; cache: string }) {
  fonts ??= [{ name: "Sora", data: bytes(soraExtraBold), weight: 800, style: "normal" }, { name: "Inter", data: bytes(interSemiBold), weight: 600, style: "normal" }]
  const title = clip(clean(ev.title), 96)
  const size = title.length > 64 ? 44 : title.length > 48 ? 50 : title.length > 28 ? 60 : 72
  const part = (opts: Intl.DateTimeFormatOptions) => formatDate(ev.starts_at, opts)
  const icon = (k: string, px: number, color: string) => (
    <svg width={px} height={px} viewBox="0 0 24 24" fill="none">
      {TICKET_ICONS[FACT_ICONS[k] ?? "ticket"].map((s, i) => <path key={i} d={s.d} stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" opacity={"dim" in s && s.dim ? 0.6 : 1} />)}
    </svg>
  )
  const fact = (k: string, v: string) => (
    <div style={{ display: "flex", flexDirection: "column", maxWidth: 680 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 20, letterSpacing: 2, color: "#C9C3E8" }}>{icon(k, 26, "#FFB21E")}{k.toUpperCase()}</div>
      <div style={{ fontSize: v.length > 40 ? 25 : 31, marginTop: 4 }}>{v}</div>
    </div>
  )
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", padding: 40, background: "#F6F1E7", fontFamily: "Inter", fontWeight: 600 }}>
        <div style={{ position: "relative", display: "flex", flex: 1 }}>
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: 800, padding: "44px 52px", background: "#3730B8", color: "#fff", borderRadius: "36px 0 0 36px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <svg width={201} height={40} viewBox={`0 0 ${LOCKUP_W} ${LOCKUP_H}`}>
                <path fill="#fff" fillRule="evenodd" transform={`scale(${LOCKUP_SYMBOL_SCALE})`} d={LOCKUP_SYMBOL} />
                <path fill="#fff" transform={`translate(${LOCKUP_SYMBOL_X},${LOCKUP_TOP})`} d={LOCKUP_WORDMARK} />
              </svg>
              <div style={{ fontSize: 20, letterSpacing: 2, color: "#C9C3E8" }}>{o.tag}</div>
            </div>
            <div style={{ display: "flex", fontFamily: "Sora", fontWeight: 800, fontSize: size, lineHeight: 1.14, wordBreak: "break-word" }}>{title}</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              <div style={{ display: "flex", gap: 56 }}>{fact("Date", ticketDate(ev))}{fact("Time", ticketTime(ev))}</div>
              {fact("Venue", ticketVenue({ ...ev, venue_name: clip(clean(ev.venue_name), 42), city: clean(ev.city) }))}
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", flex: 1, background: "#fff", color: "#15132A", borderRadius: "0 36px 36px 0", borderLeft: "4px dashed #C9C3E8" }}>
            <div style={{ fontSize: 30, letterSpacing: 3, color: "#55526B" }}>{part({ month: "short" }).toUpperCase()}</div>
            <div style={{ display: "flex", fontFamily: "Sora", fontWeight: 800, fontSize: 132, lineHeight: 1.1 }}>{part({ day: "numeric" })}</div>
            <div style={{ fontSize: 28, color: "#55526B" }}>{part({ weekday: "long" })}</div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 34, padding: "12px 24px 12px 20px", borderRadius: 99, background: "#FFB21E", fontSize: 24 }}>{icon("Ticket", 28, "#15132A")}{clip(clean(o.stub), 16)}</div>
          </div>
          <div style={{ position: "absolute", left: 780, top: -22, width: 44, height: 44, borderRadius: 44, background: "#F6F1E7" }} />
          <div style={{ position: "absolute", left: 780, bottom: -22, width: 44, height: 44, borderRadius: 44, background: "#F6F1E7" }} />
        </div>
      </div>
    ),
    { width: 1200, height: 630, fonts, headers: { "Cache-Control": o.cache } },
  )
}
