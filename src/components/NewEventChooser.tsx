"use client"

import Link from "next/link"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import { useRouter } from "next/navigation"
import { Icon } from "./Icon"
import { RSVP_PLANS, naira } from "@/lib/plans"
import { createClient } from "@/lib/supabase/client"
import { freeLeftLabel, type FreeAllowance } from "@/lib/free-limit"

// true only in the browser after hydration: the server has no document.body to portal into.
const noop = () => () => {}
const useMounted = () => useSyncExternalStore(noop, () => true, () => false)

// "New event" opens this: pick paid tickets or a free RSVP; RSVP shows the plans first.
export function NewEventChooser({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [step, setStep] = useState<"kind" | "plans">("kind")
  const router = useRouter()
  const panel = useRef<HTMLDivElement>(null)
  const [allowance, setAllowance] = useState<FreeAllowance | null>(null)

  // How many free RSVP events the host has left (one at a time, 2 a month).
  useEffect(() => {
    if (!open || step !== "plans") return
    let live = true
    createClient().rpc("free_rsvp_allowance").then(({ data }) => { if (live && data) setAllowance(data as FreeAllowance) })
    return () => { live = false }
  }, [open, step])

  useEffect(() => {
    if (!open) return
    const t = setTimeout(() => panel.current?.querySelector<HTMLElement>("button, a")?.focus(), 30)
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    document.addEventListener("keydown", onKey)
    document.documentElement.classList.add("is-locked")
    return () => { clearTimeout(t); document.removeEventListener("keydown", onKey); document.documentElement.classList.remove("is-locked") }
  }, [open, onClose])

  const mounted = useMounted()
  if (!open || !mounted) return null
  const close = () => { setStep("kind"); onClose() }

  return createPortal(
    <div className="chooser" role="dialog" aria-modal="true" aria-labelledby="chooser-t" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="chooser__panel" ref={panel}>
        <div className="chooser__head">
          {step === "plans" && <button type="button" className="iconbtn" aria-label="Back" onClick={() => setStep("kind")}><span style={{ display: "inline-flex", transform: "rotate(180deg)" }}><Icon name="arrow-right" size={20} /></span></button>}
          <div>
            <b id="chooser-t">{step === "kind" ? "What kind of event?" : "RSVP plans, per event"}</b>
            <small>{step === "kind" ? "You can add more ticket types later." : "Pick the size of your guest list. You can change it any time before you pay."}</small>
          </div>
          <button type="button" className="burger burger--x chooser__x" aria-label="Close" onClick={close}><i /><i /></button>
        </div>

        {step === "kind" ? (
          <div className="chooser__kinds">
            <button type="button" className="kind" onClick={() => setStep("plans")}>
              <span className="kind__ic kind__ic--green"><Icon name="users" size={26} /></span>
              <b>Free RSVP</b>
              <small>Guests register for free with name, phone and a few questions. Free up to 30 guests; bigger events from ₦50,000.</small>
              <span className="kind__go">See plans <Icon name="arrow-right" size={16} /></span>
            </button>
            <Link href="/dashboard/events/new?kind=paid" className="kind" onClick={close}>
              <span className="kind__ic"><Icon name="ticket" size={26} /></span>
              <b>Paid tickets</b>
              <small>Sell tickets by card, transfer or USSD. Ganor takes 6% + ₦100 per paid ticket, payment gateway included. No other charges.</small>
              <span className="kind__go">Create event <Icon name="arrow-right" size={16} /></span>
            </Link>
          </div>
        ) : (
          <div className="plans">
            {RSVP_PLANS.map((p) => {
              const locked = p.price === 0 && allowance !== null && !allowance.can_create
              return (
              <div key={p.id} className={`plan${p.popular ? " plan--pick" : ""}${locked ? " plan--locked" : ""}`}>
                <div className="plan__top"><b>{p.name}</b>{p.popular && <span className="badge badge--ok">Popular</span>}</div>
                <p className="plan__price">{naira(p.price)}<small>{p.price ? " per event" : " forever"}</small></p>
                <ul>{p.perks.map((k) => <li key={k}><Icon name="check-circle" size={16} />{k}</li>)}</ul>
                {p.price === 0 && allowance && (
                  <p className={`plan__note small${locked ? "" : " muted"}`}>
                    {locked
                      ? allowance.active ? `${allowance.active.title} is still running. Choose a plan, or try again later.` : "Free events used for now. Choose a plan, or try again later."
                      : `${freeLeftLabel(allowance)}. One at a time.`}
                  </p>
                )}
                <button type="button" className={`btn btn--sm ${p.popular ? "btn--primary" : "btn--ghost btn--plain"}`} onClick={() => { close(); router.push(`/dashboard/events/new?kind=rsvp&plan=${p.id}`) }}>
                  <span>{p.price ? `Choose ${p.name}` : locked ? "Why it's locked" : "Start free"}</span>{p.popular && <span className="btn__arrow" aria-hidden="true"><Icon name="arrow" /></span>}
                </button>
              </div>
              )
            })}
            <p className="plans__note small muted">Free needs no payment or bank details: one free event at a time, up to 2 a month. Paid plans are one payment per event, made when you publish. Guests always RSVP for free.</p>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
