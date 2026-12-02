"use server"

import { revalidatePath } from "next/cache"
import { flash, report, dbMessage } from "@/lib/flash"
import { getUserId } from "@/lib/supabase/server"
import { LEAKED_PASSWORD, isLeakedPassword } from "@/lib/pwned"

export type TeamState = { status: "idle" | "ok" | "error"; message?: string; created?: { name: string; username: string; password: string } }

const events = (fd: FormData) => fd.getAll("event_ids").map(String).filter(Boolean)

export async function createStaff(_prev: TeamState, fd: FormData): Promise<TeamState> {
  const { supabase, userId } = await getUserId()
  if (!userId) return report({ status: "error", message: "Sign in again." })
  const name = String(fd.get("display_name") ?? "").trim()
  const username = String(fd.get("username") ?? "").trim().toLowerCase()
  const password = String(fd.get("password") ?? "")
  if (await isLeakedPassword(password)) return report({ status: "error", message: LEAKED_PASSWORD })
  const { error } = await supabase.rpc("host_create_staff", { p_username: username, p_display_name: name, p_password: password, p_event_ids: events(fd) })
  if (error) return report({ status: "error", message: error.message })
  revalidatePath("/dashboard/team")
  return report({ status: "ok", created: { name, username, password } }, "Gate login created. Share the details below.")
}

export async function updateStaff(_prev: TeamState, fd: FormData): Promise<TeamState> {
  const { supabase, userId } = await getUserId()
  if (!userId) return report({ status: "error", message: "Sign in again." })
  const { error } = await supabase.rpc("host_update_staff", {
    p_staff: String(fd.get("id")),
    p_display_name: String(fd.get("display_name") ?? ""),
    p_active: fd.get("active") === "on",
    p_event_ids: events(fd),
  })
  if (error) return report({ status: "error", message: error.message })
  revalidatePath("/dashboard/team")
  return report({ status: "ok", message: "Saved." })
}

export async function resetStaffPassword(_prev: TeamState, fd: FormData): Promise<TeamState> {
  const { supabase, userId } = await getUserId()
  if (!userId) return report({ status: "error", message: "Sign in again." })
  const password = String(fd.get("password") ?? "")
  if (await isLeakedPassword(password)) return report({ status: "error", message: LEAKED_PASSWORD })
  const { error } = await supabase.rpc("host_set_staff_password", { p_staff: String(fd.get("id")), p_password: password })
  if (error) return report({ status: "error", message: error.message })
  return report({ status: "ok", message: "New password set. They've been signed out on every phone.", created: { name: String(fd.get("display_name") ?? ""), username: String(fd.get("username") ?? ""), password } })
}

// Clears a lock or a wrong-password pause on a gate login straight away.
export async function unlockStaff(fd: FormData) {
  const { supabase, userId } = await getUserId()
  if (!userId) return
  const { error } = await supabase.rpc("host_unlock_staff", { p_staff: String(fd.get("id")) })
  await flash(error ? "error" : "ok", error ? dbMessage(error, "We couldn't unlock that login.") : "Unlocked. They can sign in again now.")
  revalidatePath("/dashboard/team")
}

export async function deleteStaff(fd: FormData) {
  const { supabase, userId } = await getUserId()
  if (!userId) return
  const { error } = await supabase.rpc("host_delete_staff", { p_staff: String(fd.get("id")) })
  await flash(error ? "error" : "ok", error ? dbMessage(error, "We couldn't remove that login.") : "Gate login removed.")
  revalidatePath("/dashboard/team")
}
