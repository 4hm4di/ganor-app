"use server"

import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { hqLoginEmail } from "@/lib/hq"
import { TOO_MANY_TRIES, mayTry } from "@/lib/tryLimit"

export type HqLoginState = { error?: string; email?: string }

// Staff sign-in. Uses the normal Ganor account system, but only staff accounts get through;
// anyone else is signed straight back out with the same message as a wrong password.
export async function hqLogin(_prev: HqLoginState, fd: FormData): Promise<HqLoginState> {
  // Username (HQ logins) or the email of an account that has HQ access.
  const email = String(fd.get("email") ?? "").trim().toLowerCase()
  const password = String(fd.get("password") ?? "")
  if (!email || !password) return { error: "Enter your username and password.", email }
  if (!(await mayTry("SIGN_IN_LIMIT"))) return { error: TOO_MANY_TRIES, email }
  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithPassword({ email: hqLoginEmail(email), password })
  if (error) return { error: "Those details don't work here.", email }
  // Staff check by role, not by HQ rights: those only switch on after the authenticator code.
  const { data: me } = await supabase.rpc("hq_me")
  if (!me) {
    await supabase.auth.signOut({ scope: "local" })
    return { error: "Those details don't work here.", email }
  }
  redirect("/hq/mfa")
}
