import "server-only"
import { publicClient } from "./supabase/public"
import { verifyPayment } from "./paystack"
import { rsvpKey, siteOrigin } from "./rsvp-guard"
import { sendTicketEmail } from "./mail"
import { formatDate, formatNaira, formatTime } from "./ganor"

export const REFERENCE = /^GN[RP]-[0-9A-F]{24}$/

export type PayResult = {
  kind: "tickets" | "plan"
  status: "pending" | "paid" | "refunded" | "cancelled"
  received: boolean // the money came in, even if there was no ticket left to give
  total_kobo: number
  event: { title: string; slug: string; starts_at: string; venue: string }
  event_id?: string
  name?: string
  phone?: string
  email?: string
  view_token?: string | null
  host_whatsapp?: string | null
  items?: { name: string; qty: number }[]
  codes?: string[]
}

export async function payResult(reference: string): Promise<PayResult | null> {
  const { data, error } = await publicClient().rpc("checkout_result", { p_key: rsvpKey(), p_reference: reference })
  if (error) throw new Error(`Checkout lookup failed: ${error.message}`)
  return data as PayResult | null
}

// Asks Paystack what happened to a payment and records it. Used by the webhook and by the page the guest comes back to;
// whichever is first issues the tickets and sends the email, and the other changes nothing.
// "retry": Paystack or the database didn't answer. "unpaid": no successful payment (yet).
export async function settlePayment(reference: string): Promise<{ outcome: string; charge?: string }> {
  const tx = await verifyPayment(reference)
  if (tx === "unknown") return { outcome: "unpaid" }
  if (!tx) return { outcome: "retry" }
  if (tx.status !== "success") return { outcome: "unpaid", charge: tx.status }
  const { data, error } = await publicClient().rpc("paystack_charge_success", { p_key: rsvpKey(), p_reference: reference, p_amount_kobo: tx.amount, p_currency: String(tx.currency ?? "") })
  if (error) {
    console.error("Payment not recorded:", reference, error.message)
    return { outcome: "retry" }
  }
  if (data === "paid" && reference.startsWith("GNR-")) await emailTickets(reference)
  return { outcome: String(data) }
}

async function emailTickets(reference: string) {
  const r = await payResult(reference).catch(() => null)
  if (!r?.email || !r.view_token) return
  const n = r.codes?.length ?? 1
  await sendTicketEmail({
    to: r.email, name: r.name ?? "", event: r.event.title,
    when: `${formatDate(r.event.starts_at, { weekday: "short", day: "numeric", month: "short", year: "numeric" })} · ${formatTime(r.event.starts_at)}`,
    venue: r.event.venue, ticket: (r.items ?? []).map((i) => (i.qty > 1 ? `${i.qty} × ${i.name}` : i.name)).join(", "),
    code: (r.codes ?? []).join(", "), link: `${await siteOrigin()}/t/${r.view_token}`, paid: formatNaira(r.total_kobo), count: n,
  })
}
