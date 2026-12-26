"use client"

import { useEffect, useRef, useState } from "react"
import { Icon } from "@/components/Icon"
import { SubmitButton } from "@/components/SubmitButton"
import { createClient } from "@/lib/supabase/client"
import type { FreeAllowance } from "@/lib/free-limit"
import { RSVP_PLANS, naira, planById } from "@/lib/plans"
import { changePlan } from "../../actions"

// Changing the plan of an event that hasn't been paid for. Picking one shows what changes first;
// nothing happens until the host presses the button under it, so a wrong tap costs nothing.
export function PlanPicker({ eventId, current, questions, hasDp, hasFloor, live, full }: { eventId: string; current: string; questions: string[]; hasDp: boolean; hasFloor: boolean; live: boolean; full: boolean }) {
  const [picked, setPicked] = useState<string | null>(null)
  const [allowance, setAllowance] = useState<FreeAllowance | null>(null)
  const summary = useRef<HTMLDivElement>(null)
  const now = planById(current)

  // Free has its own rule (one free event at a time), so say so before the host tries.
  useEffect(() => {
    if (now.price === 0) return
    let on = true
    createClient().rpc("free_rsvp_allowance").then(({ data }) => { if (on && data) setAllowance(data as FreeAllowance) })
    return () => { on = false }
  }, [now.price])
  useEffect(() => { if (picked) summary.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }) }, [picked])

  const to = picked ? planById(picked) : null
  const dropped = to ? questions.slice(to.questions) : []
  const other = allowance?.active && allowance.active.id !== eventId ? allowance.active.title : null
  const blocked = to?.price === 0 && other

  return (
    <div className="upg">
      <div className="upg__plans" role="group" aria-label="Plans">
        {RSVP_PLANS.filter((p) => p.id !== now.id).map((p) => (
          <button key={p.id} type="button" aria-pressed={picked === p.id} onClick={() => setPicked(picked === p.id ? null : p.id)}
            className={`upg__opt${picked === p.id ? " is-on" : full && !picked && p.popular ? " is-hot" : ""}`}>
            <b>{p.name}</b><span>{p.price ? naira(p.price) : "₦0"}</span><small>Up to {p.cap.toLocaleString("en-NG")} guests</small>
          </button>
        ))}
      </div>
      {to && (
        <div className="upg__sum" ref={summary} role="status">
          <b>{now.name} to {to.name}</b>
          <ul>
            <li><Icon name="users" size={16} />{live && to.price > 0 ? `Up to ${to.cap.toLocaleString("en-NG")} guests once it's paid. Until then you stay on 30.` : `Up to ${to.cap.toLocaleString("en-NG")} guests`}</li>
            <li><Icon name="wallet" size={16} />{to.price ? `${naira(to.price)}, one payment for this event` : "Nothing to pay"}</li>
            {dropped.length > 0 && <li className="is-warn"><Icon name="warning" size={16} />{dropped.length === 1 ? "This question will be removed: " : `These ${dropped.length} questions will be removed: `}{dropped.join(", ")}</li>}
            {to.price === 0 && (hasDp || hasFloor) && <li className="is-warn"><Icon name="warning" size={16} />{hasDp && hasFloor ? "Get DP and your floor plan" : hasDp ? "Get DP" : "Your floor plan"} won&rsquo;t show to guests. We keep {hasDp && hasFloor ? "them" : "it"} in case you move up again.</li>}
            {blocked && <li className="is-warn"><Icon name="warning" size={16} />{other} is still running on the Free plan, and you can have one free event at a time.</li>}
          </ul>
          <form action={changePlan} className="actions" style={{ gap: 8 }}>
            <input type="hidden" name="event_id" value={eventId} />
            <input type="hidden" name="plan" value={to.id} />
            {!blocked && <SubmitButton size="sm" pendingText="Changing plan…">{to.price ? `Switch to ${to.name}` : "Switch to Free"}</SubmitButton>}
            <button type="button" className="btn btn--ghost btn--sm btn--plain" onClick={() => setPicked(null)}>Keep {now.name}</button>
          </form>
        </div>
      )}
    </div>
  )
}
