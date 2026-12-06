// Get DP: an event-branded profile picture ("I'll be there") that guests make on their own phone.
// The host uploads their design and marks where the guest's photo (and, if they want, name) goes.
// Only that design and the layout are stored (events.dp_frame). Guests' photos are composed in the
// browser and never sent to Ganor. The database checks the same shape (private.dp_frame_ok).
import { isPaidPlan } from "./plans"

export type DpShape = "circle" | "rect"
// x, y: centre of the photo area; w, h: its size. All as fractions of the design's width and height.
// r: corner radius of a rectangle, as a fraction of its shorter side (0 to 0.5).
export type DpSlot = { shape: DpShape; x: number; y: number; w: number; h: number; r?: number }
// x, y: centre of the name line; size: text height as a fraction of the design's width.
export type DpName = { x: number; y: number; size: number; color: string; upper?: boolean }
export type DpFrame = { v: 1; url: string; w: number; h: number; slot: DpSlot; name: DpName | null }

const num = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi
const round = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d

export function parseDpFrame(raw: unknown): DpFrame | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const f = raw as Record<string, unknown>
  const s = f.slot as Record<string, unknown> | undefined
  const n = f.name as Record<string, unknown> | null | undefined
  if (typeof f.url !== "string" || !/^https:\/\//.test(f.url)) return null
  if (!num(f.w, 300, 4000) || !num(f.h, 300, 4000)) return null
  if (!s || typeof s !== "object" || (s.shape !== "circle" && s.shape !== "rect")) return null
  if (!num(s.x, 0, 1) || !num(s.y, 0, 1) || !num(s.w, 0.05, 1) || !num(s.h, 0.05, 1)) return null
  if (s.r !== undefined && !num(s.r, 0, 0.5)) return null
  let name: DpName | null = null
  if (n) {
    if (typeof n !== "object" || typeof n.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(n.color)) return null
    if (!num(n.x, 0, 1) || !num(n.y, 0, 1) || !num(n.size, 0.02, 0.2)) return null
    name = { x: round(n.x as number), y: round(n.y as number), size: round(n.size as number), color: n.color.toLowerCase(), upper: n.upper === true }
  }
  return {
    v: 1,
    url: f.url,
    w: Math.round(f.w as number),
    h: Math.round(f.h as number),
    slot: { shape: s.shape, x: round(s.x as number), y: round(s.y as number), w: round(s.w as number), h: round(s.h as number), ...(s.shape === "rect" ? { r: round((s.r as number | undefined) ?? 0) } : {}) },
    name,
  }
}

type DpEvent = { event_kind: string; rsvp_plan: string; plan_paid_at?: string | null; status?: string; dp_frame?: unknown }

// The host may set up Get DP: paid-ticket events, and RSVP events on a paid plan (Basic and up).
export const dpPlanOk = (ev: DpEvent) => ev.event_kind !== "rsvp" || isPaidPlan(ev.rsvp_plan)

// Guests may use it: the event is live, it has a frame, and (for RSVP) the paid plan is confirmed.
export const dpOpen = (ev: DpEvent) =>
  ev.status === "published" && !!parseDpFrame(ev.dp_frame) && (ev.event_kind !== "rsvp" || (isPaidPlan(ev.rsvp_plan) && !!ev.plan_paid_at))

export const dpPath = (slug: string) => `/e/${slug}/dp`

// Name the guest typed on the ticket or RSVP screen, carried to the DP page in this tab only.
export const DP_NAME_KEY = "ganor:dp-name"
