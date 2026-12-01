"use client"

import { useEffect, useState } from "react"
import { Icon } from "@/components/Icon"

// Phones only (CSS hides it from 900px, where tickets sit in the sidebar): a bar fixed to the
// bottom with the price and one button that jumps to the ticket section. It slides away while
// the ticket section itself is on screen, so it never covers the form.
export function TicketBar({ label, price, note }: { label: string; price: string; note?: string }) {
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    const target = document.getElementById("tickets")
    if (!target || !("IntersectionObserver" in window)) return
    const io = new IntersectionObserver(([e]) => setHidden(e.isIntersecting), { rootMargin: "0px 0px -20% 0px" })
    io.observe(target)
    return () => io.disconnect()
  }, [])
  return (
    <div className={`tbar${hidden ? " is-away" : ""}`} aria-hidden={hidden || undefined}>
      <div className="tbar__price">
        <b>{price}</b>
        {note && <small>{note}</small>}
      </div>
      <a href="#tickets" className="btn btn--primary tbar__go" tabIndex={hidden ? -1 : undefined}>
        <span>{label}</span><span className="btn__arrow" aria-hidden="true"><Icon name="arrow" /></span>
      </a>
    </div>
  )
}
