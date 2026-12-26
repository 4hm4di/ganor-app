"use server"

import { revalidatePath } from "next/cache"
import { freeLimitText, isFreeLimitError } from "@/lib/free-limit"
import { flash, report, dbMessage } from "@/lib/flash"
import { MIN_TICKET_NAIRA } from "@/lib/ganor"
import { redirect } from "next/navigation"
import { siteOrigin } from "@/lib/requestInfo"
import { getUserId } from "@/lib/supabase/server"
import { CATEGORIES, lagosLocalToIso, normalizeCity, slugify } from "@/lib/ganor"
import { isOwnImage, objectPath, type Bucket } from "@/lib/storage"
import { dpPlanOk, parseDpFrame } from "@/lib/dp"
import { floorPlanOk, parseFloorPlan, type FloorGuest, type Seating, type SeatMove } from "@/lib/floor"
import type { Json } from "@/lib/database.types"

export type FormState = { status: "idle" | "ok" | "error"; message?: string; fields?: Record<string, string> }

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()

async function requireHost() {
  const { supabase, userId } = await getUserId()
  if (!userId) redirect("/login")
  return { supabase, userId }
}

function readEvent(fd: FormData) {
  const fields = {
    title: str(fd, "title"),
    category: str(fd, "category"),
    city: normalizeCity(str(fd, "city")),
    venue_name: str(fd, "venue_name"),
    venue_address: str(fd, "venue_address"),
    starts_at: str(fd, "starts_at"),
    ends_at: str(fd, "ends_at"),
    description: str(fd, "description"),
    halal_friendly: fd.get("halal_friendly") ? "on" : "",
  }
  const errors: string[] = []
  if (fields.title.length < 3 || fields.title.length > 120) errors.push("Give the event a name (3 to 120 characters).")
  if (!(CATEGORIES as readonly string[]).includes(fields.category)) errors.push("Choose an event type.")
  if (fields.city.length < 2 || fields.city.length > 60) errors.push("Choose or type the city.")
  if (fields.venue_name.length < 2) errors.push("Add the venue name.")
  const starts = lagosLocalToIso(fields.starts_at)
  const ends = fields.ends_at ? lagosLocalToIso(fields.ends_at) : null
  if (!starts) errors.push("Add the start date and time.")
  if (fields.ends_at && !ends) errors.push("Check the end date and time.")
  if (starts && ends && new Date(ends) <= new Date(starts)) errors.push("The event must end after it starts.")
  if (fields.description.length > 5000) errors.push("Keep the description under 5,000 characters.")
  return {
    fields,
    errors,
    row: {
      title: fields.title,
      category: fields.category,
      city: fields.city,
      venue_name: fields.venue_name,
      venue_address: fields.venue_address,
      starts_at: starts ?? "",
      ends_at: ends,
      description: fields.description,
      halal_friendly: fields.halal_friendly === "on",
    },
  }
}

// Four random characters so two events with the same name get different links. Private events get a long one
// from the database when they first go live.
const linkEnding = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("")

export async function createEvent(_prev: FormState, fd: FormData): Promise<FormState> {
  const { supabase, userId } = await requireHost()
  const { fields: base0, errors, row } = readEvent(fd)
  const fields: Record<string, string> = { ...base0 }
  const kind = str(fd, "kind") === "rsvp" ? "rsvp" : "paid"
  const capacity = Number(str(fd, "capacity") || 0)
  const { planById } = await import("@/lib/plans")
  const plan = planById(str(fd, "plan"))
  if (kind === "rsvp") {
    fields.capacity = str(fd, "capacity")
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > plan.cap) errors.push(`Guests: between 1 and ${plan.cap.toLocaleString("en-NG")} on the ${plan.name} plan.`)
  }
  if (errors.length) return report({ status: "error", message: errors.join(" "), fields })

  const base = slugify(row.title) || "event"
  let id: string | null = null
  for (let attempt = 0; attempt < 4 && !id; attempt++) {
    const suffix = linkEnding()
    const { data, error } = await supabase
      .from("events")
      .insert({ ...row, host_id: userId, slug: `${base}-${suffix}`, event_kind: kind, ...(kind === "rsvp" ? { rsvp_plan: plan.id } : {}) })
      .select("id")
      .single()
    if (data) id = data.id
    else if (error && isFreeLimitError(error.message)) return report({ status: "error", message: freeLimitText(error.message), fields })
    else if (error && error.code !== "23505") return report({ status: "error", message: dbMessage(error, "We couldn't save the event. Try again."), fields })
  }
  if (!id) return report({ status: "error", message: "We couldn't save the event. Try again.", fields })

  // Free RSVP: one free ticket type sized to the guest limit, then straight to the RSVP questions.
  if (kind === "rsvp") {
    await supabase.from("ticket_types").insert({ event_id: id, name: "Free entry", price_kobo: 0, quantity: capacity })
    revalidatePath("/dashboard", "layout")
    await flash("ok", "Free RSVP event created as a draft.")
    redirect(`/dashboard/events/${id}?created=rsvp#rsvp`)
  }
  revalidatePath("/dashboard", "layout")
  await flash("ok", "Event created as a draft.")
  redirect(`/dashboard/events/${id}?created=1`)
}

export async function updateEvent(_prev: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await requireHost()
  const id = str(fd, "id")
  const { fields, errors, row } = readEvent(fd)
  if (errors.length) return report({ status: "error", message: errors.join(" "), fields })
  // Who can find it: Private or Public, saved with the rest of the details.
  const vis = str(fd, "visibility")
  const patch = vis === "public" || vis === "private" ? { ...row, visibility: vis } : row
  const { data, error } = await supabase.from("events").update(patch).eq("id", id).select("slug, status, visibility").single()
  if (error || !data) return report({ status: "error", message: dbMessage(error, "We couldn't save your changes. Try again."), fields: { ...fields, visibility: vis } })
  revalidatePath("/dashboard", "layout")
  revalidatePath("/events")
  revalidatePath(`/e/${data.slug}`)
  const who = data.visibility === "private" ? "Private: only people with the link can open it." : "Public: listed on Find events."
  return report({ status: "ok", message: `Saved. ${data.status === "draft" ? `When you publish, it's ${who.charAt(0).toLowerCase()}${who.slice(1)}` : who}` })
}

// Run an ended event again: a new draft with the same details, tickets, questions, banner and floor plan.
// The old event and its guest list stay as they were. An RSVP plan covers one event, so it is paid for again.
export async function runAgain(_prev: FormState, fd: FormData): Promise<FormState> {
  const { supabase, userId } = await requireHost()
  const { planById } = await import("@/lib/plans")
  const fields = { starts_at: str(fd, "starts_at"), ends_at: str(fd, "ends_at"), plan: str(fd, "plan") }
  const fail = (message: string) => report({ status: "error" as const, message, fields })
  const starts = lagosLocalToIso(fields.starts_at), ends = fields.ends_at ? lagosLocalToIso(fields.ends_at) : null
  if (!starts) return fail("Add the new start date and time.")
  if (new Date(starts) < new Date()) return fail("The new start time has passed. Choose a later one.")
  if (fields.ends_at && !ends) return fail("Check the end date and time.")
  if (ends && new Date(ends) <= new Date(starts)) return fail("The event must end after it starts.")

  const { data: old } = await supabase.from("events").select("*, ticket_types(*), floor_plans(plan)").eq("id", str(fd, "id")).eq("host_id", userId)
    .order("sort_order", { referencedTable: "ticket_types", ascending: true }).single()
  if (!old) return fail("We couldn't find that event.")
  const rsvp = old.event_kind === "rsvp"
  const plan = planById(rsvp ? fields.plan || old.rsvp_plan : "free")

  // Its own copies of the images, so changing them here never touches the old event.
  const copyImage = async (url: string | null | undefined, name: string) => {
    if (!url || !isOwnImage(url, "event-banners", userId)) return null
    try {
      const res = await fetch(url)
      if (!res.ok) return null
      const type = res.headers.get("content-type") ?? "image/webp"
      const path = `${userId}/${name}-${crypto.randomUUID()}.${type.includes("png") ? "png" : type.includes("jpeg") ? "jpg" : "webp"}`
      const { error } = await supabase.storage.from("event-banners").upload(path, await res.arrayBuffer(), { contentType: type, cacheControl: "31536000" })
      return error ? null : supabase.storage.from("event-banners").getPublicUrl(path).data.publicUrl
    } catch { return null }
  }
  const paidFeatures = !rsvp || plan.price > 0
  const oldFrame = paidFeatures ? parseDpFrame(old.dp_frame) : null
  const [cover, frameUrl] = await Promise.all([copyImage(old.cover_url, "banner"), copyImage(oldFrame?.url, "dp")])

  const base = slugify(old.title) || "event"
  let id: string | null = null
  for (let attempt = 0; attempt < 4 && !id; attempt++) {
    const { data, error } = await supabase.from("events").insert({
      host_id: userId, slug: `${base}-${linkEnding()}`, title: old.title, description: old.description, category: old.category, city: old.city,
      venue_name: old.venue_name, venue_address: old.venue_address, starts_at: starts, ends_at: ends, halal_friendly: old.halal_friendly, visibility: old.visibility,
      event_kind: old.event_kind, fee_mode: old.fee_mode, cover_url: cover,
      rsvp_fields: Array.isArray(old.rsvp_fields) ? old.rsvp_fields.slice(0, rsvp ? plan.questions : 6) : [],
      ...(rsvp ? { rsvp_plan: plan.id } : {}),
      ...(oldFrame && frameUrl ? { dp_frame: { ...oldFrame, url: frameUrl } as unknown as Json } : {}),
    }).select("id").single()
    if (data) id = data.id
    else if (error && isFreeLimitError(error.message)) return fail(freeLimitText(error.message))
    else if (error && error.code !== "23505") return fail(dbMessage(error, "We couldn't make the new event. Try again later."))
  }
  if (!id) return fail("We couldn't make the new event. Try again later.")

  const newIds = new Map(old.ticket_types.map((t) => [t.id, crypto.randomUUID() as string]))
  if (old.ticket_types.length) {
    const { error } = await supabase.from("ticket_types").insert(old.ticket_types.map((t) => ({
      id: newIds.get(t.id)!, event_id: id, name: t.name, description: t.description, price_kobo: t.price_kobo,
      quantity: rsvp ? Math.min(t.quantity, plan.cap) : t.quantity, max_per_order: t.max_per_order, sort_order: t.sort_order,
    })))
    if (error) {
      await supabase.from("events").delete().eq("id", id).eq("status", "draft")
      return fail("We couldn't copy the tickets. Try again later.")
    }
  }
  // The room comes along; the seats start empty.
  const floor = paidFeatures ? parseFloorPlan((old.floor_plans as unknown as { plan: unknown } | null)?.plan) : null
  if (floor) {
    const moved = { ...floor, levels: floor.levels.map((l) => ({ ...l, items: l.items.map((i) => (i.k === "mark" ? i : { ...i, tt: (i.tt && newIds.get(i.tt)) || null })) })) }
    await supabase.rpc("save_floor_plan", { p_event: id, p_plan: moved as unknown as Json, p_shown: false })
  }
  revalidatePath("/dashboard", "layout")
  await flash("ok", plan.price > 0 && rsvp ? `New draft ready. Pay for the ${plan.name} plan, then publish.` : "New draft ready. Check it, then publish.")
  redirect(`/dashboard/events/${id}?again=1${rsvp && plan.price > 0 ? "#plan" : ""}`)
}

export async function setEventStatus(fd: FormData) {
  const { supabase, userId } = await requireHost()
  const id = str(fd, "id")
  const to = str(fd, "to")
  if (!["draft", "published", "cancelled"].includes(to)) return

  if (to === "published") {
    const { data: ev } = await supabase.from("events").select("*, ticket_types(id)").eq("id", id).single()
    if (!ev) { await flash("error", "We couldn't find that event."); redirect(`/dashboard/events/${id}?error=notfound`) }
    if (!ev.ticket_types?.length) { await flash("error", "Add at least one ticket type before you publish."); redirect(`/dashboard/events/${id}?error=tickets`) }
    if (new Date(ev.starts_at) < new Date()) { await flash("error", "This event's start time has passed. Change the date first."); redirect(`/dashboard/events/${id}?error=past`) }
    // RSVP events publish once their plan is paid (HQ finance confirms the payment).
    const paidAt = (ev as { plan_paid_at?: string | null }).plan_paid_at
    if (ev.event_kind === "rsvp" && ev.rsvp_plan !== "free" && paidAt === null) { await flash("error", "Pay for the RSVP plan before you publish."); redirect(`/dashboard/events/${id}?error=plan`) }
    // Guests must be able to reach the host: a WhatsApp or call number is required to go live.
    const { data: prof } = await supabase.from("profiles").select("contact_whatsapp, contact_phone").eq("id", userId).single()
    if (!prof?.contact_whatsapp && !prof?.contact_phone) { await flash("error", "Add a WhatsApp or call number to your profile before you publish."); redirect(`/dashboard/events/${id}?error=contact`) }
  }

  // Publishing asks who can find the event: public (listed on Find events) or private (link only).
  const vis = str(fd, "visibility")
  const patch: { status: string; visibility?: string } = { status: to }
  if (to === "published" && (vis === "public" || vis === "private")) patch.visibility = vis
  const { data, error } = await supabase.from("events").update(patch).eq("id", id).select("slug, visibility").single()
  if (error || !data) {
    await flash("error", dbMessage(error, "We couldn't change the event. Try again."))
    redirect(`/dashboard/events/${id}`)
  }
  await flash("ok", to === "published" ? (data.visibility === "private" ? "Your event is live and private. Only people with the link can open it." : "Your event is live and listed on Find events.") : to === "cancelled" ? "Event cancelled." : "Event unpublished. It's a draft again.")
  revalidatePath("/dashboard", "layout")
  revalidatePath(`/dashboard/events/${id}`)
  if (data) revalidatePath(`/e/${data.slug}`)
  redirect(`/dashboard/events/${id}${to === "published" ? "?published=1" : ""}`)
}

export async function deleteDraft(fd: FormData) {
  const { supabase } = await requireHost()
  const id = str(fd, "id")
  const { data: ev } = await supabase.from("events").select("cover_url, dp_frame").eq("id", id).eq("status", "draft").maybeSingle()
  const { error, count } = await supabase.from("events").delete({ count: "exact" }).eq("id", id).eq("status", "draft")
  // Its pictures go with it.
  const files = [ev?.cover_url ?? null, parseDpFrame(ev?.dp_frame)?.url ?? null].flatMap((u) => objectPath(u, "event-banners") ?? [])
  if (!error && count && files.length) await supabase.storage.from("event-banners").remove(files)
  await flash(error || !count ? "error" : "ok", error || !count ? "We couldn't delete that draft." : "Draft deleted.")
  revalidatePath("/dashboard", "layout")
  redirect("/dashboard/events")
}

export async function addTicketType(_prev: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await requireHost()
  const event_id = str(fd, "event_id")
  const kind = await eventKind(supabase, event_id)
  const { fields, errors, price_kobo, quantity, maxPer } = readTicket(fd, kind)
  if (errors.length) return report({ status: "error", message: errors.join(" "), fields })

  const { count } = await supabase.from("ticket_types").select("id", { count: "exact", head: true }).eq("event_id", event_id)
  const { error } = await supabase.from("ticket_types").insert({
    event_id,
    name: fields.name,
    description: fields.description,
    price_kobo,
    quantity,
    max_per_order: maxPer,
    sort_order: count ?? 0,
  })
  if (error) return report({ status: "error", message: dbMessage(error, "We couldn't add the ticket. Try again."), fields })
  await revalidateEvent(supabase, event_id)
  return report({ status: "ok", message: `${fields.name} added.` })
}

// Paid-ticket events sell priced tickets only; free RSVP events only have free entries.
async function eventKind(supabase: Awaited<ReturnType<typeof requireHost>>["supabase"], id: string): Promise<"paid" | "rsvp"> {
  const { data } = await supabase.from("events").select("event_kind").eq("id", id).single()
  return data?.event_kind === "rsvp" ? "rsvp" : "paid"
}

function readTicket(fd: FormData, kind: "paid" | "rsvp") {
  const fields = {
    name: str(fd, "name"),
    price: str(fd, "price").replace(/[,\s₦]/g, ""),
    quantity: str(fd, "quantity").replace(/[,\s]/g, ""),
    max_per_order: str(fd, "max_per_order") || "10",
    description: str(fd, "description"),
  }
  const errors: string[] = []
  const price = kind === "rsvp" ? 0 : fields.price === "" ? NaN : Number(fields.price)
  const quantity = Number(fields.quantity)
  const maxPer = Number(fields.max_per_order)
  if (!fields.name || fields.name.length > 60) errors.push("Name the ticket, for example Regular or VIP.")
  if (kind === "paid" && (!Number.isFinite(price) || price < MIN_TICKET_NAIRA || price > 10_000_000)) errors.push(`Enter a price of at least ₦${MIN_TICKET_NAIRA.toLocaleString("en-NG")}. Paid-ticket events can't have free tickets; for a free event, create a Free RSVP event.`)
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000) errors.push("Enter how many tickets (1 to 1,000,000).")
  if (!Number.isInteger(maxPer) || maxPer < 1 || maxPer > 50) errors.push("Tickets per order must be 1 to 50.")
  return { fields, errors, price_kobo: Math.round(price * 100), quantity, maxPer }
}

export async function updateTicketType(_prev: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await requireHost()
  const id = str(fd, "id")
  const event_id = str(fd, "event_id")
  const kind = await eventKind(supabase, event_id)
  const { fields, errors, price_kobo, quantity, maxPer } = readTicket(fd, kind)
  if (errors.length) return report({ status: "error", message: errors.join(" "), fields })

  const { data: current } = await supabase.from("ticket_types").select("sold, price_kobo").eq("id", id).single()
  if (!current) return report({ status: "error", message: "We couldn't find that ticket.", fields })
  if (quantity < current.sold) return report({ status: "error", message: `You've already sold ${current.sold}. The total can't go below that.`, fields })
  if (current.sold > 0 && price_kobo !== current.price_kobo) return report({ status: "error", message: "The price is locked once tickets have sold. Add a new ticket type instead.", fields })

  const { error } = await supabase
    .from("ticket_types")
    .update({ name: fields.name, description: fields.description, price_kobo, quantity, max_per_order: maxPer })
    .eq("id", id)
  if (error) return report({ status: "error", message: "We couldn't save the ticket. Try again.", fields })
  await revalidateEvent(supabase, event_id)
  return report({ status: "ok", message: `${fields.name} saved.` })
}

// Show the outcome of a switch or upload as a banner, then hand the result back.
async function done<T extends { ok: boolean; message?: string }>(r: T, okText: string): Promise<T> {
  await flash(r.ok ? "ok" : "error", r.ok ? okText : r.message ?? "That didn't save. Try again.")
  return r
}

async function revalidateEvent(supabase: Awaited<ReturnType<typeof requireHost>>["supabase"], eventId: string) {
  revalidatePath("/dashboard", "layout")
  revalidatePath(`/dashboard/events/${eventId}`)
  const { data } = await supabase.from("events").select("slug").eq("id", eventId).single()
  if (data) revalidatePath(`/e/${data.slug}`)
}

export async function setFeeMode(fd: FormData) {
  const { supabase } = await requireHost()
  const id = str(fd, "id")
  const mode = str(fd, "fee_mode")
  if (mode !== "buyer" && mode !== "absorb") return
  const { error } = await supabase.from("events").update({ fee_mode: mode }).eq("id", id)
  await flash(error ? "error" : "ok", error ? "We couldn't save the fee setting." : "Fee setting saved.")
  await revalidateEvent(supabase, id)
}

async function replaceImage(bucket: Bucket, url: string, oldUrl: string | null, userId: string, supabase: Awaited<ReturnType<typeof requireHost>>["supabase"]) {
  if (url && !isOwnImage(url, bucket, userId)) return false
  const oldPath = objectPath(oldUrl, bucket)
  if (oldPath && oldUrl !== url) await supabase.storage.from(bucket).remove([oldPath])
  return true
}

export async function saveEventBanner(eventId: string, url: string): Promise<{ ok: boolean; message?: string }> {
  const { supabase, userId } = await requireHost()
  const { data: ev } = await supabase.from("events").select("cover_url").eq("id", eventId).eq("host_id", userId).single()
  if (!ev) return done({ ok: false, message: "We couldn't find that event." }, "Banner saved.")
  if (!(await replaceImage("event-banners", url, ev.cover_url, userId, supabase))) return done({ ok: false, message: "That image couldn't be used." }, "Banner saved.")
  const { error } = await supabase.from("events").update({ cover_url: url || null }).eq("id", eventId)
  if (error) return done({ ok: false, message: "We couldn't save the banner. Try again." }, "Banner saved.")
  await revalidateEvent(supabase, eventId)
  return done({ ok: true }, "Banner saved.")
}

// Get DP frame: the host's design plus where the guest's photo and name go. null turns it off.
export async function saveDpFrame(eventId: string, raw: unknown): Promise<{ ok: boolean; message?: string }> {
  const { supabase, userId } = await requireHost()
  const okText = raw === null ? "Get DP turned off." : "DP frame saved."
  const { data: ev } = await supabase.from("events").select("slug, dp_frame, event_kind, rsvp_plan").eq("id", eventId).eq("host_id", userId).single()
  if (!ev) return done({ ok: false, message: "We couldn't find that event." }, okText)
  const frame = raw === null ? null : parseDpFrame(raw)
  if (raw !== null && !frame) return done({ ok: false, message: "That frame couldn't be saved. Try again." }, okText)
  if (frame && !dpPlanOk(ev)) return done({ ok: false, message: "Get DP comes with Basic and higher RSVP plans." }, okText)
  if (frame && !isOwnImage(frame.url, "event-banners", userId)) return done({ ok: false, message: "That design couldn't be used. Upload it again." }, okText)
  const { error } = await supabase.from("events").update({ dp_frame: frame }).eq("id", eventId)
  if (error) return done({ ok: false, message: "We couldn't save the frame. Try again later." }, okText)
  // Remove the old design once the new one is saved.
  const oldPath = objectPath(parseDpFrame(ev.dp_frame)?.url ?? null, "event-banners")
  if (oldPath && oldPath !== objectPath(frame?.url ?? null, "event-banners")) await supabase.storage.from("event-banners").remove([oldPath])
  revalidatePath(`/dashboard/events/${eventId}`)
  revalidatePath(`/e/${ev.slug}`)
  revalidatePath(`/e/${ev.slug}/dp`)
  return done({ ok: true }, okText)
}

// Floor plan board. null removes the plan and everyone's seat.
export async function saveFloorPlan(eventId: string, raw: unknown, shown: boolean): Promise<{ ok: boolean; message?: string; unseated?: number }> {
  const { supabase, userId } = await requireHost()
  const okText = raw === null ? "Floor plan removed." : "Floor plan saved."
  const { data: ev } = await supabase.from("events").select("slug, event_kind, rsvp_plan").eq("id", eventId).eq("host_id", userId).single()
  if (!ev) return done({ ok: false, message: "We couldn't find that event." }, okText)
  const plan = raw === null ? null : parseFloorPlan(raw)
  if (raw !== null && !plan) return done({ ok: false, message: "That floor plan couldn't be saved. Try again." }, okText)
  if (plan && !floorPlanOk(ev)) return done({ ok: false, message: "Floor plans come with Basic and higher RSVP plans." }, okText)
  const { data, error } = await supabase.rpc("save_floor_plan", { p_event: eventId, p_plan: plan as unknown as Json, p_shown: shown })
  if (error) return done({ ok: false, message: dbMessage(error, "We couldn't save the floor plan. Try again later.") }, okText)
  revalidatePath(`/dashboard/events/${eventId}`)
  revalidatePath(`/e/${ev.slug}`)
  return done({ ok: true, unseated: (data as { unseated?: number } | null)?.unseated ?? 0 }, okText)
}

// Seat guests, move them, or (item null) take their seat away. The board shows the result itself.
export async function seatGuests(eventId: string, moves: SeatMove[]): Promise<{ ok: boolean; message?: string }> {
  const { supabase } = await requireHost()
  if (!Array.isArray(moves) || !moves.length || moves.length > 6000) return { ok: false, message: "Nothing to change." }
  const { error } = await supabase.rpc("seat_guests", { p_event: eventId, p_moves: moves.map((m) => ({ t: String(m.t), i: m.i, s: m.s })) })
  if (error) return { ok: false, message: dbMessage(error, "That didn't save. Try again later.") }
  return { ok: true }
}

// The seating screen holds everyone seated and the first few thousand waiting. These reach the rest.
export async function findGuests(eventId: string, name: string): Promise<FloorGuest[]> {
  const { supabase } = await requireHost()
  const q = String(name).trim().slice(0, 80)
  if (q.length < 2) return []
  const { data } = await supabase.rpc("seating_guests", { p_event: eventId, p_find: q })
  return (data as unknown as Seating | null)?.guests ?? []
}
export async function loadSeating(eventId: string): Promise<Seating | null> {
  const { supabase } = await requireHost()
  const { data } = await supabase.rpc("seating_guests", { p_event: eventId })
  return data as unknown as Seating | null
}

export async function saveHostLogo(url: string): Promise<{ ok: boolean; message?: string }> {
  const { supabase, userId } = await requireHost()
  const { data: p } = await supabase.from("profiles").select("logo_url").eq("id", userId).single()
  if (!(await replaceImage("host-logos", url, p?.logo_url ?? null, userId, supabase))) return done({ ok: false, message: "That image couldn't be used." }, "Logo saved.")
  const { error } = await supabase.from("profiles").update({ logo_url: url || null }).eq("id", userId)
  if (error) return done({ ok: false, message: "We couldn't save the logo. Try again." }, "Logo saved.")
  revalidatePath("/dashboard", "layout")
  revalidatePath("/e/[slug]", "page")
  return done({ ok: true }, "Logo saved.")
}

export async function deleteTicketType(fd: FormData) {
  const { supabase } = await requireHost()
  const id = str(fd, "id")
  const event_id = str(fd, "event_id")
  const { error, count } = await supabase.from("ticket_types").delete({ count: "exact" }).eq("id", id).eq("sold", 0)
  await flash(error || !count ? "error" : "ok", error || !count ? "That ticket type has sales, so it can't be removed." : "Ticket type removed.")
  await revalidateEvent(supabase, event_id)
}

export async function updateProfile(_prev: FormState, fd: FormData): Promise<FormState> {
  const { supabase, userId } = await requireHost()
  const fields = {
    display_name: str(fd, "display_name"),
    bio: str(fd, "bio"),
    contact_whatsapp: str(fd, "contact_whatsapp"),
    contact_phone: str(fd, "contact_phone"),
    contact_email: str(fd, "contact_email").toLowerCase(),
    website: str(fd, "website"),
    instagram: str(fd, "instagram").replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/$/, ""),
    phone: str(fd, "phone"),
  }
  const fail = (message: string) => report({ status: "error" as const, message, fields })
  if (fields.display_name.length < 2 || fields.display_name.length > 80) return fail("Enter the name guests will see (2 to 80 characters).")
  if (fields.bio.length > 280) return fail("Keep the short description under 280 characters.")

  const toIntl = (v: string) => {
    const d = v.replace(/[\s()-]/g, "")
    if (/^0[789][01]\d{8}$/.test(d)) return "234" + d.slice(1)
    if (/^\+?234[789][01]\d{8}$/.test(d)) return d.replace(/^\+/, "")
    return null
  }
  const whatsapp = fields.contact_whatsapp ? toIntl(fields.contact_whatsapp) : null
  if (fields.contact_whatsapp && !whatsapp) return fail("Enter the WhatsApp number as a Nigerian number, like 0803 123 4567.")
  const call = fields.contact_phone ? toIntl(fields.contact_phone) : null
  if (fields.contact_phone && !call) return fail("Enter the call number as a Nigerian number, like 0803 123 4567.")
  if (!whatsapp && !call) return fail("Add a WhatsApp or call number so guests can reach you. You need one to publish events.")
  if (fields.contact_email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(fields.contact_email)) return fail("Check the contact email.")
  let website = fields.website
  if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`
  if (website && !/^https?:\/\/[^\s/]+\.[^\s]{2,}/i.test(website)) return fail("Check the website address.")
  if (fields.instagram && !/^[A-Za-z0-9._]{1,30}$/.test(fields.instagram)) return fail("Check the Instagram username.")
  const phone = fields.phone ? toIntl(fields.phone) : null
  if (fields.phone && !phone) return fail("Enter your private number as a Nigerian number, like 0803 123 4567.")

  const { error: e1 } = await supabase.from("profiles").update({
    display_name: fields.display_name,
    bio: fields.bio,
    contact_whatsapp: whatsapp,
    contact_phone: call,
    contact_email: fields.contact_email || null,
    website: website || null,
    instagram: fields.instagram || null,
  }).eq("id", userId)
  const { error: e2 } = await supabase.from("host_contacts").upsert({ host_id: userId, phone })
  if (e1 || e2) return fail("We couldn't save your profile. Try again.")
  revalidatePath("/dashboard", "layout")
  revalidatePath("/e/[slug]", "page")
  return report({ status: "ok", message: "Profile saved." })
}

// Called from the switches in the host tools. Row Level Security limits both to the event's host.
export async function setTicketOnSale(ticketId: string, eventId: string, onSale: boolean): Promise<{ ok: boolean }> {
  const { supabase } = await requireHost()
  const { error } = await supabase.from("ticket_types").update({ on_sale: onSale }).eq("id", ticketId).eq("event_id", eventId)
  if (error) return done({ ok: false }, "")
  await revalidateEvent(supabase, eventId)
  return done({ ok: true }, onSale ? "Ticket type is on sale." : "Ticket type paused. Guests can't buy it for now.")
}

export async function saveFeeMode(eventId: string, mode: "buyer" | "absorb"): Promise<{ ok: boolean }> {
  if (mode !== "buyer" && mode !== "absorb") return done({ ok: false }, "Fee setting saved.")
  const { supabase } = await requireHost()
  const { error } = await supabase.from("events").update({ fee_mode: mode }).eq("id", eventId)
  if (error) return done({ ok: false }, "Fee setting saved.")
  await revalidateEvent(supabase, eventId)
  return done({ ok: true }, "Fee setting saved.")
}

// Move the sign-in email to a new address. Supabase emails a confirmation link; the change only
// takes effect once it's clicked (with "secure email change" on, both addresses must confirm).
export async function changeEmail(_prev: FormState, fd: FormData): Promise<FormState> {
  const email = str(fd, "email").toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return report({ status: "error", message: "Enter a valid email address.", fields: { email } })
  const { supabase, email: current } = await getUserId()
  if (email === (current ?? "").toLowerCase()) return report({ status: "error", message: "That's already your sign-in email.", fields: { email } })
  const origin = await siteOrigin()
  const { error } = await supabase.auth.updateUser({ email }, { emailRedirectTo: `${origin}/auth/callback?next=/dashboard/profile` })
  if (error) {
    const msg = /already|registered|exists/i.test(error.message) ? "Another Ganor account already uses that email." : /rate|seconds/i.test(error.message) ? "Too many tries. Wait a minute and try again." : "We couldn't start the change. Try again in a moment."
    return report({ status: "error", message: msg, fields: { email } })
  }
  return report({ status: "ok", message: `Check ${email} for a confirmation link. Your sign-in email changes once you click it. If asked, confirm from your current inbox too.`, fields: { email } })
}

// Bank name enquiry for the payout form: once a host enters a NUBAN and picks a bank, Paystack asks
// the bank whose name is on the account. Limited per host (public.payout_lookup_ok) so it can't be
// used to look up strangers' accounts in bulk.
export type LookupResult = { status: "found"; name: string } | { status: "notfound"; bank: string } | { status: "unavailable" } | { status: "limited" }

async function lookupName(supabase: Awaited<ReturnType<typeof getUserId>>["supabase"], bankCode: string, accountNumber: string): Promise<LookupResult> {
  const { canResolve, resolveAccount, findBank } = await import("@/lib/paystack")
  if (!canResolve()) return { status: "unavailable" }
  const bank = await findBank(bankCode)
  if (!bank || !/^\d{10}$/.test(accountNumber)) return { status: "unavailable" }
  const { data: ok, error } = await supabase.rpc("payout_lookup_ok")
  if (error) return { status: "unavailable" }
  if (!ok) return { status: "limited" }
  const r = await resolveAccount(bankCode, accountNumber)
  return r.status === "notfound" ? { status: "notfound", bank: bank.name } : r
}

export async function lookupPayoutAccount(bankCode: string, accountNumber: string): Promise<LookupResult> {
  const { supabase, userId } = await getUserId()
  if (!userId) return { status: "unavailable" }
  return lookupName(supabase, String(bankCode ?? "").trim(), String(accountNumber ?? "").replace(/\s+/g, ""))
}

// Payout account: the details Paystack needs to pay a host (settlement bank, NUBAN, account name).
export async function savePayout(_prev: FormState, fd: FormData): Promise<FormState> {
  const { findBank } = await import("@/lib/paystack")
  const fields = {
    account_type: str(fd, "account_type") === "business" ? "business" : "individual",
    business_name: str(fd, "business_name"),
    bank_code: str(fd, "bank_code"),
    account_number: str(fd, "account_number").replace(/\s+/g, ""),
    account_name: str(fd, "account_name"),
    settlement_email: str(fd, "settlement_email").toLowerCase(),
    settlement_phone: str(fd, "settlement_phone"),
  }
  const fail = (message: string) => report({ status: "error" as const, message, fields })
  if (!/^\d{10}$/.test(fields.account_number)) return fail("Account number is the 10-digit NUBAN on your bank app or statement.")
  const bank = await findBank(fields.bank_code)
  if (!bank) return fail("Pick your bank.")
  if (fields.business_name.length < 2) return fail(fields.account_type === "business" ? "Enter the registered business name." : "Enter the name payouts should be made out to.")
  if (fields.settlement_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.settlement_email)) return fail("Check the payout email address.")
  if (!fd.get("confirm")) return fail("Tick the box to confirm the account is yours or your business's.")
  const { supabase, userId } = await getUserId()
  if (!userId) return fail("Sign in again.")

  // The bank's own name for the account wins over anything typed. If the lookup can't run right now,
  // the typed name is kept and Ganor's finance team confirms it before paid tickets go on sale.
  const named = await lookupName(supabase, fields.bank_code, fields.account_number)
  if (named.status === "notfound") return fail(`${bank.name} has no account with that number. Check the number and the bank.`)
  if (named.status === "found") fields.account_name = named.name
  if (fields.account_name.length < 2) return fail("Enter the account name exactly as your bank shows it.")

  // Insert the first time, update after. (An upsert also rewrites host_id, which hosts can't update.)
  const row = {
    account_type: fields.account_type, business_name: fields.business_name, bank_code: bank.code, bank_name: bank.name,
    account_number: fields.account_number, account_name: fields.account_name,
    settlement_email: fields.settlement_email || null, settlement_phone: fields.settlement_phone || null,
  }
  const { data: existing, error: readErr } = await supabase.from("payout_accounts").select("host_id").eq("host_id", userId).maybeSingle()
  if (readErr) return fail("We couldn't save those details. Try again later.")
  const { error } = existing
    ? await supabase.from("payout_accounts").update(row).eq("host_id", userId)
    : await supabase.from("payout_accounts").insert({ host_id: userId, ...row })
  if (error) return fail("We couldn't save those details. Try again later.")
  revalidatePath("/dashboard/profile")
  revalidatePath("/dashboard", "layout")
  return report({ status: "ok", message: named.status === "found" ? "Saved. Your bank confirmed the account name. Ganor sets up settlement, then your share of each paid ticket goes straight to this account." : "Saved. Ganor confirms the account name, then your share of each paid ticket settles straight to this account. You'll see the status here." })
}

// RSVP questions for free tickets. Kept short on purpose: guests answer on a phone at the door.
export async function saveRsvpFields(_prev: FormState, fd: FormData): Promise<FormState> {
  const { parseRsvpFields } = await import("@/lib/rsvp")
  const id = str(fd, "event_id")
  let parsed: unknown = []
  try { parsed = JSON.parse(String(fd.get("fields") ?? "[]")) } catch { return { status: "error", message: "Something went wrong. Try again." } }
  const fields = parseRsvpFields(parsed)
  const keys = new Set<string>()
  for (const f of fields) {
    if (keys.has(f.key)) return report({ status: "error", message: "Two questions are the same. Remove one." })
    keys.add(f.key)
    if (f.label.trim().length < 2) return report({ status: "error", message: "Give every custom question a label." })
    if (f.type === "select" && (f.options?.length ?? 0) < 2) return report({ status: "error", message: `Add at least two choices for “${f.label}”.` })
  }
  const { supabase, userId } = await getUserId()
  if (!userId) return report({ status: "error", message: "Sign in again." })
  const { planInForce, questionLimit } = await import("@/lib/plans")
  const { data: ev } = await supabase.from("events").select("rsvp_plan, plan_paid_at, status, event_kind").eq("id", id).eq("host_id", userId).maybeSingle()
  if (!ev) return report({ status: "error", message: "We couldn't find that event." })
  const allowed = questionLimit(planInForce(ev))
  if (fields.length > allowed) return report({ status: "error", message: `Your plan allows up to ${allowed} questions${planInForce(ev) !== ev.rsvp_plan ? " until the new plan is paid" : ""}.` })
  const { error } = await supabase.from("events").update({ rsvp_fields: fields }).eq("id", id).eq("host_id", userId)
  if (error) return report({ status: "error", message: "We couldn't save the questions. Try again." })
  revalidatePath(`/dashboard/events/${id}`)
  return report({ status: "ok", message: fields.length ? "Saved. Guests answer these when they RSVP." : "Saved. Guests only give their name and phone." })
}

// RSVP event that hasn't been paid for: move to any plan, up, down or Free. A paid plan is locked (the database checks too).
// On a live free event the bigger limit starts once the plan is paid.
export async function changePlan(fd: FormData) {
  const { RSVP_PLANS, planById, questionLimit } = await import("@/lib/plans")
  const { parseRsvpFields } = await import("@/lib/rsvp")
  const id = str(fd, "event_id")
  const plan = RSVP_PLANS.find((p) => p.id === str(fd, "plan"))
  const { supabase, userId } = await getUserId()
  if (!userId || !plan) return
  const { data: ev } = await supabase.from("events").select("rsvp_plan, plan_paid_at, rsvp_fields, event_kind, ticket_types(id, quantity, sold, price_kobo)").eq("id", id).eq("host_id", userId).maybeSingle()
  const back = `/dashboard/events/${id}#plan`
  const stop = async (message: string): Promise<never> => { await flash("error", message); redirect(back) }
  if (!ev || ev.event_kind !== "rsvp") return stop("We couldn't find that event.")
  if (ev.plan_paid_at) return stop("This plan is already paid, so it can't be changed. Email support@ganor.ng if you need more guests.")
  if (ev.rsvp_plan === plan.id) redirect(back)

  const before = planById(ev.rsvp_plan)
  const fields = parseRsvpFields(ev.rsvp_fields)
  const { data: done, error } = await supabase.from("events")
    .update({ rsvp_plan: plan.id, ...(fields.length > questionLimit(plan.id) ? { rsvp_fields: fields.slice(0, questionLimit(plan.id)) } : {}) })
    .eq("id", id).eq("host_id", userId).is("plan_paid_at", null).select("id").maybeSingle()
  if (error) return stop(isFreeLimitError(error.message) ? freeLimitText(error.message) : dbMessage(error, "We couldn't change the plan. Try again later."))
  if (!done) return stop("This plan is already paid, so it can't be changed.")

  // The guest limit follows the plan: a ticket set to the old plan's full size grows with it, and none is bigger than the new plan.
  for (const t of ev.ticket_types.filter((x) => x.price_kobo === 0)) {
    const quantity = Math.max(t.sold, 1, t.quantity >= before.cap ? plan.cap : Math.min(t.quantity, plan.cap))
    if (quantity !== t.quantity) await supabase.from("ticket_types").update({ quantity }).eq("id", t.id)
  }
  await flash("ok", plan.price === 0 ? "You're on the Free plan. Nothing to pay." : `${plan.name} plan chosen. Pay with the reference in the Plan card.`)
  revalidatePath("/dashboard", "layout")
  redirect(plan.price === 0 ? back : `/dashboard/events/${id}?upgraded=${plan.id}#plan`)
}

// Hide or bring back the "Finish setting up" list on the overview.
export async function setSetupHidden(fd: FormData) {
  const { supabase, userId } = await requireHost()
  const hide = fd.get("hide") === "1"
  const { error } = await supabase.from("profiles").update({ setup_hidden_at: hide ? new Date().toISOString() : null }).eq("id", userId)
  await flash(error ? "error" : "ok", error ? "We couldn't change that. Try again." : hide ? "To-do list hidden. Bring it back from the top of your overview any time." : "Your to-do list is back on the overview.")
  revalidatePath("/dashboard", "layout")
}

// Marketing emails: only ever sent to hosts who ticked the box. The wording they saw is kept with their choice.
export async function saveMarketing(_prev: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await requireHost()
  const on = fd.get("marketing") === "1"
  const { error } = await supabase.rpc("set_marketing_consent", { p_ok: on, p_wording: "host-email-2026-12-v1" })
  if (error) return report({ status: "error", message: "We couldn't save that. Try again later." })
  revalidatePath("/dashboard/profile")
  return report({ status: "ok", message: on ? "Saved. You'll get our marketing emails." : "Saved. No marketing emails." })
}

// Pay for an RSVP plan on Paystack. The database sets the price from the plan on the event.
export async function payForPlan(fd: FormData) {
  const { supabase, userId } = await requireHost()
  const id = str(fd, "event_id")
  const back = `/dashboard/events/${id}#plan`
  const { payMode, startPayment } = await import("@/lib/paystack")
  const { rsvpKey, siteOrigin } = await import("@/lib/rsvp-guard")
  const { planById } = await import("@/lib/plans")
  const mode = payMode()
  const { data: who } = await supabase.auth.getUser()
  const email = who.user?.id === userId ? who.user?.email : null
  if (!mode || !email) { await flash("error", "Payments are paused for a moment. Try again later."); redirect(back) }
  const { data, error } = await supabase.rpc("plan_checkout_start", { p_key: rsvpKey(), p_mode: mode, p_event: id })
  if (error) { await flash("error", dbMessage(error, "We couldn't start your payment. Try again later.")); redirect(back) }
  const c = data as { reference: string; total_kobo: number; plan: string; title: string }
  const origin = await siteOrigin()
  const url = await startPayment({ reference: c.reference, amountKobo: c.total_kobo, email, callback: `${origin}/pay/${c.reference}`, cancel: `${origin}${back}`, label: `${planById(c.plan).name} plan · ${c.title}`.slice(0, 120) })
  if (!url) { await flash("error", "We couldn't open the payment page. You haven't been charged. Try again later."); redirect(back) }
  redirect(url)
}

// The host has sent a guest's money back: the ticket stops working, the place reopens and the guest gets an email.
export async function markRefunded(fd: FormData) {
  const { supabase } = await requireHost()
  const { data, error } = await supabase.rpc("host_mark_refunded", { p_order: str(fd, "order_id") })
  if (error) { await flash("error", dbMessage(error, "We couldn't mark that refunded. Try again later.")); return }
  const r = data as { email: string | null; name: string; total_kobo: number; refund_kobo: number; cancelled: boolean; event: string }
  const { sendRefundEmail } = await import("@/lib/mail")
  const { formatNaira } = await import("@/lib/ganor")
  const told = r.email ? await sendRefundEmail({ to: r.email, name: r.name, event: r.event, amount: formatNaira(r.refund_kobo), cancelled: r.cancelled }) : false
  await flash("ok", `Marked refunded. ${r.name}'s ticket no longer works${told ? ", and we've emailed them" : ""}.`)
  revalidatePath("/dashboard", "layout")
}
