"use client"

import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react"
import Link from "next/link"
import { createClient } from "@/lib/supabase/client"
import { toast } from "@/lib/toast"
import { saveDpFrame } from "../../actions"
import type { DpFrame, DpName, DpSlot } from "@/lib/dp"
import { Icon } from "@/components/Icon"
import { GanorSymbol } from "@/components/Loader"
import { ShareButtons } from "@/components/ShareButtons"

type Tpl = { src: string; w: number; h: number; blob: Blob | null; url: string | null }
type Drag = { kind: "move" | "size" | "name"; id: number; sx: number; sy: number; slot: DpSlot; name: DpName; bw: number; bh: number }

const MAX_SIDE = 2000
const SWATCHES = [
  { c: "#ffffff", label: "White" },
  { c: "#15132a", label: "Ink" },
  { c: "#3730b8", label: "Indigo" },
  { c: "#ffb21e", label: "Marigold" },
]
// Design sizes to recommend to hosts (pixels). Portrait suits WhatsApp status and Instagram posts best.
const SIZES = [
  { kind: "portrait", w: 1080, h: 1350, label: "Portrait", note: "Best for status and Instagram" },
  { kind: "square", w: 1080, h: 1080, label: "Square", note: "Profile pictures and posts" },
  { kind: "story", w: 1080, h: 1920, label: "Story", note: "Full-screen status" },
] as const
const shapeOf = (w: number, h: number) => (Math.abs(w - h) < w * 0.03 ? "Square" : h / w >= 1.6 ? "Story" : h > w ? "Portrait" : "Landscape")

function SizeGuide() {
  return (
    <ul className="dpe__sizes">
      {SIZES.map((z) => (
        <li key={z.kind}>
          <span className={`dpe__ratio dpe__ratio--${z.kind}`} aria-hidden="true" />
          <span><b>{z.w} × {z.h} px</b><small>{z.label} · {z.note}</small></span>
        </li>
      ))}
    </ul>
  )
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const r4 = (v: number) => Math.round(v * 10000) / 10000

// Keep the photo area inside the design; a circle stays round whatever the design's shape.
function fit(s: DpSlot, W: number, H: number): DpSlot {
  let w = clamp(s.w, 0.08, 1)
  let h = s.shape === "circle" ? (w * W) / H : clamp(s.h, 0.08, 1)
  if (h > 1) { w = (w * 1) / h; h = s.shape === "circle" ? (w * W) / H : 1 }
  return { ...s, w: r4(w), h: r4(h), x: r4(clamp(s.x, w / 2, 1 - w / 2)), y: r4(clamp(s.y, h / 2, 1 - h / 2)) }
}

const defaultSlot = (W: number, H: number): DpSlot => fit({ shape: "circle", x: 0.5, y: 0.42, w: 0.5, h: 0.5, r: 0.12 }, W, H)
const defaultName: DpName = { x: 0.5, y: 0.82, size: 0.05, color: "#ffffff", upper: false }

async function readDesign(file: File): Promise<{ blob: Blob; w: number; h: number }> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Use a JPG, PNG or WebP image.")
  if (file.size > 20 * 1024 * 1024) throw new Error("That image is over 20 MB. Choose a smaller one.")
  const src = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("We couldn't open that image.")); i.src = src })
    const { naturalWidth: nw, naturalHeight: nh } = img
    if (nw < 500 || nh < 500) throw new Error(`That design is ${nw} × ${nh} px, which is too small. Use one at least 1080 px wide, like 1080 × 1350.`)
    if (nw / nh > 2 || nh / nw > 2) throw new Error(`That design is ${nw} × ${nh} px. Use a portrait, square or story design, like 1080 × 1350, 1080 × 1080 or 1080 × 1920.`)
    const s = Math.min(1, MAX_SIDE / Math.max(nw, nh))
    const w = Math.round(nw * s), h = Math.round(nh * s)
    const c = document.createElement("canvas")
    c.width = w; c.height = h
    const ctx = c.getContext("2d")!
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(img, 0, 0, w, h)
    let blob: Blob | null = null
    for (const q of [0.92, 0.85, 0.75]) {
      blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/webp", q))
      if (blob && blob.size < 4.8 * 1024 * 1024) break
    }
    c.width = c.height = 0
    if (!blob) throw new Error("We couldn't read that image. Try another.")
    return { blob, w, h }
  } finally {
    URL.revokeObjectURL(src)
  }
}

export function DpEditor({ eventId, userId, title, initial, shareUrl, tryHref, state }: {
  eventId: string
  userId: string
  title: string
  initial: DpFrame | null
  shareUrl: string
  tryHref: string
  // open: guests can use it now. unpaid: the RSVP plan payment isn't confirmed yet. draft: the event isn't live.
  state: "open" | "unpaid" | "draft"
}) {
  const [tpl, setTpl] = useState<Tpl | null>(initial ? { src: initial.url, w: initial.w, h: initial.h, blob: null, url: initial.url } : null)
  const [slot, setSlot] = useState<DpSlot>(initial?.slot ?? { shape: "circle", x: 0.5, y: 0.42, w: 0.5, h: 0.4, r: 0.12 })
  const [nameOn, setNameOn] = useState(!!initial?.name)
  const [name, setName] = useState<DpName>(initial?.name ?? defaultName)
  const [saved, setSaved] = useState<DpFrame | null>(initial)
  const [busy, setBusy] = useState<"" | "read" | "save" | "off">("")
  const [error, setError] = useState("")
  const stage = useRef<HTMLDivElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const drag = useRef<Drag | null>(null)

  const W = tpl?.w ?? 1080, H = tpl?.h ?? 1350
  const frame: DpFrame | null = tpl ? { v: 1, url: tpl.url ?? "", w: W, h: H, slot, name: nameOn ? name : null } : null
  const dirty = !!tpl && (tpl.blob !== null || JSON.stringify(frame) !== JSON.stringify(saved))

  async function onFile(f: File) {
    setError("")
    if (file.current) file.current.value = ""
    setBusy("read")
    try {
      const d = await readDesign(f)
      if (tpl?.blob) URL.revokeObjectURL(tpl.src)
      setTpl({ src: URL.createObjectURL(d.blob), w: d.w, h: d.h, blob: d.blob, url: null })
      // First design: a centred circle. A new design keeps the layout, refitted to its shape.
      setSlot((s) => (tpl ? fit(s, d.w, d.h) : defaultSlot(d.w, d.h)))
    } catch (e) {
      const m = e instanceof Error ? e.message : "We couldn't read that image. Try another."
      setError(m); toast(m, "error")
    } finally {
      setBusy("")
    }
  }

  async function save() {
    if (!tpl || !frame) return
    setBusy("save"); setError("")
    try {
      let url = tpl.url
      if (tpl.blob) {
        const supabase = createClient()
        const path = `${userId}/dp-${crypto.randomUUID()}.webp`
        const { error: upErr } = await supabase.storage.from("event-banners").upload(path, tpl.blob, { contentType: "image/webp", cacheControl: "31536000" })
        if (upErr) throw new Error("Upload failed. Try again.")
        url = supabase.storage.from("event-banners").getPublicUrl(path).data.publicUrl
      }
      const next = { ...frame, url: url ?? "" }
      const res = await saveDpFrame(eventId, next)
      if (!res.ok) { setError(res.message ?? "That didn't save. Try again."); return }
      if (tpl.blob) URL.revokeObjectURL(tpl.src)
      setTpl({ ...tpl, src: next.url, url: next.url, blob: null })
      setSaved(next)
    } catch (e) {
      const m = e instanceof Error ? e.message : "That didn't save. Try again."
      setError(m); toast(m, "error")
    } finally {
      setBusy("")
    }
  }

  async function turnOff() {
    setBusy("off"); setError("")
    const res = await saveDpFrame(eventId, null)
    setBusy("")
    if (!res.ok) { setError(res.message ?? "That didn't save. Try again."); return }
    if (tpl?.blob) URL.revokeObjectURL(tpl.src)
    setTpl(null); setSaved(null); setNameOn(false); setName(defaultName)
  }

  // Drag the photo area, its corner handle, or the name line.
  function down(kind: Drag["kind"], e: PointerEvent) {
    const b = stage.current?.getBoundingClientRect()
    if (!b) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { kind, id: e.pointerId, sx: e.clientX, sy: e.clientY, slot, name, bw: b.width, bh: b.height }
  }
  function move(e: PointerEvent) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const dx = (e.clientX - d.sx) / d.bw, dy = (e.clientY - d.sy) / d.bh
    if (d.kind === "move") setSlot(fit({ ...d.slot, x: d.slot.x + dx, y: d.slot.y + dy }, W, H))
    else if (d.kind === "name") setName({ ...d.name, x: r4(clamp(d.name.x + dx, 0.05, 0.95)), y: r4(clamp(d.name.y + dy, 0.03, 0.97)) })
    else {
      // Corner handle: the top-left corner stays put.
      const left = d.slot.x - d.slot.w / 2, top = d.slot.y - d.slot.h / 2
      let w: number, h: number
      if (d.slot.shape === "circle") {
        const px = Math.max(e.clientX - d.sx, e.clientY - d.sy)
        w = clamp(d.slot.w + px / d.bw, 0.08, Math.min(1 - left, ((1 - top) * H) / W)); h = (w * W) / H
      } else {
        w = clamp(d.slot.w + dx, 0.08, 1 - left); h = clamp(d.slot.h + dy, 0.08, 1 - top)
      }
      setSlot(fit({ ...d.slot, w, h, x: left + w / 2, y: top + h / 2 }, W, H))
    }
  }
  function up(e: PointerEvent) { if (drag.current?.id === e.pointerId) drag.current = null }

  function keys(kind: "slot" | "name", e: KeyboardEvent) {
    const step = e.shiftKey ? 0.02 : 0.005
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
    if (kind === "slot" && (e.key === "+" || e.key === "=" || e.key === "-")) {
      e.preventDefault()
      const k = e.key === "-" ? 0.96 : 1.04
      setSlot(fit({ ...slot, w: slot.w * k, h: slot.h * k }, W, H))
      return
    }
    if (!d) return
    e.preventDefault()
    if (kind === "slot") setSlot(fit({ ...slot, x: slot.x + d[0], y: slot.y + d[1] }, W, H))
    else setName({ ...name, x: r4(clamp(name.x + d[0], 0.05, 0.95)), y: r4(clamp(name.y + d[1], 0.03, 0.97)) })
  }

  const setSize = (v: number) => {
    const k = v / slot.w
    setSlot(fit({ ...slot, w: v, h: slot.h * k }, W, H))
  }
  const setShape = (shape: DpSlot["shape"]) => setSlot(fit({ ...slot, shape, r: slot.r ?? 0.12 }, W, H))

  const slotStyle: CSSProperties = {
    left: `${(slot.x - slot.w / 2) * 100}%`, top: `${(slot.y - slot.h / 2) * 100}%`,
    width: `${slot.w * 100}%`, height: `${slot.h * 100}%`,
    borderRadius: slot.shape === "circle" ? "50%" : `${(slot.r ?? 0) * Math.min(slot.w * W, slot.h * H) / (slot.w * W) * 100}% / ${(slot.r ?? 0) * Math.min(slot.w * W, slot.h * H) / (slot.h * H) * 100}%`,
  }
  const nameStyle: CSSProperties = { left: `${name.x * 100}%`, top: `${name.y * 100}%`, color: name.color, fontSize: `${name.size * 100}cqw`, textTransform: name.upper ? "uppercase" : "none" }

  return (
    <div className="dpe">
      <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      {!tpl ? (
        <div className="dpe__empty">
          <div className="dpe__sample" aria-hidden="true">
            <span className="dpe__sample-ring" />
            <span className="dpe__sample-name" />
            <span className="dpe__sample-strip"><GanorSymbol size={10} /></span>
          </div>
          <div className="stack" style={{ gap: 10 }}>
            <b>Let guests make an &ldquo;I&rsquo;ll be there&rdquo; picture</b>
            <p className="small muted">Upload your event design with a clear space for the guest&rsquo;s photo. Guests add their photo and name on their phone and download it. Their photos are never uploaded to Ganor.</p>
            <div className="dpe__spec">
              <span className="field__label">Design size</span>
              <SizeGuide />
              <p className="field__hint">At least 1080 px wide. JPG, PNG or WebP, up to 20 MB. Leave a clear space for the guest&rsquo;s photo, and for their name if you want it.</p>
            </div>
            <div className="dpe__btns">
              <button type="button" className="btn btn--primary btn--sm btn--plain" onClick={() => file.current?.click()} disabled={busy === "read"}><Icon name="image" size={18} />{busy === "read" ? "Opening…" : "Upload design"}</button>
            </div>
          </div>
        </div>
      ) : (
        <div className="dpe__grid">
          <div className="dpe__canvas">
            <div ref={stage} className="dpe__stage" style={{ aspectRatio: `${W} / ${H}` }} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={tpl.src} alt="Your DP design" draggable={false} />
              <div className={`dpe__slot dpe__slot--${slot.shape}`} style={slotStyle} tabIndex={0} role="group"
                aria-label="Photo area. Drag to move, use the corner to resize. Arrow keys move it, plus and minus resize it."
                onPointerDown={(e) => down("move", e)} onKeyDown={(e) => keys("slot", e)}>
                <span className="dpe__person" aria-hidden="true" />
                <span className="dpe__handle" onPointerDown={(e) => down("size", e)} aria-hidden="true" />
              </div>
              {nameOn && (
                <div className="dpe__name" style={nameStyle} tabIndex={0} role="group" aria-label="Name line. Drag or use the arrow keys to move it."
                  onPointerDown={(e) => down("name", e)} onKeyDown={(e) => keys("name", e)}>Your name</div>
              )}
            </div>
            <div className="dpe__strip" aria-label="Every DP gets this Ganor strip at the bottom"><GanorSymbol size={14} /><b>Made with Ganor</b><span>· ganor.ng</span></div>
          </div>

          <div className="dpe__side">
            <div className="dpe__group">
              <span className="field__label">Design</span>
              <div className="dpe__row">
                <p className="dpe__dims"><b>{W} × {H} px</b> · {shapeOf(W, H)}</p>
                <button type="button" className="btn btn--ghost btn--xs" onClick={() => file.current?.click()} disabled={!!busy}>{busy === "read" ? "Opening…" : "Change design"}</button>
              </div>
              {W < 1080 && <p className="dpe__warn"><Icon name="warning" size={16} />This design is under 1080 px wide, so DPs may look soft. Use 1080 × 1350 px or larger.</p>}
              <details className="dpe__more">
                <summary>Recommended sizes</summary>
                <SizeGuide />
                <p className="field__hint">At least 1080 px wide. JPG, PNG or WebP, up to 20 MB.</p>
              </details>
              <span className="field__hint">Drag the photo area into the space on your design. Use the corner dot to resize it.</span>
            </div>

            <div className="dpe__group">
              <span className="field__label">Photo shape</span>
              <div className="dpe__seg" role="radiogroup" aria-label="Photo shape">
                {(["circle", "rect"] as const).map((s) => (
                  <button key={s} type="button" role="radio" aria-checked={slot.shape === s} className={slot.shape === s ? "is-on" : ""} onClick={() => setShape(s)}>
                    <span className={`dpe__shape dpe__shape--${s}`} aria-hidden="true" />{s === "circle" ? "Circle" : "Rectangle"}
                  </button>
                ))}
              </div>
              <label className="dpe__range"><span>Size</span>
                <input type="range" min={0.1} max={1} step={0.005} value={slot.w} onChange={(e) => setSize(Number(e.target.value))} />
              </label>
              {slot.shape === "rect" && (
                <label className="dpe__range"><span>Corners</span>
                  <input type="range" min={0} max={0.5} step={0.01} value={slot.r ?? 0} onChange={(e) => setSlot({ ...slot, r: Number(e.target.value) })} />
                </label>
              )}
            </div>

            <div className="dpe__group">
              <div className="dpe__row">
                <span className="field__label" id="dpe-name-l">Guest&rsquo;s name</span>
                <button type="button" role="switch" className="switch" aria-checked={nameOn} aria-labelledby="dpe-name-l" onClick={() => setNameOn(!nameOn)}><i /></button>
              </div>
              {nameOn && (
                <>
                  <label className="dpe__range"><span>Size</span>
                    <input type="range" min={0.02} max={0.12} step={0.002} value={name.size} onChange={(e) => setName({ ...name, size: Number(e.target.value) })} />
                  </label>
                  <div className="dpe__swatches" role="radiogroup" aria-label="Name colour">
                    {SWATCHES.map((s) => (
                      <button key={s.c} type="button" role="radio" aria-checked={name.color === s.c} aria-label={s.label} className="dpe__sw" style={{ background: s.c }} onClick={() => setName({ ...name, color: s.c })} />
                    ))}
                    <label className={`dpe__sw dpe__sw--pick${SWATCHES.some((s) => s.c === name.color) ? "" : " is-on"}`} style={{ background: SWATCHES.some((s) => s.c === name.color) ? undefined : name.color }}>
                      <span className="sr-only">Pick a colour</span>
                      <input type="color" value={name.color} onChange={(e) => setName({ ...name, color: e.target.value.toLowerCase() })} />
                    </label>
                  </div>
                  <label className="check dpe__caps">
                    <input type="checkbox" checked={!!name.upper} onChange={(e) => setName({ ...name, upper: e.target.checked })} />
                    <span>Capital letters</span>
                  </label>
                </>
              )}
            </div>

            {error && <div className="alert alert--error" role="alert"><Icon name="warning" /><span>{error}</span></div>}

            <div className="dpe__btns dpe__save">
              <button type="button" className="btn btn--primary btn--sm btn--plain" onClick={save} disabled={!dirty || !!busy}>{busy === "save" ? "Saving…" : saved && !dirty ? "Saved" : "Save frame"}</button>
              {saved && !dirty && <Link href={tryHref} target="_blank" className="btn btn--ghost btn--sm btn--plain"><Icon name="smartphone" size={18} />Try it</Link>}
              {saved && <TwoTap onConfirm={turnOff} busy={busy === "off"} disabled={!!busy} />}
            </div>

            {saved && state !== "open" && (
              <p className="small muted dpe__note"><Icon name="info" size={16} />{state === "unpaid" ? "Guests can use it once Ganor confirms your plan payment." : "Guests can use it once your event is live."}</p>
            )}
          </div>
        </div>
      )}

      {saved && state === "open" && (
        <div className="dpe__share">
          <span className="field__label">Share with your guests</span>
          <p className="small muted">Guests with a ticket also see a Get your DP button after they save it.</p>
          <ShareButtons url={shareUrl} title={`Get your DP · ${title}`} text={`Make your DP for ${title} on Ganor:`} compact />
        </div>
      )}
    </div>
  )
}

// Turning Get DP off takes two taps (no pop-up): the first arms it for 4 seconds.
function TwoTap({ onConfirm, busy, disabled }: { onConfirm: () => void; busy: boolean; disabled: boolean }) {
  const [armed, setArmed] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  return (
    <button type="button" className={`btn btn--danger btn--sm btn--plain${armed ? " is-armed" : ""}`} disabled={disabled} aria-live="polite"
      onClick={() => {
        if (timer.current) clearTimeout(timer.current)
        if (!armed) { setArmed(true); timer.current = setTimeout(() => setArmed(false), 4000); return }
        setArmed(false); onConfirm()
      }}>
      {busy ? "Turning off…" : armed ? "Tap again to turn off" : "Turn off"}
    </button>
  )
}
