import { PHASE_LABEL, type EventPhase } from "@/lib/ganor"

// waiting: an upcoming paid event whose paid tickets can't be bought yet (payments not open
// for this host). It reads "Sales open soon" instead of "On sale", so the host isn't misled.
export function PhasePill({ phase, waiting = false }: { phase: EventPhase; waiting?: boolean }) {
  const wait = waiting && phase === "upcoming"
  return (
    <span className={`pill pill--${wait ? "waiting" : phase}`}>
      {phase === "live" && <i className="pill__dot" aria-hidden="true" />}
      {wait ? SALES_WAITING_LABEL : PHASE_LABEL[phase]}
    </span>
  )
}

export const SALES_WAITING_LABEL = "Sales open soon"
