"use client"

import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { CropDialog } from "@/components/CropDialog"
import { Icon } from "@/components/Icon"
import { toast } from "@/lib/toast"
import { DP_NAME_KEY, type DpFrame } from "@/lib/dp"
import { drawDp, dpFonts, loadImage, stripPx } from "@/lib/dp-canvas"

const noop = () => () => {}
const readStoredName = () => { try { return sessionStorage.getItem(DP_NAME_KEY) ?? "" } catch { return "" } }
const canShareFiles = () => {
  try { return typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([""], "dp.jpg", { type: "image/jpeg" })] }) } catch { return false }
}

// The guest's side of Get DP. Everything happens on this page: the photo is read from the device,
// drawn onto the host's design in a canvas, and saved back to the device. Nothing is uploaded, and
// the photo is cleared from the page as soon as the DP is downloaded or shared.
export function DpMaker({ frame, slug, title }: { frame: DpFrame; slug: string; title: string }) {
  const [tpl, setTpl] = useState<HTMLImageElement | null>(null)
  const [fonts, setFonts] = useState<{ display: string; body: string } | null>(null)
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState<File | null>(null)
  const [photo, setPhoto] = useState<ImageBitmap | null>(null)
  const [typed, setTyped] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const preview = useRef<HTMLCanvasElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const stored = useSyncExternalStore(noop, readStoredName, () => "")
  const share = useSyncExternalStore(noop, canShareFiles, () => false)
  const name = typed ?? stored

  useEffect(() => {
    let live = true
    Promise.all([loadImage(frame.url, true), dpFonts()])
      .then(([i, f]) => { if (live) { setTpl(i); setFonts(f) } })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [frame.url])

  // Redraw the preview (smaller than the final image) whenever the photo or name changes.
  useEffect(() => {
    const c = preview.current
    if (!c || !tpl || !fonts) return
    const raf = requestAnimationFrame(() => drawDp(c, { frame, template: tpl, photo, name, fonts, scale: Math.min(1, 900 / frame.w), placeholder: true }))
    return () => cancelAnimationFrame(raf)
  }, [frame, tpl, fonts, photo, name])

  // Release the photo if the guest leaves the page before downloading.
  useEffect(() => () => photo?.close(), [photo])

  const slotPx = { w: frame.slot.w * frame.w, h: frame.slot.h * frame.h }
  const circle = frame.slot.shape === "circle"
  const aspect = circle ? 1 : slotPx.w / slotPx.h
  const outWidth = Math.round(Math.min(1400, circle ? Math.min(slotPx.w, slotPx.h) : slotPx.w))

  async function onFile(f: File) {
    if (input.current) input.current.value = ""
    if (!f.type.startsWith("image/")) { toast("Choose a photo (JPG or PNG).", "error"); return }
    // Check the browser can open it before showing the crop step.
    try { (await createImageBitmap(f)).close() } catch { toast("We couldn't open that photo. Try a JPG or PNG.", "error"); return }
    setDone(false)
    setPicked(f)
  }

  async function onCropped(blob: Blob) {
    setPicked(null)
    try {
      const b = await createImageBitmap(blob)
      setPhoto(b)
    } catch {
      toast("We couldn't use that photo. Try another.", "error")
    }
  }

  function clear() {
    setPhoto(null) // the effect above closes the old bitmap
    setDone(true)
  }

  async function finish(mode: "download" | "share") {
    if (!tpl || !fonts || !photo) return
    setBusy(true)
    const c = document.createElement("canvas")
    try {
      drawDp(c, { frame, template: tpl, photo, name, fonts, scale: Math.min(1, 2048 / Math.max(frame.w, frame.h)) })
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.92))
      if (!blob) throw new Error("blob")
      const fileName = `${slug}-dp.jpg`
      if (mode === "share") {
        try {
          await navigator.share({ files: [new File([blob], fileName, { type: "image/jpeg" })], title: `My DP for ${title}` })
        } catch (e) {
          if (e instanceof DOMException && e.name === "AbortError") return // the guest closed the share sheet: keep the photo
          throw e
        }
      } else {
        const url = URL.createObjectURL(blob)
        const a = document.createElement("a")
        a.href = url
        a.download = fileName
        document.body.append(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 10_000)
      }
      clear()
    } catch {
      toast("We couldn't make your DP. Try again later.", "error")
    } finally {
      c.width = c.height = 0
      setBusy(false)
    }
  }

  const H = frame.h, S = stripPx(frame.w)
  const slotBox = {
    left: `${(frame.slot.x - frame.slot.w / 2) * 100}%`,
    top: `${((frame.slot.y - frame.slot.h / 2) * H / (H + S)) * 100}%`,
    width: `${frame.slot.w * 100}%`,
    height: `${(frame.slot.h * H / (H + S)) * 100}%`,
  }

  return (
    <div className="dpm">
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      {picked && (
        <CropDialog file={picked} aspect={aspect} outWidth={outWidth} round={circle} type="image/png"
          title="Position your photo" confirmText="Use this photo" onCancel={() => setPicked(null)} onConfirm={onCropped} />
      )}

      <div className="dpm__preview" style={{ aspectRatio: `${frame.w} / ${H + S}` }} aria-busy={!tpl && !failed}>
        {failed ? (
          <p className="dpm__fail"><Icon name="warning" size={20} />We couldn&rsquo;t load the design. Refresh the page, or try again later.</p>
        ) : (
          <>
            <canvas ref={preview} className={tpl ? "is-ready" : ""} role="img" aria-label={photo ? "Preview of your DP" : "The event design, with a space for your photo"} />
            {tpl && (
              <button type="button" className={`dpm__slot${circle ? " dpm__slot--circle" : ""}${photo ? " has-photo" : ""}`} style={slotBox} onClick={() => input.current?.click()}>
                <span><Icon name="image" size={18} />{photo ? "Change photo" : "Add your photo"}</span>
              </button>
            )}
          </>
        )}
      </div>

      <div className="dpm__side">
        {done && !photo && (
          <div className="alert alert--ok" role="status"><Icon name="check-circle" /><span><b>Your DP is saved.</b> Look in your downloads or photos. Your photo has been cleared from this page.</span></div>
        )}
        <ol className="dpm__steps">
          <li>
            <span className="dpm__n">1</span>
            <div>
              <b>Add your photo</b>
              <span className="small muted">A clear photo of your face works best.</span>
              <button type="button" className="btn btn--ghost btn--sm btn--plain" onClick={() => input.current?.click()} disabled={!tpl || busy}><Icon name="image" size={18} />{photo ? "Change photo" : "Choose photo"}</button>
            </div>
          </li>
          {frame.name && (
            <li>
              <span className="dpm__n">2</span>
              <label className="field" style={{ flex: 1 }}>
                <b>Your name</b>
                <input value={name} onChange={(e) => setTyped(e.target.value)} maxLength={40} autoComplete="name" placeholder="As you want it on the picture" />
              </label>
            </li>
          )}
          <li>
            <span className="dpm__n">{frame.name ? 3 : 2}</span>
            <div>
              <b>Save it and post it</b>
              <span className="small muted">Put it on your WhatsApp status and tag the host.</span>
              <div className="actions" style={{ gap: 8 }}>
                <button type="button" className="btn btn--primary btn--sm btn--plain" onClick={() => finish("download")} disabled={!photo || busy}>
                  <Icon name="arrow-down" size={18} />{busy ? "Making it…" : "Download DP"}
                </button>
                {share && (
                  <button type="button" className="btn btn--ghost btn--sm btn--plain" onClick={() => finish("share")} disabled={!photo || busy}><Icon name="share" size={18} />Share</button>
                )}
              </div>
            </div>
          </li>
        </ol>
        <p className="dpm__private"><Icon name="lock" size={16} /><span>Your photo stays on your phone. Ganor doesn&rsquo;t upload or keep it, and it&rsquo;s cleared from this page once you download.</span></p>
      </div>
    </div>
  )
}
