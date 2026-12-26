import "server-only"
import { NG_BANKS, type Bank } from "@/lib/banks"

// Paystack calls made from the server. The secret key lives only in Cloudflare (PAYSTACK_SECRET_KEY);
// until it's added, the bank list falls back to the built-in one and account names are typed by hand.
const API = "https://api.paystack.co"
const key = () => process.env.PAYSTACK_SECRET_KEY?.trim() || null
export const canResolve = () => key() !== null

type PaystackBank = { name: string; code: string; active: boolean; is_deleted: boolean | null; type: string; currency: string }

// Every Nigerian bank Paystack can settle to (its list comes from the NIBSS bank directory), refreshed daily.
export async function listBanks(): Promise<Bank[]> {
  const k = key()
  if (!k) return NG_BANKS
  try {
    const out = new Map<string, Bank>()
    let next: string | null = null
    for (let page = 0; page < 6; page++) {
      const url = `${API}/bank?country=nigeria&currency=NGN&use_cursor=true&perPage=100${next ? `&next=${encodeURIComponent(next)}` : ""}`
      const res = await fetch(url, { headers: { Authorization: `Bearer ${k}` }, next: { revalidate: 86400 }, signal: AbortSignal.timeout(6000) })
      if (!res.ok) break
      const body = (await res.json()) as { data?: PaystackBank[]; meta?: { next?: string | null } }
      for (const b of body.data ?? []) {
        if (!b.active || b.is_deleted || b.type !== "nuban" || !/^[0-9A-Za-z]{3,12}$/.test(b.code) || out.has(b.code)) continue
        out.set(b.code, { code: b.code, name: b.name.trim() })
      }
      next = body.meta?.next ?? null
      if (!next) break
    }
    return out.size > 20 ? [...out.values()].sort((a, b) => a.name.localeCompare(b.name)) : NG_BANKS
  } catch {
    return NG_BANKS
  }
}

export async function findBank(code: string): Promise<Bank | null> {
  return (await listBanks()).find((b) => b.code === code) ?? NG_BANKS.find((b) => b.code === code) ?? null
}

export type Resolved = { status: "found"; name: string } | { status: "notfound" } | { status: "unavailable" }

// Name enquiry: asks the bank, through Paystack, whose name is on this account.
export async function resolveAccount(bankCode: string, accountNumber: string): Promise<Resolved> {
  const k = key()
  if (!k || !/^\d{10}$/.test(accountNumber) || !/^[0-9A-Za-z]{3,12}$/.test(bankCode)) return { status: "unavailable" }
  try {
    const res = await fetch(`${API}/bank/resolve?account_number=${accountNumber}&bank_code=${encodeURIComponent(bankCode)}`, {
      headers: { Authorization: `Bearer ${k}` }, cache: "no-store", signal: AbortSignal.timeout(10000),
    })
    if (res.status === 422 || res.status === 400 || res.status === 404) return { status: "notfound" }
    if (!res.ok) return { status: "unavailable" }
    const body = (await res.json()) as { status?: boolean; data?: { account_name?: string } }
    const name = body.data?.account_name?.replace(/\s+/g, " ").trim()
    return body.status && name ? { status: "found", name: name.slice(0, 100) } : { status: "notfound" }
  } catch {
    return { status: "unavailable" }
  }
}

// ---------- Checkout ----------
export type PayMode = "test" | "live"
export function payMode(): PayMode | null {
  const k = key()
  return k?.startsWith("sk_test_") ? "test" : k?.startsWith("sk_live_") ? "live" : null
}

type Answer<T> = { ok: true; data: T } | { ok: false; message: string }
async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<Answer<T>> {
  const k = key()
  if (!k) return { ok: false, message: "Payments aren't set up yet" }
  try {
    const res = await fetch(`${API}${path}`, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${k}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    })
    const body = (await res.json().catch(() => null)) as { status?: boolean; message?: string; data?: T } | null
    if (!res.ok || !body?.status || body.data === undefined) {
      console.error("Paystack said no:", path.split("?")[0], res.status, body?.message)
      return { ok: false, message: String(body?.message ?? "No answer") }
    }
    return { ok: true, data: body.data }
  } catch (e) {
    console.error("Paystack didn't answer:", path.split("?")[0], e instanceof Error ? e.message : e)
    return { ok: false, message: "No answer" }
  }
}

// Opens a payment page for this exact amount. With `split`, the host's share settles straight to their bank and
// `ganorKobo` stays with Ganor, which also pays the gateway's charge out of it.
export async function startPayment(p: { reference: string; amountKobo: number; email: string; callback: string; cancel: string; label: string; phone?: string; split?: { subaccount: string; ganorKobo: number } }) {
  const r = await call<{ authorization_url: string }>("/transaction/initialize", {
    method: "POST",
    body: {
      reference: p.reference, amount: p.amountKobo, currency: "NGN", email: p.email, callback_url: p.callback,
      channels: ["card", "bank_transfer", "ussd", "bank"],
      ...(p.split ? { subaccount: p.split.subaccount, transaction_charge: p.split.ganorKobo, bearer: "account" } : {}),
      metadata: {
        cancel_action: p.cancel,
        custom_fields: [{ display_name: "For", variable_name: "for", value: p.label }, ...(p.phone ? [{ display_name: "Phone", variable_name: "phone", value: p.phone }] : [])],
      },
    },
  })
  return r.ok && /^https:\/\/checkout\.paystack\.com\//.test(r.data.authorization_url) ? r.data.authorization_url : null
}

export type Charge = { reference: string; status: string; amount: number; currency: string }
export async function verifyPayment(reference: string): Promise<Charge | "unknown" | null> {
  const r = await call<Charge>(`/transaction/verify/${encodeURIComponent(reference)}`)
  if (r.ok) return r.data.reference === reference && typeof r.data.amount === "number" ? r.data : null
  return /not found/i.test(r.message) ? "unknown" : null
}

// The host's own payout line at Paystack. The real split is set on each payment; the percentage is only Paystack's required default.
export async function createSubaccount(p: { businessName: string; bankCode: string; accountNumber: string; hostId: string; email?: string | null }) {
  return call<{ subaccount_code: string }>("/subaccount", {
    method: "POST",
    body: { business_name: p.businessName, settlement_bank: p.bankCode, bank_code: p.bankCode, account_number: p.accountNumber, percentage_charge: 6, description: `Ganor host ${p.hostId}`, ...(p.email ? { primary_contact_email: p.email } : {}) },
  })
}
