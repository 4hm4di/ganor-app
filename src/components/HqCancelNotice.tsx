import Link from "next/link"
import { Icon } from "@/components/Icon"
import { formatDate } from "@/lib/ganor"

// Shown to a host when Ganor HQ cancelled one of their events, with the reason HQ gave.
export function HqCancelNotice({ note, at, title, href }: { note: string; at: string; title?: string; href?: string }) {
  return (
    <div className="alert alert--error hqnote" role="status">
      <Icon name="warning" />
      <span>
        <span><b>{title ? <>Ganor cancelled &ldquo;{title}&rdquo;</> : "Ganor cancelled this event"}</b><small className="hqnote__when"> · {formatDate(at, { day: "numeric", month: "short", year: "numeric" })}</small></span>
        <span className="hqnote__note">{note}</span>
        <small className="hqnote__help">Questions? Email support@ganor.ng or call 0810 674 2222.</small>
      </span>
      {href && <Link href={href} className="alert__link">Open event</Link>}
    </div>
  )
}
