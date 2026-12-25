"use client"

import { useActionState } from "react"
import { runAgain, type FormState } from "../../actions"
import { SubmitButton } from "@/components/SubmitButton"
import { Icon } from "@/components/Icon"
import { RSVP_PLANS, naira } from "@/lib/plans"

// An ended event can't be edited. This makes a fresh draft from it, with a new date and its own plan.
export function RunAgain({ id, rsvp, plan, guests }: { id: string; rsvp: boolean; plan: string; guests: number }) {
  const [state, action] = useActionState<FormState, FormData>(runAgain, { status: "idle" })
  const v = state.fields ?? {}
  return (
    <form action={action} className="stack" noValidate>
      <input type="hidden" name="id" value={id} />
      <p className="muted">
        Ended events can&rsquo;t be edited or published again{guests > 0 ? ", so your guest list stays as it was" : ""}. To hold it again, choose a new date. We copy the details, tickets, questions, banner and floor plan into a new draft.
      </p>
      {state.status === "error" && <div className="alert alert--error" role="alert"><Icon name="warning" /><span>{state.message}</span></div>}
      <div className="grid2">
        <label className="field"><span className="field__label">New start</span>
          <input key={`s${v.starts_at ?? ""}`} type="datetime-local" name="starts_at" required autoComplete="off" defaultValue={v.starts_at ?? ""} />
        </label>
        <label className="field"><span className="field__label">New end <small>(optional)</small></span>
          <input key={`e${v.ends_at ?? ""}`} type="datetime-local" name="ends_at" autoComplete="off" defaultValue={v.ends_at ?? ""} />
        </label>
      </div>
      {rsvp && (
        <label className="field"><span className="field__label">RSVP plan</span>
          <select key={`p${v.plan ?? ""}`} name="plan" defaultValue={v.plan ?? plan}>
            {RSVP_PLANS.map((p) => <option key={p.id} value={p.id}>{p.name} · {naira(p.price)} · up to {p.cap.toLocaleString("en-NG")} guests</option>)}
          </select>
          <span className="field__hint">A plan covers one event, so the new one needs its own payment before you publish.</span>
        </label>
      )}
      <div className="actions"><SubmitButton pendingText="Making the new event…" arrow={false}>Run it again</SubmitButton></div>
    </form>
  )
}
