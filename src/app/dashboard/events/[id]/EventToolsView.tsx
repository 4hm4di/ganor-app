import { RsvpBuilder } from "./RsvpBuilder"
import { ResendTicket } from "./ResendTicket"
import { PlanPicker } from "./PlanPicker"
import { RunAgain } from "./RunAgain"
import { DpEditor } from "./DpEditor"
import { dpPlanOk, parseDpFrame } from "@/lib/dp"
import { floorPlanOk, parseFloorPlan, planSeats } from "@/lib/floor"
import { FloorMap, FloorPrint } from "@/components/FloorMap"
import { parseRsvpFields } from "@/lib/rsvp"
import type { CSSProperties } from "react"
import type { EventRow, TicketTypeRow } from "@/lib/database.types"
import Link from "next/link"
import { EventForm } from "../../EventForm"
import { TicketForm } from "../../TicketForm"
import { TicketRow } from "../../TicketRow"
import { FeeSeg } from "../../FeeSeg"
import { deleteDraft, saveEventBanner, setEventStatus, payForPlan } from "../../actions"
import { PublishDialog } from "@/components/PublishDialog"
import { HqCancelNotice } from "@/components/HqCancelNotice"
import { VISIBILITY, type Visibility } from "@/lib/visibility"
import { SubmitButton } from "@/components/SubmitButton"
import { ConfirmButton } from "@/components/ConfirmButton"
import { ImageUpload } from "@/components/ImageUpload"
import { ShareButtons } from "@/components/ShareButtons"
import { GanorSymbol } from "@/components/Loader"
import { Icon } from "@/components/Icon"
import { BarChart } from "@/components/widgets/BarChart"
import { SalesTrend } from "@/components/widgets/SalesTrend"
import { Figure } from "@/components/widgets/Figure"
import { planById, planInForce, questionLimit, naira as nairaWhole } from "@/lib/plans"
import { PhasePill, SALES_WAITING_LABEL } from "@/components/PhasePill"
import { SalesNotice } from "@/components/SalesNotice"
import type { SalesState } from "@/lib/sales"
import { BackLink } from "@/components/BackLink"
import { eventLocked, eventPhase, PHASE_LABEL, feeKobo, formatDate, formatNaira, formatTime, isoToLagosLocal, checkInState, checkInClosesAt, PDF_GUESTS } from "@/lib/ganor"


const ERRORS: Record<string, string> = {
  tickets: "Add at least one ticket type before you publish.",
  plan: "Pay for this event's RSVP plan before you publish. Payment details are in the Plan card below.",
  contact: "Add a WhatsApp or call number to your host profile before you publish, so guests can reach you.",
  past: "This event's start time has passed. Change the date before you publish.",
  notfound: "We couldn't find that event.",
}

const naira = (k: number) => (k > 0 ? formatNaira(k) : "₦0")
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("")

export type ToolsEvent = EventRow & { ticket_types: TicketTypeRow[]; floor_plans?: { plan: unknown; shown: boolean } | null; seats?: { count: number }[] }

export type ToolsGuest = { name: string; ticket: string; in: boolean }

const dayLabel = (d: string) => formatDate(`${d}T12:00:00Z`, { day: "numeric", month: "short" })
const hourLabel = (h: number) => `${((h + 11) % 12) + 1}${h < 12 ? "am" : "pm"}`

export function EventToolsView({ ev, userId, publicUrl, sp, guests, guestCount, checkedIn, daily, scanHours, daysLeft, hasContact, team = [], sales, hqNote, pay = null }: { pay?: "test" | "live" | null; hqNote?: { note: string; created_at: string } | null; sales?: SalesState; team?: { display_name: string; active: boolean }[]; hasContact: boolean; ev: ToolsEvent; userId: string; publicUrl: string; sp: { again?: string; created?: string; published?: string; error?: string; upgraded?: string; paid?: string }; guests: ToolsGuest[]; guestCount: number; checkedIn: number; daily: { day: string; count: number }[]; scanHours: { hour: number; count: number }[]; daysLeft: number }) {
  const hasFree = ev.ticket_types.some((t) => t.price_kobo === 0)
  const publicPath = `/e/${ev.slug}`
  const tickets = ev.ticket_types ?? []
  const live = ev.status === "published"
  const when = `${formatDate(ev.starts_at)} · ${formatTime(ev.starts_at)}`

  const total = tickets.reduce((n, t) => n + t.quantity, 0)
  const sold = tickets.reduce((n, t) => n + t.sold, 0)
  const absorb = ev.fee_mode === "absorb"
  const takeHome = (price: number) => (absorb ? Math.max(0, price - feeKobo(price)) : price)
  const earned = tickets.reduce((n, t) => n + takeHome(t.price_kobo) * t.sold, 0)
  const hasPaid = tickets.some((t) => t.price_kobo > 0)
  // Paid tickets exist but payments aren’t open for this host yet.
  const salesWaiting = ev.event_kind !== "rsvp" && hasPaid && !!sales && !sales.open

  const freeOnly = tickets.length > 0 && tickets.every((t) => t.price_kobo === 0)
  const fortnight = daily.reduce((n, d) => n + d.count, 0)
  const phase = eventPhase(ev, tickets)
  // A projection only means something for an event that is selling: not a draft, not ended,
  // not one with nothing sold yet, and not paid tickets that can’t be bought yet.
  const projects = (phase === "upcoming" || phase === "live") && sold > 0 && !salesWaiting
  const gateState = checkInState(ev)
  // Went live and ended: everything is read-only, and the way forward is a new event.
  const locked = eventLocked(ev)
  const over = phase === "ended" || phase === "cancelled"
  const floor = parseFloorPlan(ev.floor_plans?.plan)
  const floorSeats = floor ? planSeats(floor) : 0
  const seated = ev.seats?.[0]?.count ?? 0
  const vis: Visibility = ev.visibility === "private" ? "private" : "public"

  return (
    <div className="wrap">
      <div className="pagehead">
        <div>
          <BackLink href="/dashboard/events" label="My events" />
          <div className="actions" style={{ gap: 8 }}>
            <PhasePill phase={phase} waiting={salesWaiting} />
            {ev.visibility === "private" && <span className="pill pill--private"><Icon name="lock" size={14} />Private</span>}
            {ev.halal_friendly && <span className="pill pill--halal"><Icon name="halal" size={14} />Halal-friendly</span>}
          </div>
          <h1 style={{ marginTop: 10 }}>{ev.title}</h1>
          <p className="muted">{when} · {ev.venue_name}, {ev.city}</p>
        </div>
        <div className="actions">
          <Link href={publicPath} className="btn btn--ghost btn--sm btn--plain" target="_blank"><Icon name={live ? "globe" : "search"} size={18} />{live ? "View page" : "Preview"}</Link>
          {!over && (live ? (
            <form action={setEventStatus}>
              <input type="hidden" name="id" value={ev.id} />
              <SubmitButton name="to" value="draft" variant="outline" size="sm" arrow={false} pendingText="Unpublishing…"><Icon name="lock" size={16} /> Unpublish</SubmitButton>
            </form>
          ) : (
            <PublishDialog eventId={ev.id} action={setEventStatus} initial={(ev.visibility as Visibility) ?? "public"} />
          ))}
        </div>
      </div>

      {hqNote && <HqCancelNotice note={hqNote.note} at={hqNote.created_at} />}
      {sp.created && <div className="alert alert--ok" role="status" style={{ marginBottom: 14 }}><Icon name="check-circle" /><span>{sp.created === "rsvp" ? "Free event created as a draft. Choose your RSVP questions below, add a banner, then publish." : "Event created as a draft. Add a banner and your ticket types, then publish."}</span></div>}
      {sp.again && <div className="alert alert--ok" role="status" style={{ marginBottom: 14 }}><Icon name="check-circle" /><span>This is your new event. Check the details, then publish. The old one and its guest list haven&rsquo;t changed.</span></div>}
      {sp.paid && ev.plan_paid_at && <div className="alert alert--ok" role="status" style={{ marginBottom: 14 }}><Icon name="check-circle" /><span><b>Payment received.</b> Your {planById(ev.rsvp_plan).name} plan is on{live ? "." : ". Publish when you’re ready."}</span></div>}
      {sp.upgraded && !ev.plan_paid_at && <div className="alert alert--ok" role="status" style={{ marginBottom: 14 }}><Icon name="check-circle" /><span>{pay ? "Plan chosen. Pay in the Plan card and it starts straight away." : "Plan chosen. Pay with the reference in the Plan card; the new guest limit starts as soon as Ganor confirms it."}</span></div>}
      {sp.published && <div className="alert alert--ok" role="status" style={{ marginBottom: 14 }}><Icon name="check-circle" /><span>Your event is live. Share the link below.</span></div>}
      {sp.error && <div className="alert alert--error" role="alert" style={{ marginBottom: 14 }}><Icon name="warning" /><span>{ERRORS[sp.error] ?? "Something went wrong."}</span>{sp.error === "contact" && <Link href="/dashboard/profile" className="alert__link">Add contact</Link>}</div>}
      {!hasContact && !live && !locked && sp.error !== "contact" && <div className="alert alert--warn" role="status" style={{ marginBottom: 14 }}><Icon name="phone" /><span>Before you publish, add a WhatsApp or call number to your host profile. Email and social links are optional.</span><Link href="/dashboard/profile" className="alert__link">Add contact</Link></div>}
      {/* Paid tickets stay off sale until the payout account is verified and set up with Paystack (enforced in the database too). */}
      {ev.event_kind !== "rsvp" && sales && !sales.open && <SalesNotice s={sales} style={{ marginBottom: 14 }} />}

      <div className="bento">
        {locked && (
          <article className="card" id="again" data-reveal style={{ gridColumn: "1 / -1" }}>
            <header className="card__head"><h2 className="card__title"><Icon name="lock" />{phase === "cancelled" ? "This event is closed" : "This event has ended"}</h2></header>
            <RunAgain id={ev.id} rsvp={ev.event_kind === "rsvp"} plan={ev.rsvp_plan} guests={guestCount} />
          </article>
        )}
        <article className="card card--sales" data-reveal>
          <header className="card__head"><h2 className="card__title"><Icon name="receipt" />{freeOnly ? "RSVPs" : "Tickets sold"}</h2><span className="card__tag">{salesWaiting && phase === "upcoming" ? SALES_WAITING_LABEL : PHASE_LABEL[phase]}</span></header>
          <p className="card__big"><Figure value={sold} /><small>of {total.toLocaleString("en-NG")}</small></p>
          <SalesTrend days={daily.map((d) => ({ day: d.day, label: dayLabel(d.day), count: d.count }))} total={sold} capacity={total} daysLeft={projects ? daysLeft : 0} unit={freeOnly ? "RSVPs" : "sold"} />
          <p className="small muted" style={{ marginTop: 6 }}>{fortnight.toLocaleString("en-NG")} in the last 14 days{daysLeft > 0 ? ` · ${daysLeft} day${daysLeft === 1 ? "" : "s"} to go` : ""}.{projects ? " The dashed line is a projection from the last 7 days." : ""}</p>
        </article>

        <article className="card card--types" data-reveal>
          <header className="card__head"><h2 className="card__title"><Icon name="ticket" />Ticket types</h2><span className="card__tag">{tickets.length} {tickets.length === 1 ? "type" : "types"}</span></header>
          {tickets.length > 0 ? (
            <ul className="types">{tickets.map((t) => <TicketRow key={t.id} t={t} locked={locked} kind={ev.event_kind === "rsvp" ? "rsvp" : "paid"} />)}</ul>
          ) : (
            <p className="card__empty">{ev.event_kind === "rsvp" ? "No free entries yet. Add one so guests can RSVP." : "No tickets yet. Add Regular, VIP, Student or any priced ticket."}</p>
          )}
          {!locked && <details className="adder" open={tickets.length === 0}>
            <summary><Icon name="add-circle" size={18} />Add ticket type</summary>
            <div className="adder__body"><TicketForm eventId={ev.id} first={tickets.length === 0} kind={ev.event_kind === "rsvp" ? "rsvp" : "paid"} /></div>
          </details>}
        </article>

        <article className="card card--gate" id="gate" data-reveal>
          <header className="card__head"><h2 className="card__title"><Icon name="qr-code" />Gate check-in</h2><span className={`card__tag${gateState === "open" ? " card__tag--ok" : ""}`}>{gateState === "open" ? "Open" : gateState === "draft" ? "After publish" : "Closed"}</span></header>
          {scanHours.length > 0 ? (
            <>
              <p className="card__big"><Figure value={checkedIn} /><small>of {guestCount.toLocaleString("en-NG")} in</small></p>
              <BarChart points={scanHours.map((h) => ({ label: hourLabel(h.hour), sub: `${hourLabel(h.hour)}–${hourLabel((h.hour + 1) % 24)}`, value: h.count }))} unit="scanned in" color="var(--ganor-success)" />
            </>
          ) : (
            <div className="gatebox">
              <div className="gatebox__finder" aria-hidden="true"><i /><i /><i /><i /><Icon name="qr-code" size={44} /></div>
              <p><b>Scan tickets with any phone.</b> Each code works once, so no copies get in.</p>
            </div>
          )}
          <div className="actions" style={{ gap: 8 }}>
            {gateState === "open" && (
              <Link href={`/gate/${ev.id}?as=host`} className="btn btn--primary btn--sm">
                <span>Open scanner</span>
                <span className="btn__arrow" aria-hidden="true"><Icon name="qr-code" /></span>
              </Link>
            )}
            <Link href="/dashboard/team" className="btn btn--ghost btn--sm btn--plain"><Icon name="users" size={18} />{team.length ? "Manage gate team" : "Add gate team"}</Link>
          </div>
          <p className="card__empty">
            {gateState === "draft" ? "Check-in opens when you publish. " : gateState === "closed" ? `Check-in closed ${formatDate(new Date(checkInClosesAt(ev)).toISOString(), { day: "numeric", month: "short" })}, 12 hours after the event ended. ` : "Open until 12 hours after the event ends. "}
            {team.length > 0
              ? <>Can check in: {team.map((s) => s.display_name + (s.active ? "" : " (switched off)")).join(", ")}.</>
              : "No gate accounts on this event yet: you can scan yourself, or add your team."}
          </p>
        </article>

        {ev.event_kind === "rsvp" && (() => {
          const p = planById(ev.rsvp_plan)
          const free = p.price === 0
          const paid = free || ev.plan_paid_at !== null
          return (
            <article className={`card planc${paid ? " planc--paid" : ""}`} data-reveal style={{ gridColumn: "1 / -1" }} id="plan">
              <header className="card__head"><h2 className="card__title"><Icon name="wallet" />{p.name} plan</h2><span className={`badge ${paid ? "badge--ok" : "badge--warn"}`}>{free ? "No payment needed" : paid ? "Paid" : live ? "Payment due" : "Payment due before publishing"}</span></header>
              <div className="planc__row">
                <p className="card__big">{free ? nairaWhole(p.price) : <Figure value={p.price} naira />}<small>{free ? " up to 30 guests" : " one-off for this event"}</small></p>
                <ul className="planc__perks">{p.perks.map((k) => <li key={k}><Icon name="check-circle" size={16} />{k}</li>)}</ul>
              </div>
              {free && !locked && (
                <div className="upg">
                  <p className={sold >= p.cap ? "upg__full" : "small muted"}>
                    {sold >= p.cap ? <><Icon name="warning" size={18} /><b>Your free event is full ({sold} of {p.cap}).</b> New guests can&rsquo;t RSVP until you upgrade.</> : <>{sold} of {p.cap} free places taken. Upgrade any time for more guests and questions.</>}
                  </p>
                  <PlanPicker eventId={ev.id} current={p.id} questions={parseRsvpFields(ev.rsvp_fields).map((f) => f.label)} hasDp={!!parseDpFrame(ev.dp_frame)} hasFloor={!!ev.floor_plans} live={live} full={free && sold >= p.cap} />
                </div>
              )}
              {!paid && !locked && (
                <>
                  {pay ? (
                    <form action={payForPlan} className="stack" style={{ gap: 10 }}>
                      <input type="hidden" name="event_id" value={ev.id} />
                      {pay === "test" && <div className="alert alert--warn" role="status"><Icon name="info" /><span><b>Test mode.</b> No real money moves. Pick a test card on the payment page.</span></div>}
                      <div><SubmitButton pendingText="Opening the payment page…">Pay {nairaWhole(p.price)}</SubmitButton></div>
                      <p className="small muted">Card, transfer or USSD. {live ? "Your new guest limit starts" : "You can publish"} as soon as it goes through. Plan fees aren&rsquo;t refundable once the event is published.</p>
                    </form>
                  ) : <p className="small muted">Pay by bank transfer: email <a href={`mailto:support@ganor.ng?subject=${encodeURIComponent(`RSVP plan ${p.name} · ${ev.title} · ${ev.id.slice(0, 8).toUpperCase()}`)}`}>support@ganor.ng</a> with reference <b>{ev.id.slice(0, 8).toUpperCase()}</b> and we’ll send the bank details. {live ? "Your new guest limit starts once Ganor confirms your payment." : "Once Ganor confirms your payment, the Publish button works."}</p>}
                  <details className="planc__change">
                    <summary><Icon name="route" size={18} />Change plan</summary>
                    <PlanPicker eventId={ev.id} current={p.id} questions={parseRsvpFields(ev.rsvp_fields).map((f) => f.label)} hasDp={!!parseDpFrame(ev.dp_frame)} hasFloor={!!ev.floor_plans} live={live} full={free && sold >= p.cap} />
                  </details>
                </>
              )}
              {paid && !free && !locked && <p className="small muted">Paid plans can&rsquo;t be moved down. Need more guests? Email <a href={`mailto:support@ganor.ng?subject=${encodeURIComponent(`More guests · ${ev.title} · ${ev.id.slice(0, 8).toUpperCase()}`)}`}>support@ganor.ng</a>.</p>}
            </article>
          )
        })()}

        {!locked && <article className="card" data-reveal style={{ gridColumn: "1 / -1" }} id="rsvp">
          <header className="card__head"><h2 className="card__title"><Icon name="doc" />RSVP form</h2>{hasFree ? <span className="chips"><span className="card__tag">{planById(ev.rsvp_plan).name}</span><span className="card__tag">{planById(ev.rsvp_plan).cap.toLocaleString("en-NG")} guests</span></span> : <span className="card__tag">For free tickets</span>}</header>
          {hasFree ? <RsvpBuilder eventId={ev.id} initial={parseRsvpFields(ev.rsvp_fields)} max={questionLimit(planInForce(ev))} /> : <p className="card__empty">Add a free ticket type (price ₦0) and guests can RSVP on your event page. You choose a few short questions here.</p>}
        </article>}

        <article className="card card--guests" id="guests" data-reveal>
          <header className="card__head"><h2 className="card__title"><Icon name="users" />Guest list</h2><span className="card__tag">{guestCount.toLocaleString("en-NG")} {guestCount === 1 ? "guest" : "guests"}</span></header>
          {guests.length > 0 ? (
            <ul className="guests">
              {guests.map((g, i) => (
                <li key={i}>
                  <span className="av">{initials(g.name)}</span>
                  <span><b>{g.name}</b><small>{g.ticket}</small></span>
                  {g.in ? <span className="ok"><Icon name="check-circle" />In</span> : <span className="wait"><Icon name="clock" />Not yet</span>}
                </li>
              ))}
              {guestCount > guests.length && <li className="guests__more"><span /><span><small>+ {(guestCount - guests.length).toLocaleString("en-NG")} more in the download</small></span></li>}
            </ul>
          ) : (
            <ul className="guests">
              <li className="guests__empty"><span className="av"><Icon name="users" /></span><span><b>No guests yet</b><small>Guests show up here as they get tickets.</small></span></li>
            </ul>
          )}
          <div className="meter"><i style={{ "--p": guestCount ? checkedIn / guestCount : 0 } as CSSProperties} /></div>
          <p className="card__foot card__foot--plain"><span>{checkedIn.toLocaleString("en-NG")}</span>&nbsp;of {guestCount.toLocaleString("en-NG")} checked in</p>
          {guestCount > 0 && <ResendTicket eventId={ev.id} event={ev} />}
          <div className="dl">
            {guestCount > PDF_GUESTS
              ? <span className="dl__btn is-off"><Icon name="doc" size={18} /><span><b>Guest list PDF</b><small>For up to {PDF_GUESTS.toLocaleString("en-NG")} guests. Use the spreadsheet.</small></span></span>
              : <a className="dl__btn" href={`/dashboard/events/${ev.id}/guests?format=pdf`} download>
                <Icon name="doc" size={18} /><span><b>Guest list PDF</b><small>Ganor branded, ready to print</small></span>
              </a>}
            <a className="dl__btn" href={`/dashboard/events/${ev.id}/guests?format=csv`} download>
              <Icon name="receipt" size={18} /><span><b>Spreadsheet</b><small>CSV for Excel or Sheets</small></span>
            </a>
          </div>
        </article>

        {/* Free RSVP events take no money, so no payout card and no bank details. */}
        {ev.event_kind !== "rsvp" && <article className="card card--payout" data-reveal>
          <header className="card__head"><h2 className="card__title"><Icon name="wallet" />Payouts</h2><span className="card__tag">{hasPaid ? "6% + ₦100" : "Free"}</span></header>
          {hasPaid && !locked && (
            <div className="fee-row fee-row--top">
              <span className="field__label">Who pays the Ganor fee <small>(6% + ₦100 per paid ticket, payment gateway included)</small></span>
              <FeeSeg eventId={ev.id} mode={absorb ? "absorb" : "buyer"} />
            </div>
          )}
          <div className="payout">
            <div className="bank">
              <span className="bank__chip"><GanorSymbol /></span>
              <p className="bank__label">Paid to your bank</p>
              <p className="bank__amount"><Figure value={Math.round(earned / 100)} naira /></p>
              <p className="bank__acct"><Link href="/dashboard/profile#payouts">Your payout account</Link></p>
            </div>
            <ul className="ledger">
              {tickets.length > 0 ? (
                tickets.map((t) => <li key={t.id}><span>{t.name} × {t.sold.toLocaleString("en-NG")}</span><b>{naira(takeHome(t.price_kobo) * t.sold)}</b></li>)
              ) : (
                <li><span>No tickets yet</span><b>₦0</b></li>
              )}
            </ul>
          </div>
        </article>}

        <article className="card card--share" id="share" data-reveal>
          <header className="card__head"><h2 className="card__title"><Icon name="share" />Share</h2><span className="card__tag">{live ? "Live" : "After publish"}</span></header>
          {live && (
            <p className="visnow">
              <span className="visnow__now">
                <Icon name={VISIBILITY[vis].icon} size={18} />
                <span><b>{VISIBILITY[vis].label}</b> · {vis === "public" ? "listed on Find events" : "only people with the link"}.{!locked && <> <a href="#details">Change in Event details</a></>}</span>
              </span>
            </p>
          )}
          {live ? (
            <ShareButtons url={publicUrl} title={ev.title} text={`${ev.title} · ${when} · ${ev.venue_name}, ${ev.city}. Get your ticket on Ganor:`} />
          ) : (
            <p className="card__empty">Publish to get your event link and share it on WhatsApp, X, Facebook and LinkedIn.{tickets.length === 0 ? " Add a ticket type first." : ""}</p>
          )}
        </article>

        {(!locked || floor) && <article className="card card--floor" id="floor" data-reveal style={{ gridColumn: "1 / -1" }}>
          <header className="card__head"><h2 className="card__title"><Icon name="map" />Floor plan</h2>{floorPlanOk(ev) ? <span className="card__tag">{!floor ? "Off" : ev.floor_plans?.shown ? "Shown to guests" : "Only you"}</span> : <span className="badge badge--warn"><Icon name="lock" size={14} />Paid plans</span>}</header>
          {!floorPlanOk(ev) ? (
            <div className="dpe__locked">
              <p><b>Plan tables, rows and floors, and give every guest a seat.</b> The floor plan comes with Basic and higher RSVP plans, and with every paid-ticket event.</p>
              <a href="#plan" className="btn btn--ghost btn--sm btn--plain"><Icon name="wallet" size={18} />See plans</a>
            </div>
          ) : floor ? (
            <div className="fb__card">
              <FloorMap plan={floor} types={tickets} />
              <div className="fb__cardside">
                {floorSeats > 0 && <p className="card__big"><Figure value={seated} /><small>of {guestCount.toLocaleString("en-NG")} guests seated</small></p>}
                <p className="small muted">{floorSeats > 0 ? `${floorSeats.toLocaleString("en-NG")} seats` : "Open areas, no seats"}{floor.levels.length > 1 ? ` on ${floor.levels.length} floors` : ""}. {ev.floor_plans?.shown ? "Guests see the plan on your event page and their seat on their ticket." : "Guests don\u2019t see it until you turn on Show to guests."}</p>
                <div className="actions" style={{ gap: 8 }}>
                  {!locked && <Link href={`/dashboard/events/${ev.id}/floor-plan`} className="btn btn--ghost btn--sm btn--plain"><Icon name="pen" size={18} />Edit plan</Link>}
                  {!locked && floorSeats > 0 && <Link href={`/dashboard/events/${ev.id}/floor-plan?tab=seats`} className="btn btn--primary btn--sm btn--plain">Seat guests</Link>}
                </div>
                <FloorPrint eventId={ev.id} seats={floorSeats > 0} />
              </div>
            </div>
          ) : (
            <div className="dpe__locked">
              <p><b>Set out your tables, rows and floors, then seat your guests.</b> Each guest sees their seat on their ticket, and your gate team sees it when they scan.</p>
              <Link href={`/dashboard/events/${ev.id}/floor-plan`} className="btn btn--primary btn--sm btn--plain">Make a floor plan</Link>
            </div>
          )}
        </article>}

        {!locked && <article className="card card--dp" id="dp" data-reveal style={{ gridColumn: "1 / -1" }}>
          <header className="card__head"><h2 className="card__title"><Icon name="image" />Get DP</h2>{dpPlanOk(ev) ? <span className="card__tag">{parseDpFrame(ev.dp_frame) ? "On" : "Off"}</span> : <span className="badge badge--warn"><Icon name="lock" size={14} />Paid plans</span>}</header>
          {dpPlanOk(ev) ? (
            <DpEditor
              eventId={ev.id}
              userId={userId}
              title={ev.title}
              initial={parseDpFrame(ev.dp_frame)}
              shareUrl={`${publicUrl}/dp`}
              tryHref={`${publicPath}/dp`}
              state={ev.event_kind === "rsvp" && !ev.plan_paid_at ? "unpaid" : live ? "open" : "draft"}
            />
          ) : (
            <div className="dpe__locked">
              <p><b>Let guests make an &ldquo;I&rsquo;ll be there&rdquo; picture with your event design.</b> Get DP comes with Basic and higher RSVP plans, and with every paid-ticket event.</p>
              <a href="#plan" className="btn btn--ghost btn--sm btn--plain"><Icon name="wallet" size={18} />See plans</a>
            </div>
          )}
        </article>}

        {!locked && <article className="card card--banner" data-reveal>
          <header className="card__head"><h2 className="card__title"><Icon name="image" />Event banner</h2><span className="card__tag">2 : 1</span></header>
          <ImageUpload
            bucket="event-banners"
            userId={userId}
            current={ev.cover_url}
            save={saveEventBanner.bind(null, ev.id)}
            shape="banner"
            label="Event banner"
            hint="Shown at the top of your event page and when the link is shared. Best at 1600 × 800 px. JPG, PNG or WebP, up to 10 MB."
          />
        </article>}

        {!locked && <article className="card card--details" id="details" data-reveal>
          <header className="card__head"><h2 className="card__title"><Icon name="pen" />Event details</h2></header>
          <EventForm
            mode="edit"
            initial={{
              id: ev.id,
              title: ev.title,
              category: ev.category,
              city: ev.city,
              venue_name: ev.venue_name,
              venue_address: ev.venue_address,
              starts_at: isoToLagosLocal(ev.starts_at),
              ends_at: isoToLagosLocal(ev.ends_at),
              description: ev.description,
              halal_friendly: ev.halal_friendly,
              visibility: vis,
            }}
          />
          {ev.status === "draft" && (
            <form action={deleteDraft} className="actions" style={{ justifyContent: "flex-end", borderTop: "1px solid var(--ganor-line)", paddingTop: 16 }}>
              <input type="hidden" name="id" value={ev.id} />
              <ConfirmButton confirmText="Tap again to delete" pendingText="Deleting…"><Icon name="close-circle" size={16} />Delete draft</ConfirmButton>
            </form>
          )}
        </article>}
      </div>
    </div>
  )
}

