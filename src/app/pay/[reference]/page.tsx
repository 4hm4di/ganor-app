import type { Metadata } from "next"
import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { Icon } from "@/components/Icon"
import { formatNaira } from "@/lib/ganor"
import { payResult, REFERENCE, settlePayment } from "@/lib/payments"
import { mayTry } from "@/lib/tryLimit"
import { PayWait } from "./PayWait"

export const metadata: Metadata = { title: "Your payment", robots: { index: false, follow: false }, referrer: "no-referrer" }

// Where Paystack sends people after paying. Asks Paystack what happened (never trusts the address bar), then opens the
// ticket or the event. A bank transfer can take a minute, so an unfinished payment waits and checks again by itself.
export default async function PayPage({ params }: { params: Promise<{ reference: string }> }) {
  const { reference } = await params
  if (!REFERENCE.test(reference)) notFound()
  let r = await payResult(reference)
  if (!r) notFound()
  let charge = ""
  if (r.status === "pending" && (await mayTry("PAY_LIMIT"))) {
    const s = await settlePayment(reference)
    charge = s.charge ?? ""
    r = (await payResult(reference)) ?? r
  }
  if (r.kind === "plan" && r.status === "paid") redirect(`/dashboard/events/${r.event_id}?paid=1#plan`)
  if (r.kind === "tickets" && (r.status === "paid" || r.status === "refunded") && r.view_token) redirect(`/t/${r.view_token}?paid=1`)

  const back = r.kind === "plan" ? `/dashboard/events/${r.event_id}#plan` : `/e/${r.event.slug}#tickets`
  const owed = r.received && r.status !== "paid"
  const failed = !owed && (charge === "failed" || charge === "reversed")
  return (
    <div className="wrap tpage">
      <div className="card tcard">
        <span className="kicker"><Icon name="wallet" size={18} />Your payment</span>
        {owed ? (
          <>
            <h1 className="tcard__title">We got your payment, but there&rsquo;s no {r.kind === "plan" ? "plan to pay for" : "ticket left"}</h1>
            <div className="alert alert--error" role="alert"><Icon name="warning" /><span>{r.kind === "plan"
              ? <>This event&rsquo;s plan was already paid for, so you&rsquo;re owed {formatNaira(r.total_kobo)} back.</>
              : <>The last places went while your payment was coming through, so you&rsquo;re owed {formatNaira(r.total_kobo)} back.</>}</span></div>
            <p>Email <a href={`mailto:support@ganor.ng?subject=${encodeURIComponent(`Refund for ${reference}`)}`}>support@ganor.ng</a> with the reference <b className="mono">{reference}</b>{r.kind === "tickets" && r.host_whatsapp ? <>, or <a href={`https://wa.me/${r.host_whatsapp}?text=${encodeURIComponent(`Hi, I paid for ${r.event.title} but the tickets had sold out. My payment reference is ${reference}. Please refund me.`)}`} target="_blank" rel="noopener noreferrer">message the host on WhatsApp</a></> : null}. Keep your bank alert.</p>
          </>
        ) : failed ? (
          <>
            <h1 className="tcard__title">That payment didn&rsquo;t go through</h1>
            <p>You haven&rsquo;t been charged for {r.event.title}. If your bank shows a debit, it&rsquo;s normally returned within a working day or two.</p>
          </>
        ) : (
          <>
            <h1 className="tcard__title">Checking your payment</h1>
            <p>{formatNaira(r.total_kobo)} for {r.event.title}. If you paid by transfer, this can take a minute or two. {r.kind === "plan" ? "Your plan starts" : "Your ticket opens here"} as soon as it arrives.</p>
            <PayWait />
            <p className="small muted">You can close this page: {r.kind === "plan" ? "the plan is still marked paid when the money arrives." : <>we&rsquo;ll also email the ticket{r.email ? <> to <b>{r.email}</b></> : null}.</>} Reference <b className="mono">{reference}</b></p>
          </>
        )}
        <div className="actions"><Link href={back} className="btn btn--ghost btn--sm btn--plain">{r.kind === "plan" ? "Back to the event" : owed ? "Event page" : "Didn’t pay? Try again"}</Link></div>
      </div>
    </div>
  )
}
