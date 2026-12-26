"use client"

import { useActionState, useRef } from "react"
import { submitRsvp, type RsvpState } from "./rsvp"
import { TicketQr } from "@/components/TicketQr"
import { TicketLinkActions } from "@/components/TicketLinkActions"
import type { RsvpField } from "@/lib/rsvp"
import { SubmitButton } from "@/components/SubmitButton"
import { Icon } from "@/components/Icon"
import { GetDpLink } from "@/components/GetDpLink"
import { HumanCheck, waitForAnswer } from "@/components/HumanCheck"
import { TURNSTILE_FIELD } from "@/lib/turnstile"
import { TicketFacts } from "@/components/TicketFacts"
import { ticketDate, ticketMessage, ticketTime, ticketVenue, type TicketEvent } from "@/lib/ticketPicture"

export function RsvpForm({ eventId, event, options, fields, stamp, full, dpHref }: { eventId: string; event: TicketEvent; options: { id: string; name: string; left: number }[]; fields: RsvpField[]; stamp: string; full?: boolean; dpHref?: string }) {
  const humanRef = useRef("")
  const [state, action] = useActionState<RsvpState, FormData>(async (prev, fd) => {
    fd.set(TURNSTILE_FIELD, await waitForAnswer(humanRef))
    return submitRsvp(prev, fd)
  }, { status: "idle" })
  const open = options.filter((o) => o.left > 0)

  if (state.status === "ok") {
    const first = state.name.split(/\s+/)[0]
    return (
      <div className="rsvpok" role="status">
        <Icon name="check-circle" size={36} />
        <b className="rsvpok__title">You&rsquo;re on the list, {first}</b>
        <span className="small muted">{event.title}</span>
        <TicketQr text={state.code} />
        <span className="rsvpok__code">{state.code}</span>
        <TicketFacts facts={[
          { label: "Date", value: ticketDate(event) },
          { label: "Time", value: ticketTime(event) },
          { label: "Venue", value: ticketVenue(event), wide: true },
          { label: "Name", value: state.name },
          { label: "Ticket", value: state.ticket },
        ]} />
        <div className="rsvpok__save">
          <b>Save your ticket now</b>
          <span className="small muted">Send it to your own WhatsApp so it&rsquo;s there on event day.{state.emailed ? " We also emailed it to you." : ""}</span>
          <TicketLinkActions link={state.link} phone={state.phone}
            message={ticketMessage(event, state.link, { name: state.name, tickets: [{ type: state.ticket, code: state.code }] })}
            pictures={[{ ...event, name: state.name, type: state.ticket, code: state.code }]} />
        </div>
        {dpHref && <GetDpLink href={dpHref} name={state.name} />}
        <span className="small muted">Show the QR code or read out the code at the gate. Keep the link private: anyone with it can open your ticket.</span>
      </div>
    )
  }
  if (full || !open.length) {
    return (
      <div className="alert alert--info" role="status"><Icon name="info" /><span><b>This event is full.</b> Already registered? Open the ticket link you saved, or ask the host to resend it.</span></div>
    )
  }
  const v = state.status === "error" ? state.values ?? {} : {}

  return (
    <form action={action} className="rsvpf" key={state.status === "error" ? JSON.stringify(v) : "f"} noValidate>
      <input type="hidden" name="event_id" value={eventId} />
      <input type="hidden" name="stamp" value={stamp} />
      <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: "absolute", left: "-9999px", width: 1, height: 1 }} />
      {state.status === "error" && <div className="alert alert--error" role="alert"><Icon name="warning" /><span>{state.message}</span></div>}
      {open.length > 1 ? (
        <label className="field"><span className="field__label">Which one?</span>
          <select name="ticket_type" required defaultValue={v.ticket_type ?? open[0].id}>
            {open.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.left} left)</option>)}
          </select>
        </label>
      ) : <input type="hidden" name="ticket_type" value={open[0].id} />}
      <label className="field"><span className="field__label">Full name</span>
        <input name="name" required minLength={2} maxLength={80} autoComplete="name" defaultValue={v.name ?? ""} />
      </label>
      <label className="field"><span className="field__label">Phone number</span>
        <input name="phone" type="tel" required inputMode="tel" autoComplete="tel" defaultValue={v.phone ?? ""} placeholder="0803 123 4567" />
        <span className="field__hint">The host uses this to reach you about the event.</span>
      </label>
      {fields.map((f) => (
        <label className="field" key={f.key}>
          <span className="field__label">{f.label}{!f.required && <small> (optional)</small>}</span>
          {f.type === "select" ? (
            <select name={`a_${f.key}`} required={f.required} defaultValue={v[`a_${f.key}`] ?? ""}>
              <option value="">{f.required ? "Choose one" : "Skip"}</option>
              {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : (
            <input name={`a_${f.key}`} type={f.type === "email" ? "email" : "text"} inputMode={f.type === "email" ? "email" : undefined} autoComplete={f.type === "email" ? "email" : f.key === "org" ? "organization" : "off"} autoCapitalize={f.type === "email" ? "none" : undefined} required={f.required} maxLength={200} defaultValue={v[`a_${f.key}`] ?? ""} />
          )}
        </label>
      ))}
      <div className="rsvpf__send">
        <HumanCheck answerRef={humanRef} round={state} />
        <SubmitButton block pendingText="Saving your place…">RSVP for free</SubmitButton>
      </div>
      <p className="small muted">Your details go to the host of this event. See Ganor&rsquo;s <a href="https://ganor.ng/privacy.html">privacy policy</a>.</p>
    </form>
  )
}
