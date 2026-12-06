// Draws a Get DP image in the browser: the host's design, the guest's photo clipped to the photo area,
// the guest's name, and a thin "Made with Ganor" strip under the design. Client-side only.
import { SYMBOL_PATH } from "@/components/brandPaths"
import type { DpFrame } from "./dp"

// Height of the Ganor strip, as a fraction of the image width.
export const DP_STRIP = 0.07
export const stripPx = (w: number) => Math.max(28, Math.round(w * DP_STRIP))

export function loadImage(src: string, cors = false): Promise<HTMLImageElement> {
  return new Promise((ok, bad) => {
    const i = new Image()
    if (cors) i.crossOrigin = "anonymous"
    i.decoding = "async"
    i.onload = () => ok(i)
    i.onerror = () => bad(new Error("image"))
    i.src = src
  })
}

// The brand display font (Sora) as loaded by next/font, ready for canvas text.
export async function dpFonts() {
  const css = getComputedStyle(document.body)
  const display = css.getPropertyValue("--ganor-font-display").trim() || "system-ui, sans-serif"
  const body = css.getPropertyValue("--ganor-font-body").trim() || "system-ui, sans-serif"
  try { await Promise.all([document.fonts.load(`800 32px ${display}`), document.fonts.load(`700 32px ${display}`), document.fonts.load(`500 32px ${body}`)]) } catch { /* fall back to whatever is there */ }
  return { display, body }
}

type Source = CanvasImageSource & { width: number; height: number }

function shapePath(ctx: CanvasRenderingContext2D, frame: DpFrame, W: number, H: number) {
  const s = frame.slot
  const cx = s.x * W, cy = s.y * H
  ctx.beginPath()
  if (s.shape === "circle") {
    const d = Math.min(s.w * W, s.h * H)
    ctx.arc(cx, cy, d / 2, 0, Math.PI * 2)
    return { x: cx - d / 2, y: cy - d / 2, w: d, h: d }
  }
  const w = s.w * W, h = s.h * H, x = cx - w / 2, y = cy - h / 2
  const r = Math.min((s.r ?? 0) * Math.min(w, h), w / 2, h / 2)
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
  return { x, y, w, h }
}

function cover(ctx: CanvasRenderingContext2D, img: Source, box: { x: number; y: number; w: number; h: number }) {
  const s = Math.max(box.w / img.width, box.h / img.height)
  const w = img.width * s, h = img.height * s
  ctx.drawImage(img, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h)
}

export function drawDp(canvas: HTMLCanvasElement, o: {
  frame: DpFrame
  template: HTMLImageElement
  photo?: Source | null
  name?: string
  fonts: { display: string; body: string }
  scale?: number
  placeholder?: boolean
}) {
  const { frame, template, fonts } = o
  const W = Math.round(frame.w * (o.scale ?? 1))
  const H = Math.round(frame.h * (o.scale ?? 1))
  const S = stripPx(W)
  canvas.width = W
  canvas.height = H + S
  const ctx = canvas.getContext("2d")!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(template, 0, 0, W, H)

  // Photo, clipped to the photo area.
  ctx.save()
  const box = shapePath(ctx, frame, W, H)
  ctx.clip()
  if (o.photo) {
    cover(ctx, o.photo, box)
  } else if (o.placeholder) {
    ctx.fillStyle = "#ECE6DA"
    ctx.fillRect(box.x, box.y, box.w, box.h)
    const u = Math.min(box.w, box.h)
    ctx.fillStyle = "#CFC6B4"
    ctx.beginPath()
    ctx.arc(box.x + box.w / 2, box.y + box.h / 2 - u * 0.1, u * 0.17, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.ellipse(box.x + box.w / 2, box.y + box.h / 2 + u * 0.34, u * 0.32, u * 0.24, 0, Math.PI, 0)
    ctx.fill()
  }
  ctx.restore()

  // Name line.
  const n = frame.name
  const typed = (o.name ?? "").trim().replace(/\s+/g, " ")
  if (n && (typed || o.placeholder)) {
    const text = (typed || "Your name")
    const shown = n.upper ? text.toLocaleUpperCase() : text
    const maxW = Math.max(40, 2 * Math.min(n.x, 1 - n.x) * W * 0.96)
    let size = n.size * W
    ctx.font = `800 ${size}px ${fonts.display}`
    while (ctx.measureText(shown).width > maxW && size > 8) { size *= 0.93; ctx.font = `800 ${size}px ${fonts.display}` }
    ctx.fillStyle = n.color
    ctx.globalAlpha = typed ? 1 : 0.55
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(shown, n.x * W, n.y * H)
    ctx.globalAlpha = 1
  }

  // Ganor strip: "Made with Ganor · ganor.ng", centred.
  ctx.fillStyle = "#F6F1E7"
  ctx.fillRect(0, H, W, S)
  ctx.fillStyle = "#E3DDD0"
  ctx.fillRect(0, H, W, Math.max(1, Math.round(S / 40)))
  const fs = S * 0.32, mark = S * 0.44, gap = S * 0.18
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  ctx.font = `700 ${fs}px ${fonts.display}`
  const t1 = "Made with Ganor"
  const w1 = ctx.measureText(t1).width
  ctx.font = `500 ${fs}px ${fonts.body}`
  const t2 = "  ·  ganor.ng"
  const w2 = ctx.measureText(t2).width
  let x = (W - (mark + gap + w1 + w2)) / 2
  const mid = H + S / 2
  ctx.save()
  ctx.translate(x, mid - mark / 2)
  ctx.scale(mark / 120, mark / 120)
  ctx.fillStyle = "#3730B8"
  ctx.fill(new Path2D(SYMBOL_PATH), "evenodd")
  ctx.restore()
  x += mark + gap
  ctx.fillStyle = "#15132A"
  ctx.font = `700 ${fs}px ${fonts.display}`
  ctx.fillText(t1, x, mid)
  ctx.fillStyle = "#55526B"
  ctx.font = `500 ${fs}px ${fonts.body}`
  ctx.fillText(t2, x + w1, mid)
  return { W, H, S }
}
