"use client"

import { useState } from "react"
import { Icon } from "@/components/Icon"
import { ConfirmButton } from "@/components/ConfirmButton"
import { markRefunded } from "../actions"

export type SaleRow = { id: string; buyer: string; line: string; amount: string; sub: string; refunded: boolean; cancelled: boolean; sendBack: string }

// Recent sales: the latest 10, then 10 more per tap.
export function SalesList({ rows, step = 10 }: { rows: SaleRow[]; step?: number }) {
  const [shown, setShown] = useState(step)
  const left = rows.length - shown
  return (
    <>
      <ul className="card wtx" data-reveal>
        {rows.slice(0, shown).map((o) => (
          <li key={o.id} className={o.refunded ? "is-refunded" : ""}>
            <span className={`wtx__ic${o.refunded ? " wtx__ic--bad" : ""}`} aria-hidden="true"><Icon name={o.refunded ? "receipt" : "ticket"} size={18} /></span>
            <span className="wtx__main"><b>{o.buyer}</b><small>{o.line}</small></span>
            <span className="wtx__amt"><b>{o.amount}</b><small>{o.sub}</small></span>
            {!o.refunded && (
              <details className="wtx__refund">
                <summary>Refund</summary>
                <form action={markRefunded} className="stack" style={{ gap: 10 }}>
                  <input type="hidden" name="order_id" value={o.id} />
                  <p className="small muted">Send {o.buyer.split(/\s+/)[0]} {o.sendBack} from your bank first{o.cancelled ? ", everything they paid" : ", the ticket price"}. Then mark it here: {o.cancelled ? "we email them, and Ganor sends its fee back to your payout account." : "their ticket stops working, the place goes back on sale and we email them. The Ganor fee stays with Ganor unless you cancel the event."}</p>
                  <div><ConfirmButton confirmText="Tap again: money sent" pendingText="Saving…">I&rsquo;ve refunded them</ConfirmButton></div>
                </form>
              </details>
            )}
          </li>
        ))}
      </ul>
      {left > 0 && (
        <button type="button" className="btn btn--ghost btn--sm btn--plain wtx__more" onClick={() => setShown((n) => n + step)}>
          <Icon name="arrow-down" size={16} />Show {Math.min(step, left)} more <small>({left} left)</small>
        </button>
      )}
    </>
  )
}
