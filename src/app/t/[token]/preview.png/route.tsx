import { eventPreview } from "@/lib/previewImage"
import { getTicket } from "../ticket"

// The picture shown above a ticket link in WhatsApp.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const v = await getTicket((await params).token)
  if (!v) return new Response("Not found", { status: 404 })
  const n = v.tickets.length
  return eventPreview({ ...v.event, host: v.host }, { tag: "YOUR TICKET", stub: n > 1 ? `${n} tickets` : v.tickets[0]?.type ?? "Ticket", cache: "private, no-store, max-age=0" })
}
