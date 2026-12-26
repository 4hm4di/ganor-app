"use client"

import { useActionState } from "react"
import { saveMarketing, type FormState } from "../actions"
import { SubmitButton } from "@/components/SubmitButton"
import { Icon } from "@/components/Icon"

// Off unless the host turns it on.
export function MarketingForm({ on }: { on: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(saveMarketing, { status: "idle" })
  return (
    <form action={action} className="stack">
      <span className="kicker"><Icon name="mail" size={16} />Marketing consent</span>
      <label className="check">
        <input type="checkbox" name="marketing" value="1" defaultChecked={on} key={String(on)} />
        <span>I consent to Ganor sending me marketing emails</span>
      </label>
      <p className="field__hint">Tips for hosts, new features and offers. Untick it any time to stop them. Emails about your events, payments and account always come.</p>
      {state.status === "error" && <div className="alert alert--error" role="alert"><Icon name="warning" /><span>{state.message}</span></div>}
      <div><SubmitButton pendingText="Saving…">Save</SubmitButton></div>
    </form>
  )
}
