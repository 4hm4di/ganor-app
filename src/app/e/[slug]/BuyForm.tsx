"use client"

import { useActionState, useRef, useState } from "react"
import { buyTickets, type BuyState } from "./buy"
import { Icon } from "@/components/Icon"
import { SubmitButton } from "@/components/SubmitButton"
import { HumanCheck, waitForAnswer } from "@/components/HumanCheck"
import { TURNSTILE_FIELD } from "@/lib/turnstile"
import { feeKobo, formatNaira } from "@/lib/ganor"

export type BuyOption = { id: string; name: string; description: string; price: number; left: number; max: number; on: boolean }

// Choose tickets, give your details, pay on Paystack. The total here is worked out the same way as the database does it,
// and the database's figure is the one that's charged.
export function BuyForm({ eventId, options, stamp, buyerPays, test, feeNote }: { eventId: string; options: BuyOption[]; stamp: string; buyerPays: boolean; test: boolean; feeNote: string }) {
  const humanRef = useRef("")
  const [state, action] = useActionState<BuyState, FormData>(async (prev, fd) => {
    fd.set(TURNSTILE_FIELD, await waitForAnswer(humanRef))
    return buyTickets(prev, fd)
  }, { status: "idle" })
  const open = options.filter((o) => o.on && o.left > 0)
  const [qty, setQty] = useState<Record<string, number>>(() => (open.length === 1 ? { [open[0].id]: 1 } : {}))
  const set = (o: BuyOption, n: number) => setQty((q) => ({ ...q, [o.id]: Math.max(0, Math.min(n, o.max, o.left)) }))
  const count = open.reduce((n, o) => n + (qty[o.id] ?? 0), 0)
  const tickets = open.reduce((n, o) => n + (qty[o.id] ?? 0) * o.price, 0)
  const fees = buyerPays ? open.reduce((n, o) => n + (qty[o.id] ?? 0) * feeKobo(o.price), 0) : 0
  const v = state.values ?? {}

  return (
    <form action={action} className="rsvpf buy" noValidate>
      <input type="hidden" name="event_id" value={eventId} />
      <input type="hidden" name="stamp" value={stamp} />
      <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: "absolute", left: "-9999px", width: 1, height: 1 }} />
      {test && <div className="alert alert--warn" role="status"><Icon name="info" /><span><b>Test mode.</b> No real money moves. Pick a test card on the payment page.</span></div>}
      <div className="tt">
        {options.map((o) => {
          const n = qty[o.id] ?? 0, out = o.left <= 0 || !o.on
          return (
            <div className={`tt__row buy__row${n ? " is-on" : ""}`} key={o.id}>
              <div>
                <div className="tt__name">{o.name}</div>
                <div className="buy__price">{formatNaira(o.price)}{buyerPays && <> <small>+ {formatNaira(feeKobo(o.price))} fee</small></>}</div>
                {(out || o.description || o.left <= 20) && <div className="tt__meta">{out ? (o.left <= 0 ? "Sold out" : "Not on sale") : [o.description, o.left <= 20 && `${o.left} left`].filter(Boolean).join(" · ")}</div>}
              </div>
              {!out && (
                <div className="qty" role="group" aria-label={`How many ${o.name}`}>
                  <button type="button" onClick={() => set(o, n - 1)} disabled={n === 0} aria-label={`One less ${o.name}`}>&minus;</button>
                  <output aria-live="polite">{n}</output>
                  <button type="button" onClick={() => set(o, n + 1)} disabled={n >= Math.min(o.max, o.left)} aria-label={`One more ${o.name}`}>+</button>
                  <input type="hidden" name={`q_${o.id}`} value={n} />
                </div>
              )}
            </div>
          )
        })}
      </div>
      {open.length > 0 && (
        <>
          <label className="field"><span className="field__label">Full name</span>
            <input name="name" required minLength={2} maxLength={80} autoComplete="name" defaultValue={v.name ?? ""} />
          </label>
          <label className="field"><span className="field__label">Phone number</span>
            <input name="phone" type="tel" required inputMode="tel" autoComplete="tel" defaultValue={v.phone ?? ""} placeholder="0803 123 4567" />
            <span className="field__hint">The host uses this to reach you about the event.</span>
          </label>
          <label className="field"><span className="field__label">Email</span>
            <input name="email" type="email" required maxLength={254} inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} defaultValue={v.email ?? ""} placeholder="you@example.com" />
            <span className="field__hint">Your ticket and receipt go here.</span>
          </label>
          <dl className="buy__sum">
            <div><dt>{count ? `${count} ${count === 1 ? "ticket" : "tickets"}` : "Tickets"}</dt><dd>{count ? formatNaira(tickets) : "₦0"}</dd></div>
            {buyerPays && count > 0 && <div><dt>Ticket fee</dt><dd>{formatNaira(fees)}</dd></div>}
            <div className="is-total"><dt>Total</dt><dd>{count ? formatNaira(tickets + fees) : "₦0"}</dd></div>
          </dl>
          {state.status === "error" && <div className="alert alert--error" role="alert"><Icon name="warning" /><span>{state.message}</span></div>}
          <div className="rsvpf__send">
            <HumanCheck answerRef={humanRef} round={state} />
            <SubmitButton block pendingText="Opening the payment page…" disabled={!count}>{count ? `Pay ${formatNaira(tickets + fees)}` : "Choose a ticket"}</SubmitButton>
          </div>
          <p className="small muted">Card, transfer or USSD on our payment partner&rsquo;s secure page. {feeNote} Refunds are handled by the host: see the <a href="https://ganor.ng/refunds.html">refund policy</a> and <a href="https://ganor.ng/privacy.html">privacy policy</a>.</p>
        </>
      )}
    </form>
  )
}
