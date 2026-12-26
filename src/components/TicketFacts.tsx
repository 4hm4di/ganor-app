import { Icon } from "@/components/Icon"
import { FACT_ICONS } from "@/lib/ticketPicture"

// Label and value pairs on a ticket, each with its icon, in two even columns (one when space is tight).
// A `wide` fact takes the whole row, and so does one left on its own at the end.
export function TicketFacts({ facts }: { facts: { label: string; value: string; wide?: boolean }[] }) {
  return (
    <div className="tfacts-box">
      <dl className="tfacts">
        {facts.map((f) => (
          <div key={f.label} className={f.wide ? "is-wide" : ""}>
            <dt><Icon name={FACT_ICONS[f.label] ?? "info"} size={16} />{f.label}</dt>
            <dd>{f.value.replace(/ (am|pm)\b/g, "\u00A0$1")}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
