"use server"

import { revalidatePath } from "next/cache"
import { flash, report, dbMessage } from "@/lib/flash"
import { getUserId } from "@/lib/supabase/server"
import { LEAKED_PASSWORD, isLeakedPassword } from "@/lib/pwned"

export type AdminState = { status: "idle" | "ok" | "error"; message?: string; created?: { name: string; username: string; password: string } }

async function db() {
  const { supabase, userId } = await getUserId()
  return userId ? supabase : null
}

export async function setSuspension(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const supabase = await db()
  if (!supabase) return report({ status: "error", message: "Sign in again." })
  const suspend = fd.get("suspend") === "1"
  const { error } = await supabase.rpc("admin_set_suspension", { p_host: String(fd.get("host_id")), p_suspend: suspend, p_reason: String(fd.get("reason") ?? "") })
  if (error) return report({ status: "error", message: error.message })
  revalidatePath("/hq", "layout")
  return report({ status: "ok", message: suspend ? "Host suspended. Their events are hidden and gate accounts signed out." : "Host restored." })
}

export async function setEventStatus(fd: FormData) {
  const supabase = await db()
  if (!supabase) return
  const status = String(fd.get("status"))
  const note = String(fd.get("note") ?? "").trim()
  if (status === "cancelled" && note.length < 5) { await flash("error", "Write a note for the host saying why the event is cancelled."); return }
  const { error } = await supabase.rpc("admin_set_event_status", { p_event: String(fd.get("event_id")), p_status: status, p_note: note || undefined })
  await flash(error ? "error" : "ok", error ? dbMessage(error, "We couldn't change that event.") : status === "published" ? "Event published." : status === "cancelled" ? "Event cancelled. The host sees your note on their dashboard." : "Event moved to draft.")
  revalidatePath("/hq", "layout")
}

export async function setStaffRole(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const supabase = await db()
  if (!supabase) return report({ status: "error", message: "Sign in again." })
  const grant = fd.get("grant") === "1"
  const { error } = await supabase.rpc("admin_set_staff_role", { p_email: String(fd.get("email") ?? ""), p_grant: grant, p_role: String(fd.get("role") ?? "viewer") })
  if (error) return report({ status: "error", message: error.message })
  revalidatePath("/hq", "layout")
  return report({ status: "ok", message: grant ? "Added to the HQ team. They sign in at this address with their own email and password." : "Removed from the HQ team." })
}

// ─── HQ team (owner only; the database refuses everyone else) ───
export async function createMember(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const supabase = await db()
  if (!supabase) return report({ status: "error", message: "Sign in again." })
  const username = String(fd.get("username") ?? "").trim().toLowerCase()
  const password = String(fd.get("password") ?? "")
  if (password !== String(fd.get("confirm") ?? "")) return report({ status: "error", message: "The two passwords don't match." })
  if (await isLeakedPassword(password)) return report({ status: "error", message: LEAKED_PASSWORD })
  const { error } = await supabase.rpc("hq_create_member", { p_username: username, p_display_name: String(fd.get("display_name") ?? ""), p_role: String(fd.get("role") ?? ""), p_password: password })
  if (error) return report({ status: "error", message: error.message })
  revalidatePath("/hq/staff")
  return report({ status: "ok", message: "Login created.", created: { name: String(fd.get("display_name") ?? "") || username, username, password } })
}

export async function updateMember(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const supabase = await db()
  if (!supabase) return report({ status: "error", message: "Sign in again." })
  const { error } = await supabase.rpc("hq_update_member", { p_user: String(fd.get("user_id")), p_role: String(fd.get("role")), p_active: fd.get("active") === "1" })
  if (error) return report({ status: "error", message: error.message })
  revalidatePath("/hq/staff")
  return report({ status: "ok", message: "Saved." })
}

export async function resetMemberPassword(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const supabase = await db()
  if (!supabase) return report({ status: "error", message: "Sign in again." })
  const password = String(fd.get("password") ?? "")
  if (await isLeakedPassword(password)) return report({ status: "error", message: LEAKED_PASSWORD })
  const { error } = await supabase.rpc("hq_set_member_password", { p_user: String(fd.get("user_id")), p_password: password })
  if (error) return report({ status: "error", message: error.message })
  return report({ status: "ok", message: "Password set. They've been signed out everywhere.", created: { name: String(fd.get("name") ?? "HQ member"), username: String(fd.get("login") ?? ""), password } })
}

export async function removeMember(fd: FormData) {
  const supabase = await db()
  if (!supabase) return
  const { error } = await supabase.rpc("hq_remove_member", { p_user: String(fd.get("user_id")) })
  await flash(error ? "error" : "ok", error ? dbMessage(error, "We couldn't remove that member.") : "Removed from the HQ team.")
  revalidatePath("/hq/staff")
}

// Owner only: the member sets up their authenticator app again at their next sign-in (and is signed out now).
export async function resetMemberTwoStep(fd: FormData) {
  const supabase = await db()
  if (!supabase) return
  const { error } = await supabase.rpc("hq_reset_member_two_step", { p_user: String(fd.get("user_id")) })
  await flash(error ? "error" : "ok", error ? dbMessage(error, "We couldn't reset two-step sign-in.") : "Two-step sign-in reset. They'll set up their authenticator app at their next sign-in.")
  revalidatePath("/hq/staff")
}

export async function setPayoutStatus(fd: FormData) {
  const supabase = await db()
  if (!supabase) return
  // The host sees this note, so a rejection must say what to fix.
  if (String(fd.get("status")) === "rejected" && !String(fd.get("note") ?? "").trim()) {
    await flash("error", "Add a note telling the host what to fix, then reject.")
    return
  }
  const { error } = await supabase.rpc("admin_set_payout_status", { p_host: String(fd.get("host_id")), p_status: String(fd.get("status")), p_note: String(fd.get("status")) === "rejected" ? String(fd.get("note") ?? "") || undefined : undefined })
  // A verified account is linked to Paystack straight away, so the host's paid tickets go on sale. If that can't happen yet,
  // the account stays verified and the Connect button is there for later.
  const linked = !error && String(fd.get("status")) === "verified" ? await linkPayout(supabase, String(fd.get("host_id"))) : null
  await flash(error ? "error" : "ok", error ? dbMessage(error, "We couldn't update those payout details.") : linked?.ok ? "Verified and connected to Paystack. Their paid tickets can go on sale." : `Payout details marked ${String(fd.get("status")) === "verified" ? "checked" : String(fd.get("status"))}.`)
  revalidatePath("/hq", "layout")
}

type Db = NonNullable<Awaited<ReturnType<typeof db>>>
async function linkPayout(supabase: Db, hostId: string): Promise<{ ok: boolean; message: string }> {
  const { createSubaccount, payMode } = await import("@/lib/paystack")
  const { rsvpKey } = await import("@/lib/rsvp-guard")
  const mode = payMode()
  if (!mode) return { ok: false, message: "Add the Paystack key in Cloudflare first." }
  const [{ data: state }, { data: a }] = await Promise.all([
    supabase.rpc("admin_pay_state"),
    supabase.from("payout_accounts").select("business_name, bank_code, account_number, settlement_email, status").eq("host_id", hostId).maybeSingle(),
  ])
  const s = state as { mode: string; testers: string[] } | null
  if (!s || !a || a.status !== "verified") return { ok: false, message: "Verify the payout details first." }
  if (s.mode !== mode) return { ok: false, message: `The Paystack key is a ${mode} key, but Ganor is in ${s.mode} mode.` }
  if (s.mode === "test" && !s.testers.includes(hostId)) return { ok: false, message: "Payments are in test mode, and this host isn't on the test list." }
  const made = await createSubaccount({ businessName: a.business_name, bankCode: a.bank_code, accountNumber: a.account_number, hostId, email: a.settlement_email })
  if (!made.ok) return { ok: false, message: `Paystack said: ${made.message}` }
  const { error } = await supabase.rpc("admin_link_payout", { p_key: rsvpKey(), p_mode: mode, p_host: hostId, p_code: made.data.subaccount_code, p_bank_code: a.bank_code, p_account: a.account_number })
  return error ? { ok: false, message: dbMessage(error, "We couldn't save the Paystack link. Try again later.") } : { ok: true, message: "Connected to Paystack. Their paid tickets can go on sale." }
}

// Ganor's fee sent back to a host after a cancelled event.
export async function feeReturned(fd: FormData) {
  const supabase = await db()
  if (!supabase) return
  const { error } = await supabase.rpc("admin_fee_returned", { p_event: String(fd.get("event_id")), p_kobo: Number(fd.get("kobo")) })
  await flash(error ? "error" : "ok", error ? dbMessage(error, "We couldn't record that. Try again later.") : "Marked as sent back.")
  revalidatePath("/hq", "layout")
}

export async function connectPayout(fd: FormData) {
  const supabase = await db()
  if (!supabase) return
  const r = await linkPayout(supabase, String(fd.get("host_id")))
  await flash(r.ok ? "ok" : "error", r.message)
  revalidatePath("/hq", "layout")
}

export async function setPlanPaid(fd: FormData) {
  const supabase = await db()
  if (!supabase) return
  const { error } = await supabase.rpc("admin_set_plan_paid", { p_event: String(fd.get("event_id")), p_paid: fd.get("paid") === "1" })
  await flash(error ? "error" : "ok", error ? dbMessage(error, "We couldn't update the plan payment.") : fd.get("paid") === "1" ? "Plan marked paid. The host can publish now." : "Plan marked unpaid.")
  revalidatePath("/hq", "layout")
}

// Suspended hosts only. Removes the host, their events, tickets and gate logins for good.
export async function deleteHost(fd: FormData) {
  const supabase = await db()
  if (!supabase) return
  const { error } = await supabase.rpc("admin_delete_host", { p_host: String(fd.get("host_id")) })
  await flash(error ? "error" : "ok", error ? dbMessage(error, "We couldn't delete that host.") : "Host and their events deleted.")
  revalidatePath("/hq", "layout")
}

export async function updateMyProfile(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const supabase = await db()
  if (!supabase) return report({ status: "error", message: "Sign in again." })
  const { error } = await supabase.rpc("hq_update_me", { p_display_name: String(fd.get("display_name") ?? "") })
  if (error) return report({ status: "error", message: error.message })
  revalidatePath("/hq", "layout")
  return report({ status: "ok", message: "Saved." })
}

export async function changeMyPassword(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const supabase = await db()
  if (!supabase) return report({ status: "error", message: "Sign in again." })
  const password = String(fd.get("password") ?? "")
  if (password !== String(fd.get("confirm") ?? "")) return report({ status: "error", message: "The two passwords don't match." })
  if (password.length < 10 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return report({ status: "error", message: "Use at least 10 characters with letters and numbers." })
  if (await isLeakedPassword(password)) return report({ status: "error", message: LEAKED_PASSWORD })
  const { error } = await supabase.auth.updateUser({ password })
  if (error) return report({ status: "error", message: /same|different/i.test(error.message) ? "Choose a password you haven't used here before." : /reauth|recent/i.test(error.message) ? "For safety, sign out and back in, then change it straight away." : "We couldn't change it. Try again." })
  return report({ status: "ok", message: "Password changed." })
}
