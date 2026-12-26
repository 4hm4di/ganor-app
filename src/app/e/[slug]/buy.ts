"use server"

import { redirect } from "next/navigation"
import { publicClient } from "@/lib/supabase/public"
import { checkStamp, deviceKey, netKey, rsvpKey, siteOrigin } from "@/lib/rsvp-guard"
import { payMode, startPayment } from "@/lib/paystack"
import { flash } from "@/lib/flash"
import { isHuman } from "@/lib/human"
import { mayTry } from "@/lib/tryLimit"
import { TURNSTILE_FIELD } from "@/lib/turnstile"

export type BuyState = { status: "idle" | "error"; message?: string; values?: Record<string, string> }

// Paid tickets. The database works out the price and holds the places for 20 minutes; the guest then pays on
// Paystack's own page, so card details never touch Ganor.
export async function buyTickets(_prev: BuyState, fd: FormData): Promise<BuyState> {
  const values: Record<string, string> = {}
  fd.forEach((v, k) => { if (typeof v === "string" && !k.startsWith("$")) values[k] = v })
  const keep = { ...values }
  delete keep.stamp
  delete keep[TURNSTILE_FIELD]
  const fail = async (message: string): Promise<BuyState> => { await flash("error", message); return { status: "error", message, values: keep } }
  if (values.website) return fail("Something went wrong. Try again.") // honeypot for bots
  const mode = payMode()
  if (!mode || !rsvpKey()) return fail("Payments are paused for a moment. Try again later.")
  const stamp = checkStamp(values.event_id ?? "", values.stamp ?? "")
  if (stamp === "fast") return fail("That was quick! Check your details and press Pay again.")
  if (stamp === "stale") return fail("This page has been open a long time. Refresh it and try again.")
  if (stamp === "bad") return fail("Refresh the page and try again.")
  if (!(await isHuman(values[TURNSTILE_FIELD])) && !((await mayTry("UNSURE_LIMIT")) && (await mayTry("UNSURE_EVENT_LIMIT", `event:${values.event_id}`))))
    return fail("A lot of people are buying right now. Wait a minute and try again.")

  const items = Object.entries(values).filter(([k, v]) => /^q_[0-9a-f-]{36}$/.test(k) && /^[1-9]\d?$/.test(v)).map(([k, v]) => ({ id: k.slice(2), qty: Number(v) }))
  if (!items.length) return fail("Choose at least one ticket.")
  const { data, error } = await publicClient().rpc("checkout_start", {
    p_key: rsvpKey(), p_mode: mode, p_event: values.event_id ?? "", p_items: items,
    p_name: values.name ?? "", p_phone: values.phone ?? "", p_email: values.email ?? "",
    p_device: await deviceKey(), p_net: await netKey(),
  })
  if (error) return fail(error.code === "P0001" && error.message.length < 160 ? error.message : "We couldn't start your payment. Try again later.")
  const c = data as { reference: string; total_kobo: number; ganor_kobo: number; subaccount: string; email: string; title: string; slug: string; tickets: number }
  const origin = await siteOrigin()
  const url = await startPayment({
    reference: c.reference, amountKobo: c.total_kobo, email: c.email, phone: values.phone,
    callback: `${origin}/pay/${c.reference}`, cancel: `${origin}/e/${c.slug}#tickets`,
    label: `${c.tickets} ${c.tickets === 1 ? "ticket" : "tickets"} · ${c.title}`.slice(0, 120),
    split: { subaccount: c.subaccount, ganorKobo: c.ganor_kobo },
  })
  if (!url) return fail("We couldn't open the payment page. You haven't been charged. Try again later.")
  redirect(url)
}
