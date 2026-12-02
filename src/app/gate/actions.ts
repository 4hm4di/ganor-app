"use server"

import { redirect } from "next/navigation"
import { createClient, getUserId } from "@/lib/supabase/server"
import { clearGateToken, gateToken, setGateToken, type CheckInResult } from "@/lib/gate"
import { netKey, rsvpKey } from "@/lib/rsvp-guard"

export type GateLoginState = { error?: string; username?: string }

export async function gateLogin(_prev: GateLoginState, fd: FormData): Promise<GateLoginState> {
  const username = String(fd.get("username") ?? "").trim()
  const password = String(fd.get("password") ?? "")
  if (!username || !password) return { error: "Enter your username and password.", username }
  const supabase = await createClient()
  // The server key and a hashed network key: wrong passwords pause sign-in per network, so a
  // stranger guessing from elsewhere can't lock the gate team out.
  const { data, error } = await supabase.rpc("staff_login", { p_username: username, p_password: password, p_key: rsvpKey(), p_net: await netKey() })
  const res = data as { ok: boolean; error?: string; token?: string; expires_at?: string } | null
  if (error || !res) return { error: "Couldn't sign in. Check your connection and try again.", username }
  if (!res.ok) {
    const msg =
      res.error === "paused" ? "Too many wrong tries from this network. Wait 15 minutes, or ask your host to unlock this login from Gate team."
      : res.error === "locked" ? "This login is locked after many wrong tries. Ask your host to unlock it from Gate team."
      : res.error === "inactive" ? "This gate account is switched off. Ask your host to switch it back on."
      : "Wrong username or password."
    return { error: msg, username }
  }
  await setGateToken(res.token!, res.expires_at!)
  redirect("/gate")
}

export async function gateLogout() {
  const token = await gateToken()
  if (token) {
    const supabase = await createClient()
    await supabase.rpc("staff_logout", { p_token: token })
  }
  await clearGateToken()
  redirect("/gate")
}

// The scanner page decides who is scanning (host or gate account) and says so here, so a host
// session and a gate session in the same browser never get mixed up.
export async function checkIn(eventId: string, code: string, mode: "host" | "gate"): Promise<CheckInResult> {
  const { supabase, userId } = await getUserId()
  const token = mode === "gate" ? await gateToken() : null
  if (mode === "gate" ? !token : !userId) return { result: "signed_out" }
  const { data, error } = await supabase.rpc("check_in_ticket", {
    p_event: eventId,
    p_code: code,
    ...(token ? { p_staff_token: token } : {}),
  })
  if (error || !data) return { result: "not_found" }
  const res = data as CheckInResult
  // Say why: this gate account signed in on another device (one active device per account).
  if (res.result === "signed_out" && token) {
    const { data: why } = await supabase.rpc("staff_token_status", { p_token: token })
    if (why === "replaced") res.reason = "replaced"
  }
  return res
}
