"use server"

import { redirect } from "next/navigation"
import { getHq } from "@/lib/hq"

export type MfaSetup = { factorId: string; qr: string; secret: string }
// `at` changes on every failed try, so the code boxes reset.
export type MfaState = { error?: string; setup?: MfaSetup; at?: number }

const CODE = /^\d{6}$/
const readCode = (fd: FormData) => String(fd.get("code") ?? "").replace(/\s+/g, "")
const BAD_CODE = "That code didn't work. Check the time on your phone is set automatically, then try the newest code."
const LATER = "We couldn't check that right now. Try again later."

// Step 1 of set-up: create an authenticator-app factor and hand back its QR code.
// Any half-finished set-up from before is cleared first, so only one is ever pending.
export async function startSetup(): Promise<MfaState> {
  const { me, supabase } = await getHq()
  if (!me) return { error: LATER, at: Date.now() }
  if (me.mfa !== "setup") redirect("/hq/mfa")
  const { data: list } = await supabase.auth.mfa.listFactors()
  for (const f of list?.all ?? []) {
    if (f.factor_type === "totp" && f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id })
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", issuer: "Ganor HQ", friendlyName: "Ganor HQ" })
  if (error || !data || data.type !== "totp") return { error: "We couldn't start set-up. Try again later." }
  return { setup: { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret } }
}

// Step 2 of set-up: the first code from the app proves it's paired, and finishes this sign-in.
export async function finishSetup(prev: MfaState, fd: FormData): Promise<MfaState> {
  const code = readCode(fd)
  const factorId = String(fd.get("factor") ?? "")
  if (!CODE.test(code)) return { ...prev, error: "Enter the 6-digit code from your authenticator app.", at: Date.now() }
  const { me, supabase } = await getHq()
  if (!me) return { ...prev, error: LATER, at: Date.now() }
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code })
  if (error) return { ...prev, error: /invalid|expired|code/i.test(error.message) ? BAD_CODE : LATER, at: Date.now() }
  redirect("/hq")
}

// Every later sign-in: the code from the app already paired with this account.
export async function verifyCode(_prev: MfaState, fd: FormData): Promise<MfaState> {
  const code = readCode(fd)
  if (!CODE.test(code)) return { error: "Enter the 6-digit code from your authenticator app.", at: Date.now() }
  const { me, supabase } = await getHq()
  if (!me) return { error: LATER, at: Date.now() }
  const { data: list } = await supabase.auth.mfa.listFactors()
  const factor = list?.totp?.find((f) => f.status === "verified")
  if (!factor) redirect("/hq/mfa")
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code })
  if (error) return { error: /invalid|expired|code/i.test(error.message) ? BAD_CODE : LATER, at: Date.now() }
  redirect("/hq")
}
