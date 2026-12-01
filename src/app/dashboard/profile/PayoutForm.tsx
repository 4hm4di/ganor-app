"use client"

import Link from "next/link"
import { useActionState, useEffect, useState } from "react"
import { lookupPayoutAccount, savePayout, type FormState, type LookupResult } from "../actions"
import { POPULAR_BANKS, maskAccount, type Bank } from "@/lib/banks"
import { SubmitButton } from "@/components/SubmitButton"
import { Icon } from "@/components/Icon"
import { Loader } from "@/components/Loader"
import { WalletCard } from "@/components/WalletCard"

export type Payout = {
  account_type: string; business_name: string; bank_code: string; bank_name: string; account_number: string; account_name: string
  settlement_email: string | null; settlement_phone: string | null; status: string; status_note: string | null
} | null

const STATUS: Record<string, { label: string; cls: string; text: string }> = {
  pending: { label: "Being checked", cls: "badge--warn", text: "Ganor is confirming the account name with your bank. Paid tickets go on sale once it matches, and your share of each sale then settles straight to this account." },
  verified: { label: "Verified", cls: "badge--ok", text: "Your share of each paid ticket is split at checkout and settles straight to this account." },
  rejected: { label: "Needs a fix", cls: "badge--bad", text: "These details didn't match. Update them below. Paid tickets stay off sale until they're verified." },
}

const TYPES = [["individual", "Individual"], ["business", "Business"]] as const

export function PayoutForm({ banks, autoName, current, defaultName, defaultEmail, earned }: {
  banks: Bank[]; autoName: boolean; current: Payout; defaultName: string; defaultEmail: string; earned?: { takeHome: number; month: number }
}) {
  const [state, action] = useActionState<FormState, FormData>(savePayout, { status: "idle" })
  const [editing, setEditing] = useState(!current)
  const [seen, setSeen] = useState(state)
  if (state !== seen) { setSeen(state); if (state.status === "ok") setEditing(false) }

  const v = { ...(current ?? {}), ...(state.fields ?? {}) } as Record<string, string>
  const [type, setType] = useState(v.account_type || "individual")
  const [num, setNum] = useState(v.account_number ?? "")
  const [bank, setBank] = useState(v.bank_code ?? "")
  const [results, setResults] = useState<Record<string, LookupResult>>({})

  // Look the name up once both the 10-digit number and the bank are in.
  const q = autoName && /^\d{10}$/.test(num) && bank ? `${bank}:${num}` : null
  const res = q ? results[q] : undefined
  const look: "idle" | "checking" | LookupResult["status"] = !autoName ? "unavailable" : !q ? "idle" : res?.status ?? "checking"
  useEffect(() => {
    if (!q || results[q]) return
    const t = setTimeout(async () => {
      const r = await lookupPayoutAccount(bank, num).catch((): LookupResult => ({ status: "unavailable" }))
      setResults((m) => ({ ...m, [q]: r }))
    }, 350)
    return () => clearTimeout(t)
  }, [q, results, bank, num])

  const st = current ? STATUS[current.status] ?? STATUS.pending : null
  const bankLabel = banks.find((b) => b.code === bank)?.name ?? "your bank"
  const popular = POPULAR_BANKS.map((c) => banks.find((b) => b.code === c)).filter((b): b is Bank => !!b)
  const manual = look === "unavailable" || look === "limited"

  return (
    <div className="stack">
      <div>
        <span className="kicker"><Icon name="wallet" size={16} />Payout account</span>
        <p className="field__hint" style={{ marginTop: 6 }}>Where Ganor sends your ticket money, through Paystack. Only you and Ganor&rsquo;s finance team can see this. Guests never do.</p>
      </div>
      {state.status === "ok" && <div className="alert alert--ok" role="status"><Icon name="check-circle" /><span>{state.message}</span></div>}

      <WalletCard takeHome={earned?.takeHome ?? 0} month={earned?.month} account={current ? { bank_name: current.bank_name, account_number: current.account_number, account_name: current.account_name, status: current.status } : null} />

      {current && !editing && (
        <div className="payout">
          <span className="small muted">{current.account_type === "business" ? "Business" : "Individual"} account · paid as &ldquo;{current.business_name}&rdquo; · {maskAccount(current.account_number)}</span>
          {st && <span className={`small${current.status === "rejected" ? " payout__bad" : " muted"}`}>{current.status === "rejected" && current.status_note ? `Ganor says: ${current.status_note}` : st.text}</span>}
          <div className="actions" style={{ gap: 8 }}>
            <button type="button" className="btn btn--ghost btn--xs btn--plain" onClick={() => setEditing(true)}><Icon name="pen" size={14} />Change payout details</button>
            <Link href="/dashboard/earnings" className="btn btn--ghost btn--xs btn--plain"><Icon name="wallet" size={14} />See earnings</Link>
          </div>
        </div>
      )}

      {editing && (
        <form action={action} className="stack" key={state.fields ? JSON.stringify(state.fields) : "init"} noValidate>
          {state.status === "error" && <div className="alert alert--error" role="alert"><Icon name="warning" /><span>{state.message}</span></div>}

          <fieldset className="field">
            <legend className="field__label">Account type</legend>
            <div className="seg">
              {TYPES.map(([k, l]) => (
                <label key={k} className={`seg__o${type === k ? " is-on" : ""}`}>
                  <input type="radio" name="account_type" value={k} checked={type === k} onChange={() => setType(k)} />{l}
                </label>
              ))}
            </div>
          </fieldset>

          <label className="field">
            <span className="field__label">Account number</span>
            <input name="account_number" required inputMode="numeric" pattern="[0-9]{10}" autoComplete="off" value={num} onChange={(e) => setNum(e.target.value.replace(/\D/g, "").slice(0, 10))} placeholder="10 digits" spellCheck={false} />
            <span className="field__hint">Your 10-digit NUBAN, from your bank app or statement.</span>
          </label>

          <label className="field">
            <span className="field__label">Bank</span>
            <select name="bank_code" required value={bank} onChange={(e) => setBank(e.target.value)}>
              <option value="" disabled>Choose your bank…</option>
              {popular.length > 0 && <optgroup label="Most used">{popular.map((b) => <option key={`p${b.code}`} value={b.code}>{b.name}</option>)}</optgroup>}
              <optgroup label="All banks, A to Z">{banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</optgroup>
            </select>
          </label>

          <div className="field">
            <span className="field__label" id="acct-name-l">Account name</span>
            {look === "idle" && <p className="acctname acctname--idle">Enter the account number and pick the bank. The name on the account fills in from your bank.</p>}
            {look === "checking" && <p className="acctname acctname--idle" role="status"><Loader size={18} />Checking with {bankLabel}…</p>}
            {res?.status === "found" && (
              <div className="acctname acctname--ok" role="status">
                <Icon name="verified" size={20} />
                <span><b>{res.name}</b><small>Confirmed by {bankLabel}</small></span>
                <input type="hidden" name="account_name" value={res.name} />
              </div>
            )}
            {res?.status === "notfound" && <p className="acctname acctname--bad" role="alert"><Icon name="warning" size={18} />{res.bank} has no account with that number. Check the number and the bank.</p>}
            {manual && (
              <>
                <input name="account_name" required maxLength={100} autoComplete="off" defaultValue={v.account_name ?? ""} placeholder="Exactly as your bank shows it" aria-labelledby="acct-name-l" />
                <span className="field__hint">{look === "limited" ? "Too many checks for now, so type it. Ganor confirms it with your bank before paid tickets go on sale." : "Type it exactly as your bank shows it. Ganor confirms it before paid tickets go on sale."}</span>
              </>
            )}
          </div>

          <label className="field">
            <span className="field__label">{type === "business" ? "Registered business name" : "Name for payouts"}</span>
            <input name="business_name" required maxLength={100} defaultValue={v.business_name ?? defaultName} autoComplete="organization" />
            <span className="field__hint">{type === "business" ? "As registered with CAC. Paystack shows this on settlements." : "Usually your full name or your brand name."}</span>
          </label>
          <div className="grid2">
            <label className="field">
              <span className="field__label">Payout email <small>(optional)</small></span>
              <input name="settlement_email" type="email" inputMode="email" autoCapitalize="none" spellCheck={false} defaultValue={v.settlement_email ?? defaultEmail} />
            </label>
            <label className="field">
              <span className="field__label">Payout phone <small>(optional)</small></span>
              <input name="settlement_phone" type="tel" inputMode="tel" autoComplete="tel" defaultValue={v.settlement_phone ?? ""} placeholder="0803 123 4567" />
            </label>
          </div>
          <label className="check">
            <input type="checkbox" name="confirm" value="1" required />
            <span>This account belongs to me or my business, and I&rsquo;m allowed to receive payouts into it.</span>
          </label>
          <div className="actions" style={{ gap: 8 }}>
            <SubmitButton pendingText="Saving…" disabled={look === "checking" || look === "notfound"}>Save payout details</SubmitButton>
            {current && <button type="button" className="btn btn--ghost btn--plain" onClick={() => setEditing(false)}>Cancel</button>}
          </div>
        </form>
      )}
    </div>
  )
}
