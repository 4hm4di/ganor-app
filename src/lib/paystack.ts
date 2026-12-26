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
