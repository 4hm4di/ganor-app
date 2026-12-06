import type { Metadata } from "next"
import Link from "next/link"
import { headers } from "next/headers"
import { Icon } from "@/components/Icon"
import { MISSING_HEADER, type MissingKind } from "@/lib/missing"

export const metadata: Metadata = { title: "Page not found", robots: { index: false } }

// One 404 page, worded for what was missing. The proxy names it (event, ticket, host event).
const COPY: Record<Exclude<MissingKind, ""> | "page", { kicker: string; title: string; text: string; cta: { href: string; label: string } }> = {
  event: { kicker: "Event not found", title: "This event isn\u2019t on Ganor.", text: "The link may have a typo, or the host took the event down.", cta: { href: "/events", label: "Find events" } },
  ticket: { kicker: "Ticket not found", title: "This ticket link doesn\u2019t work.", text: "Open the link from your WhatsApp ticket message again, or ask the host to resend your ticket.", cta: { href: "/events", label: "Find events" } },
  dp: { kicker: "Get DP", title: "This DP link isn\u2019t open.", text: "The host hasn\u2019t set it up yet, or the event isn\u2019t live. Check the event page, or ask the host for the link.", cta: { href: "/events", label: "Find events" } },
  "host-event": { kicker: "Event not found", title: "This event isn\u2019t in your account.", text: "It may have been deleted, or it belongs to another host account.", cta: { href: "/dashboard/events", label: "My events" } },
  page: { kicker: "Page not found", title: "We can\u2019t find that page.", text: "The page may have moved, or the link has a typo.", cta: { href: "/events", label: "Find events" } },
}

export default async function NotFound() {
  const kind = ((await headers()).get(MISSING_HEADER) ?? "") as MissingKind
  const c = COPY[kind || "page"] ?? COPY.page
  return (
    <div className="wrap nf">
      <div className="nf__ticket" aria-hidden="true">
        <span className="nf__code">404</span>
        <span className="nf__stub"><Icon name="ticket" size={28} /></span>
      </div>
      <div className="nf__text">
        <span className="kicker">{c.kicker}</span>
        <h1>{c.title}</h1>
        <p className="muted">{c.text}</p>
        <div className="nf__actions">
          <Link href={c.cta.href} className="btn btn--primary"><span>{c.cta.label}</span><span className="btn__arrow" aria-hidden="true"><Icon name="arrow" /></span></Link>
          <a href="https://ganor.ng" className="btn btn--ghost btn--plain">Ganor homepage</a>
        </div>
      </div>
    </div>
  )
}
