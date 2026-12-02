import { createClient } from "@supabase/supabase-js"
import { validPaystackSignature } from "@/lib/paystack-signature"
import { rsvpKey } from "@/lib/rsvp-guard"
import type { Database } from "@/lib/database.types"

// Paystack webhook (set this URL in the Paystack dashboard when checkout goes live).
// 1. The signature must match the raw body, or nothing happens.
// 2. The transaction is fetched again from Paystack, so only what Paystack itself reports counts.
// 3. The database marks the order paid only if the amount and currency match it exactly, once
//    per reference; repeat deliveries are answered 200 and change nothing.
// A 5xx answer makes Paystack retry later; anything already handled answers 200.
const MAX_BODY = 100_000
const secret = () => process.env.PAYSTACK_SECRET_KEY?.trim() || null

type ChargeData = { reference?: string; amount?: number; currency?: string; status?: string }

export async function POST(request: Request) {
  const key = secret()
  if (!key) return Response.json({ error: "Not configured" }, { status: 503 })
  const raw = await request.text()
  if (raw.length > MAX_BODY) return Response.json({ error: "Too large" }, { status: 413 })
  if (!validPaystackSignature(raw, request.headers.get("x-paystack-signature"), key)) {
    return Response.json({ error: "Bad signature" }, { status: 401 })
  }

  let body: { event?: string; data?: ChargeData }
  try {
    body = JSON.parse(raw)
  } catch {
    return Response.json({ error: "Bad body" }, { status: 400 })
  }
  // Only successful charges change anything for now; other events are acknowledged.
  if (body.event !== "charge.success") return Response.json({ received: true })
  const reference = String(body.data?.reference ?? "")
  if (!/^[A-Za-z0-9._=-]{1,120}$/.test(reference)) return Response.json({ error: "Bad reference" }, { status: 400 })

  // Re-check with Paystack rather than trusting the webhook body's amount.
  let tx: ChargeData | undefined
  try {
    const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) return Response.json({ error: "Verify failed" }, { status: 502 })
    tx = ((await res.json()) as { data?: ChargeData }).data
  } catch {
    return Response.json({ error: "Verify failed" }, { status: 502 })
  }
  if (!tx || tx.status !== "success" || tx.reference !== reference || typeof tx.amount !== "number") {
    return Response.json({ received: true, outcome: "not_successful" })
  }

  const supabase = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: outcome, error } = await supabase.rpc("paystack_charge_success", {
    p_key: rsvpKey(),
    p_reference: reference,
    p_amount_kobo: tx.amount,
    p_currency: String(tx.currency ?? ""),
  })
  if (error) return Response.json({ error: "Not recorded" }, { status: 500 })
  return Response.json({ received: true, outcome })
}
