import { eventPreview } from "@/lib/previewImage"
import { publicClient } from "@/lib/supabase/public"
import type { TicketEvent } from "@/lib/ticketPicture"

// The picture shown above an event link in WhatsApp when the host hasn't added a banner.
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const slug = decodeURIComponent((await params).slug)
  const { data, error } = await publicClient(slug).from("events").select("title, starts_at, ends_at, venue_name, city").eq("slug", slug).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return new Response("Not found", { status: 404 })
  return eventPreview(data as TicketEvent, { tag: "YOU'RE INVITED", stub: "Get your ticket", cache: "public, max-age=600" })
}
