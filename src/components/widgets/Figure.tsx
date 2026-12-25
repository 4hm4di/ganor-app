"use client"

import { useLayoutEffect, useRef, useState } from "react"
import { CountUp } from "./CountUp"

const full = (n: number) => n.toLocaleString("en-NG")
const compact = new Intl.NumberFormat("en-NG", { notation: "compact", maximumFractionDigits: 1 })
const short = (n: number) => (Math.abs(n) >= 10_000 ? compact.format(n) : full(n))

const PROBE = 40 // px size the hidden copies are measured at (.fig__probe)
const px = (v: string, fallback: number) => Number.parseFloat(v) || fallback

// A headline number that always fits its card. Hidden copies of the full and the short form (₦958.8M)
// are measured in the real font, then the number gets the biggest size that fits the space, up to the
// card's --fig-max. If the full number would come out much smaller than its neighbours, the short form
// is shown instead; the full value stays in the title and the screen-reader label. Until it has been
// measured, CSS makes a safe guess from the character count.
export function Figure({ value, naira = false, suffix = "" }: { value: number; naira?: boolean; suffix?: string }) {
  const prefix = naira ? "₦" : ""
  const text = prefix + full(value) + suffix
  const brief = prefix + short(value) + suffix
  const wrap = useRef<HTMLSpanElement>(null)
  const long = useRef<HTMLSpanElement>(null)
  const tight = useRef<HTMLSpanElement>(null)
  const [fit, setFit] = useState<{ size: number; brief: boolean } | null>(null)

  useLayoutEffect(() => {
    const box = wrap.current?.parentElement
    if (!box || !long.current || !tight.current) return
    const check = () => {
      const cs = getComputedStyle(box)
      const room = box.clientWidth - px(cs.paddingLeft, 0) - px(cs.paddingRight, 0)
      if (room <= 0 || !long.current || !tight.current) return
      const max = px(cs.getPropertyValue("--fig-max"), 34)
      // A little spare: each rolling digit is rounded to its own box, which adds up at small sizes.
      const sizeFor = (el: HTMLElement) => Math.floor(Math.min(max, ((room * 0.97 - 1) / Math.max(1, el.offsetWidth)) * PROBE) * 2) / 2
      const whole = sizeFor(long.current)
      const useBrief = text !== brief && whole < Math.max(max * 0.68, 12.5)
      const size = useBrief ? sizeFor(tight.current) : whole
      setFit((f) => (f && f.size === size && f.brief === useBrief ? f : { size, brief: useBrief }))
    }
    check()
    const ro = new ResizeObserver(check)
    ro.observe(box)
    // The display font can arrive after the first measure.
    let on = true
    document.fonts?.ready.then(() => { if (on) check() })
    return () => { on = false; ro.disconnect() }
  }, [text, brief])

  const cut = fit?.brief ?? false
  return (
    <span ref={wrap} className="fig" title={cut ? text : undefined} style={{ "--len": (cut ? brief : text).length, ...(fit ? { fontSize: `${fit.size}px` } : {}) } as React.CSSProperties}>
      <span ref={long} className="fig__probe" aria-hidden="true">{text}</span>
      <span ref={tight} className="fig__probe" aria-hidden="true">{brief}</span>
      <CountUp value={value} prefix={prefix} format={(n) => (cut ? short(n) : full(n)) + suffix} label={text} />
    </span>
  )
}
