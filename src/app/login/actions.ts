"use server"

import { redirect } from "next/navigation"
import { TERMS_REQUIRED, TERMS_VERSION, termsAcceptance } from "@/lib/terms"
import { flash } from "@/lib/flash"
import { landingFor } from "@/lib/onboarding"
import { createClient } from "@/lib/supabase/server"
import { PASSWORD_MIN, PROVIDERS, safeNext, siteOrigin, type ProviderId } from "@/lib/auth"
import { LEAKED_PASSWORD, isLeakedPassword } from "@/lib/pwned"
import { TOO_MANY_TRIES, mayTry } from "@/lib/tryLimit"

export type AuthState = { status: "idle" | "sent" | "confirm" | "exists" | "error"; message?: string; email?: string }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const read = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()

function friendly(message: string) {
  if (/invalid login credentials/i.test(message)) return "That email and password don't match. Try again, or reset your password."
  if (/email not confirmed/i.test(message)) return "Confirm your email first. We sent you a link when you created your account."
  if (/already registered|already been registered|user already exists/i.test(message)) return "There's already an account with that email. Sign in instead."
  if (/rate|seconds|too many/i.test(message)) return "Too many tries just now. Wait a minute and try again."
  if (/pwned|leaked/i.test(message)) return "Choose a stronger password. That one has appeared in a data leak."
  // Supabase's own rule (Authentication > Email): at least 8 characters, letters and digits.
  if (/weak|should contain|at least one character|should be at least/i.test(message)) return `Use at least ${PASSWORD_MIN} characters with letters and numbers.`
  return "Something went wrong. Try again in a moment."
}

export async function signInWithPassword(_prev: AuthState, fd: FormData): Promise<AuthState> {
  const email = read(fd, "email").toLowerCase()
  const password = String(fd.get("password") ?? "")
  const next = safeNext(read(fd, "next"))
  if (!EMAIL_RE.test(email)) return { status: "error", message: "Enter a valid email address.", email }
  if (!password) return { status: "error", message: "Enter your password.", email }
  if (!(await mayTry("SIGN_IN_LIMIT"))) return { status: "error", message: TOO_MANY_TRIES, email }

  const supabase = await createClient()
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) return { status: "error", message: friendly(error.message), email }
  // Host and HQ accounts are kept apart: a staff-only account can't sign in as a host.
  if ((data.user?.app_metadata as { hq?: boolean } | undefined)?.hq) {
    await supabase.auth.signOut({ scope: "local" })
    return { status: "error", message: "This email isn't a host account. Use a different email to host on Ganor.", email }
  }
  // One active device per host account: this sign-in ends the others.
  await supabase.auth.signOut({ scope: "others" })
  redirect(await landingFor(supabase, data.user.id, next))
}

export async function signUpWithPassword(_prev: AuthState, fd: FormData): Promise<AuthState> {
  const email = read(fd, "email").toLowerCase()
  const password = String(fd.get("password") ?? "")
  const name = read(fd, "name")
  const next = safeNext(read(fd, "next"))
  if (name.length < 2) return { status: "error", message: "Enter your name or your organisation's name.", email }
  if (read(fd, "agree") !== "1") return { status: "error", message: TERMS_REQUIRED, email }
  if (!EMAIL_RE.test(email)) return { status: "error", message: "Enter a valid email address.", email }
  if (password.length < PASSWORD_MIN) return { status: "error", message: `Use at least ${PASSWORD_MIN} characters for your password.`, email }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return { status: "error", message: "Use letters and numbers in your password.", email }
  if (await isLeakedPassword(password)) return { status: "error", message: LEAKED_PASSWORD, email }
  if (!(await mayTry("EMAIL_LIMIT"))) return { status: "error", message: TOO_MANY_TRIES, email }

  const supabase = await createClient()
  const origin = await siteOrigin()
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { display_name: name, ...termsAcceptance() },
      // The link confirms the email, then shows "verified, sign in" instead of opening the dashboard.
      emailRedirectTo: `${origin}/auth/callback?verified=1&next=${encodeURIComponent(next)}`,
    },
  })
  if (error) return { status: /already/i.test(error.message) ? "exists" : "error", message: friendly(error.message), email }
  // An email that's already registered comes back as a user with no identities (and no email is sent).
  if (data.user && (data.user.identities?.length ?? 0) === 0) return { status: "exists", email }
  // With email confirmation on, there's no session until the link is opened.
  if (!data.session) return { status: "confirm", email }
  redirect(next)
}

export async function sendLoginLink(_prev: AuthState, fd: FormData): Promise<AuthState> {
  const email = read(fd, "email").toLowerCase()
  const next = safeNext(read(fd, "next"))
  if (!EMAIL_RE.test(email)) return { status: "error", message: "Enter a valid email address.", email }
  if (!(await mayTry("EMAIL_LIMIT"))) return { status: "error", message: TOO_MANY_TRIES, email }

  const supabase = await createClient()
  const origin = await siteOrigin()
  const { error } = await supabase.auth.signInWithOtp({
    email,
    // Signs in existing accounts only: new accounts come from sign-up, where the Terms are agreed.
    options: { shouldCreateUser: false, emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}` },
  })
  // An unknown email gets the same answer as a known one, so the form doesn't reveal who has an account.
  if (error && !/signups? not allowed|otp_disabled|not found/i.test(error.message)) return { status: "error", message: friendly(error.message), email }
  return { status: "sent", email }
}

export async function signInWithProvider(fd: FormData) {
  const provider = read(fd, "provider") as ProviderId
  const next = safeNext(read(fd, "next"))
  if (!PROVIDERS.some((p) => p.id === provider)) redirect("/login")

  const signup = read(fd, "intent") === "signup"
  // New accounts must agree to the Terms first; the callback records the agreement.
  if (signup && read(fd, "agree") !== "1") redirect(`/login?mode=signup&error=terms${next !== "/dashboard" ? `&next=${encodeURIComponent(next)}` : ""}`)
  const supabase = await createClient()
  const origin = await siteOrigin()
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}&intent=${signup ? `signup&terms=${TERMS_VERSION}` : "signin"}`,
      scopes: provider === "azure" ? "email" : undefined,
    },
  })
  if (error || !data.url) redirect(`/login?error=provider&next=${encodeURIComponent(next)}`)
  redirect(data.url)
}

export async function sendPasswordReset(_prev: AuthState, fd: FormData): Promise<AuthState> {
  const email = read(fd, "email").toLowerCase()
  if (!EMAIL_RE.test(email)) return { status: "error", message: "Enter a valid email address.", email }
  if (!(await mayTry("EMAIL_LIMIT"))) return { status: "error", message: TOO_MANY_TRIES, email }
  const supabase = await createClient()
  const origin = await siteOrigin()
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${origin}/auth/callback?next=${encodeURIComponent("/reset-password")}`,
  })
  // Same answer whether or not the account exists, so the form can't be used to check emails.
  if (error && /rate|seconds|too many/i.test(error.message)) return { status: "error", message: friendly(error.message), email }
  return { status: "sent", email }
}

export async function setNewPassword(_prev: AuthState, fd: FormData): Promise<AuthState> {
  const password = String(fd.get("password") ?? "")
  const confirm = String(fd.get("confirm") ?? "")
  if (password.length < PASSWORD_MIN) return { status: "error", message: `Use at least ${PASSWORD_MIN} characters.` }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return { status: "error", message: "Use letters and numbers in your password." }
  if (password !== confirm) return { status: "error", message: "The two passwords don't match." }
  if (await isLeakedPassword(password)) return { status: "error", message: LEAKED_PASSWORD }
  const supabase = await createClient()
  const { data } = await supabase.auth.getClaims()
  if (!data?.claims?.sub) return { status: "error", message: "Your reset link has expired. Request a new one." }
  const { error } = await supabase.auth.updateUser({ password })
  if (error) return { status: "error", message: friendly(error.message) }
  await flash("ok", "Password updated.")
  const hqOnly = Boolean((data.claims.app_metadata as { hq?: boolean } | undefined)?.hq)
  if (hqOnly) {
    await supabase.auth.signOut({ scope: "local" })
    redirect("/hq/login?password=updated")
  }
  redirect("/dashboard?password=updated")
}
