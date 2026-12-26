import { validPaystackSignature } from "@/lib/paystack-signature"
import { publicClient } from "@/lib/supabase/public"
import { rsvpKey } from "@/lib/rsvp-guard"
import { REFERENCE, settlePayment } from "@/lib/payments"

// Paystack webhook. Set this URL in the Paystack dashboard, once for test and once for live.
// 1. The signature must match the raw body, or nothing happens.
// 2. The payment is fetched again from Paystack, so only what Paystack itself reports counts.
// 3. The database issues tickets only if the amount and currency match the order exactly, once per reference.
// A 5xx answer makes Paystack retry later; anything already handled answers 200.
const MAX_BODY = 100_000
const secret = () => process.env.PAYSTACK_SECRET_KEY?.trim() || null

type Data = { reference?: string; amount?: number; transaction?: { reference?: string; amount?: number }; transaction_reference?: string }

export async function POST(request: Request) {
  const key = secret()
  if (!key) return Response.json({ error: "Not configured" }, { status: 503 })
  const raw = await request.text()
  if (raw.length > MAX_BODY) return Response.json({ error: "Too large" }, { status: 413 })
  if (!validPaystackSignature(raw, request.headers.get("x-paystack-signature"), key)) {
    return Response.json({ error: "Bad signature" }, { status: 401 })
  }

  let body: { event?: string; data?: Data }
  try {
    body = JSON.parse(raw)
  } catch {
    return Response.json({ error: "Bad body" }, { status: 400 })
  }
  const kind = String(body.event ?? "")
  const reference = String(body.data?.reference ?? body.data?.transaction?.reference ?? body.data?.transaction_reference ?? "")

  // Disputes and refunds are written down for HQ; nothing changes by itself.
  if (/^(charge\.dispute|refund)\./.test(kind)) {
    const { error } = await publicClient().rpc("paystack_note", { p_key: rsvpKey(), p_reference: reference, p_kind: kind, p_amount_kobo: Math.round(Number(body.data?.amount ?? body.data?.transaction?.amount ?? 0)) || 0 })
    return error ? Response.json({ error: "Not recorded" }, { status: 500 }) : Response.json({ received: true })
  }
  // Payments that didn't come from Ganor's checkout (a payment page, say) are acknowledged and left alone.
  if (kind !== "charge.success" || !REFERENCE.test(reference)) return Response.json({ received: true })
  const { outcome } = await settlePayment(reference)
  if (outcome === "retry") return Response.json({ error: "Try again" }, { status: 502 })
  return Response.json({ received: true, outcome })
}
