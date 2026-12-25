import Link from "next/link"
import { HqCancelNotice } from "@/components/HqCancelNotice"
import { Icon } from "@/components/Icon"
import { PhasePill } from "@/components/PhasePill"
import { Figure } from "@/components/widgets/Figure"
import { BarChart } from "@/components/widgets/BarChart"
import { SalesTrend } from "@/components/widgets/SalesTrend"
import { LiveRefresh } from "@/components/widgets/LiveRefresh"
import { SetupChecklist, type SetupStep } from "./SetupChecklist"
import { setSetupHidden } from "./actions"
import { eventPhase, formatDate, formatNaira, formatTime } from "@/lib/ganor"
import { eventHealth, HEALTH_HOW } from "@/lib/event-health"
import { HOST_HOW, hostAlerts, type HostHealthData } from "@/lib/host-alerts"

export type Totals = { tickets: number; orders: number; take_home: number; checkins: number }
export type Stats = { days: number; series: { day: string; tickets: number; take_home: number; checkins: number }[]; current: Totals; previous: Totals; all_time: { tickets: number; take_home: number; checkins: number } }

export const RANGES = [7, 30, 90] as const
// Change against the previous period of the same length. Null when there is nothing to compare.
function change(cur: number, prev: number) {
  if (prev === 0) return cur === 0 ? null : { text: "New", dir: "up" as const }
  const pct = Math.round(((cur - prev) / prev) * 100)
  return { text: `${pct > 0 ? "+" : ""}${pct}%`, dir: pct > 0 ? ("up" as const) : pct < 0 ? ("down" as const) : ("flat" as const) }
}

export type OverviewEvent = {
  id: string; title: string; slug: string; city: string; venue_name: string; starts_at: string; ends_at: string | null; status: string; cover_url: string | null
  published_at: string | null; created_at: string
  ticket_types: { quantity: number; sold: number; on_sale: boolean; price_kobo: number }[]
}

const TONE: Record<string, string> = { bad: "badge--bad", warn: "badge--warn", ok: "badge--ok", info: "" }

export function OverviewView({ range, first, stats, events, suspended, passwordUpdated, setup, hqNotes = [], health = null, gateTeam = 0, paidOpen = true }: {
  paidOpen?: boolean
  hqNotes?: { eventId: string; title: string; note: string; at: string }[]
  health?: HostHealthData | null; gateTeam?: number
  range: number; first?: string; stats: Stats | null; events: OverviewEvent[]; suspended: { reason: string } | null; passwordUpdated: boolean
  setup?: { steps: SetupStep[]; hidden: boolean; welcome: boolean }
}) {
  const left = setup ? setup.steps.filter((s) => !s.done).length : 0
  // Shown until every step is done, unless the host hid it (the welcome visit always shows it).
  const showSetup = !!setup && left > 0 && (!setup.hidden || setup.welcome)
  const sp = { password: passwordUpdated ? "updated" : undefined }

  const phased = (events ?? []).map((e) => ({ e, phase: eventPhase(e, e.ticket_types) }))
  const drafts = phased.filter((p) => p.phase === "draft").length
  const live = phased.filter((p) => p.phase === "live")
  const coming = phased.filter((p) => p.phase === "upcoming" || p.phase === "soldout")
  const nextUp = live[0] ?? coming[0] ?? null
  const per = new Map((health?.events ?? []).map((x) => [x.event_id, x]))

  // Every event that hasn't ended, against its capacity (its target) and its selling time.
  const upcoming = [...live, ...coming].map(({ e, phase }) => ({ e, live: phase === "live", h: eventHealth(e), onSale: e.ticket_types.some((t) => t.on_sale && (t.price_kobo === 0 || paidOpen)) }))
  const rankTone = { bad: 0, warn: 1, info: 2, ok: 3 } as const
  const targets = [...upcoming].sort((a, b) => Number(b.live) - Number(a.live) || rankTone[a.h.tone] - rankTone[b.h.tone] || a.e.starts_at.localeCompare(b.e.starts_at)).slice(0, 6)
  const capLeft = upcoming.reduce((n, u) => n + Math.max(0, u.h.cap - u.h.sold), 0)
  const capAll = upcoming.reduce((n, u) => n + u.h.cap, 0)
  const takenAll = upcoming.reduce((n, u) => n + u.h.sold, 0)

  // Setup fixes (things the host can act on now), shown after the alerts.
  const todo: { text: string; href: string; icon: string }[] = []
  for (const { e, phase } of phased) {
    if (phase === "draft" && e.ticket_types.length === 0) todo.push({ text: `Add tickets to “${e.title}” so you can publish it`, href: `/dashboard/events/${e.id}`, icon: "ticket" })
    else if (phase === "draft" && new Date(e.starts_at) > new Date()) todo.push({ text: `“${e.title}” is ready to publish`, href: `/dashboard/events/${e.id}`, icon: "send" })
    if ((phase === "upcoming" || phase === "draft") && !e.cover_url) todo.push({ text: `Add a banner to “${e.title}”`, href: `/dashboard/events/${e.id}`, icon: "image" })
    if (phase === "upcoming" && e.ticket_types.every((t) => t.on_sale === false)) todo.push({ text: `No tickets are on sale for “${e.title}”`, href: `/dashboard/events/${e.id}`, icon: "warning" })
  }
  const alerts = hostAlerts({ daily: health?.daily ?? [], upcoming: upcoming.map((u) => ({ id: u.e.id, title: u.e.title, live: u.live, onSale: u.onSale, h: u.h })), gateTeam, lastEnded: health?.last_ended ?? null })
  // At most 6 rows: alerts first (worst first), then quick fixes; the rest are counted, not hidden.
  const shownAlerts = alerts.slice(0, 5)
  const shownTodo = todo.slice(0, Math.max(0, 6 - shownAlerts.length))
  const attention = alerts.length + todo.length
  const more = attention - shownAlerts.length - shownTodo.length

  const cur = stats?.current ?? { tickets: 0, orders: 0, take_home: 0, checkins: 0 }
  const prev = stats?.previous ?? { tickets: 0, orders: 0, take_home: 0, checkins: 0 }
  const series = (stats?.series ?? []).map((d) => ({
    label: formatDate(`${d.day}T12:00:00Z`, { day: "numeric", month: "short" }),
    sub: formatDate(`${d.day}T12:00:00Z`, { weekday: "long", day: "numeric", month: "short" }),
    tickets: d.tickets,
    checkins: d.checkins,
    take_home: d.take_home,
  }))
  const recentPace = series.slice(-7).reduce((n, d) => n + d.tickets, 0)
  const allSold = phased.reduce((n, { e }) => n + e.ticket_types.reduce((m, t) => m + t.sold, 0), 0)
  const ticketsChange = change(cur.tickets, prev.tickets)
  const period = `last ${range} days`

  const su = health?.showup
  const showNow = su && su.cur.tickets > 0 ? su.cur.checked_in / su.cur.tickets : null
  const showPrev = su && su.prev.tickets > 0 ? su.prev.checked_in / su.prev.tickets : null
  const showCh = showNow !== null && showPrev !== null
    ? (() => { const pts = Math.round((showNow - showPrev) * 100); return { text: `${pts > 0 ? "+" : ""}${pts} pts`, dir: pts > 0 ? "up" as const : pts < 0 ? "down" as const : "flat" as const } })()
    : null
  const liveEv = live[0]?.e
  const lastEnded = health?.last_ended

  const kpis = [
    { label: "Tickets and RSVPs", value: cur.tickets, ch: ticketsChange, sub: `${allSold.toLocaleString("en-NG")} across all your events`, icon: "ticket", tone: "indigo", href: "/dashboard/events", how: HOST_HOW.tickets },
    { label: "Your take-home", value: Math.round(cur.take_home / 100), naira: true, ch: change(cur.take_home, prev.take_home), sub: "After the Ganor fee", icon: "wallet", tone: "green", href: "/dashboard/earnings", how: HOST_HOW.takeHome },
    { label: "Checked in", value: cur.checkins, ch: change(cur.checkins, prev.checkins), sub: liveEv ? "Live now: open the guest list" : "Guests scanned at the gate", icon: "scan", tone: "marigold", href: liveEv ? `/dashboard/events/${liveEv.id}#guests` : lastEnded ? `/dashboard/events/${lastEnded.event_id}#guests` : "/dashboard/events", how: HOST_HOW.checkins },
    { label: "Show-up rate", value: showNow === null ? null : Math.round(showNow * 100), pct: true, ch: showCh, sub: su && showNow !== null ? `${su.cur.checked_in.toLocaleString("en-NG")} of ${su.cur.tickets.toLocaleString("en-NG")} guests at ${su.cur.events} event${su.cur.events === 1 ? "" : "s"} that ended` : "No events ended in this period", icon: "users", tone: "ink", href: lastEnded ? `/dashboard/events/${lastEnded.event_id}#guests` : "/dashboard/events", how: HOST_HOW.showup },
    { label: "Tickets left", value: capLeft, ch: null, sub: upcoming.length ? `${capAll ? Math.round((takenAll / capAll) * 100) : 0}% taken across ${upcoming.length} upcoming event${upcoming.length === 1 ? "" : "s"}${drafts ? ` · ${drafts} draft${drafts === 1 ? "" : "s"}` : ""}` : drafts ? `Nothing upcoming · ${drafts} draft${drafts === 1 ? "" : "s"}` : "Nothing upcoming", icon: "calendar", tone: "indigo", href: "/dashboard/events", how: HOST_HOW.left },
  ]

  return (
    <div className="wrap hov">
      <div className="hov__head">
        <div>
          <span className="kicker"><Icon name="home" size={18} />Overview</span>
          <h1>{first ? `Hi ${first}` : "Your overview"}</h1>
          <p className="muted">Numbers for your events only. Open &ldquo;How it&rsquo;s counted&rdquo; on any number.</p>
          {setup && setup.hidden && left > 0 && !showSetup && (
            <form action={setSetupHidden}><input type="hidden" name="hide" value="0" /><button className="linkbtn"><Icon name="check-circle" size={14} /> Show my to-do list ({left} left)</button></form>
          )}
        </div>
        <div className="hov__tools">
          <nav className="seg2" aria-label="Date range">
            {RANGES.map((r) => (
              <Link key={r} href={`/dashboard?range=${r}`} className={r === range ? "is-on" : ""} aria-current={r === range ? "true" : undefined} scroll={false}>
                {r} days
              </Link>
            ))}
          </nav>
          {liveEv && <LiveRefresh every={30} />}
        </div>
      </div>

      {hqNotes.map((n) => <HqCancelNotice key={n.eventId} note={n.note} at={n.at} title={n.title} href={`/dashboard/events/${n.eventId}`} />)}
      {suspended && (
        <div className="alert alert--error" role="alert"><Icon name="warning" /><span>Your host account is suspended, so your events are hidden and you can&rsquo;t publish. Reason: {suspended.reason}. Contact support@ganor.ng to resolve this.</span></div>
      )}
      {sp.password === "updated" && <div className="alert alert--ok" role="status"><Icon name="check-circle" /><span>Your password was updated.</span></div>}

      {showSetup && <SetupChecklist steps={setup!.steps} first={first} welcome={setup!.welcome} />}

      <div className="astats hov__kpis hov__kpis--5">
        {kpis.map((k) => (
          <article key={k.label} className={`card astat astat--${k.tone} astat--link`} data-reveal>
            <span className="astat__ic" aria-hidden="true"><Icon name={k.icon} size={22} /></span>
            <p className="astat__l"><Link href={k.href} className="astat__go">{k.label}</Link></p>
            <p className="astat__v">{k.value === null ? "–" : <Figure value={k.value} naira={"naira" in k && Boolean(k.naira)} suffix={"pct" in k && k.pct ? "%" : ""} />}</p>
            <p className="astat__s">
              {k.ch && <span className={`delta delta--${k.ch.dir}`}>{k.ch.dir === "up" ? "▲" : k.ch.dir === "down" ? "▼" : "■"} {k.ch.text}</span>}
              {k.ch ? ` vs previous ${range} days · ` : ""}{k.sub}
            </p>
            <details className="khow"><summary>How it&rsquo;s counted</summary><p>{k.how}</p></details>
          </article>
        ))}
      </div>

      <div className="dash">
        <article className="card awidget s-8" data-reveal>
          <header className="awidget__head">
            <span className="awidget__ic"><Icon name="receipt" size={18} /></span>
            <div>
              <h2>{cur.tickets === 0 ? `No tickets in the ${period}` : `${cur.tickets.toLocaleString("en-NG")} tickets and RSVPs in the ${period}`}</h2>
              <p>{ticketsChange ? `${ticketsChange.text} vs the ${range} days before` : "Each bar is one day"} · {formatNaira(cur.take_home) === "Free" ? "₦0" : formatNaira(cur.take_home)} take-home · <Link href="/dashboard/earnings">Earnings</Link></p>
            </div>
          </header>
          <SalesTrend days={series.map((d) => ({ day: d.label, label: d.label, count: d.tickets }))} total={cur.tickets} capacity={0} daysLeft={recentPace > 0 ? 7 : 0} unit="tickets and RSVPs" endLabel="next 7 days" projDelta />
        </article>

        <article className="card awidget hov__next s-4" data-reveal>
          <header className="awidget__head">
            <span className={`awidget__ic${nextUp?.phase === "live" ? " awidget__ic--live" : ""}`}><Icon name="clock" size={18} /></span>
            <div><h2>{nextUp?.phase === "live" ? "Happening now" : "Next up"}</h2><p>{coming.length + live.length} upcoming</p></div>
          </header>
          {nextUp ? (() => {
            const sold = nextUp.e.ticket_types.reduce((n, t) => n + t.sold, 0)
            const cap = nextUp.e.ticket_types.reduce((n, t) => n + t.quantity, 0)
            const gate = per.get(nextUp.e.id)
            return (
              <div className="nextup">
                <div className="nextup__img">
                  {nextUp.e.cover_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={nextUp.e.cover_url} alt="" width={640} height={320} decoding="async" />
                  ) : <span><Icon name="calendar" size={28} /></span>}
                </div>
                <div className="nextup__body">
                  <PhasePill phase={nextUp.phase} waiting={!paidOpen && nextUp.e.ticket_types.some((t) => t.price_kobo > 0)} />
                  <b>{nextUp.e.title}</b>
                  <small>{formatDate(nextUp.e.starts_at)} · {formatTime(nextUp.e.starts_at)} · {nextUp.e.venue_name}, {nextUp.e.city}</small>
                  {nextUp.phase === "live" && gate ? (
                    <div className="livegate" role="status" aria-live="polite">
                      <span className="livegate__n"><b>{gate.checked_in.toLocaleString("en-NG")}</b> of {gate.tickets.toLocaleString("en-NG")} checked in</span>
                      <span className="livegate__bar" aria-hidden="true"><i style={{ "--w": gate.tickets ? gate.checked_in / gate.tickets : 0 } as React.CSSProperties} /></span>
                      <small>Updates every 30 seconds</small>
                    </div>
                  ) : <small>{sold.toLocaleString("en-NG")} of {cap.toLocaleString("en-NG")} taken</small>}
                </div>
                <div className="nextup__actions">
                  <Link href={`/dashboard/events/${nextUp.e.id}`} className="btn btn--primary btn--sm"><span>Manage</span><span className="btn__arrow" aria-hidden="true"><Icon name="arrow" /></span></Link>
                  <Link href={`/gate/${nextUp.e.id}?as=host`} className="btn btn--ghost btn--sm btn--plain"><Icon name="qr-code" size={18} />Scanner</Link>
                </div>
              </div>
            )
          })() : (
            <div className="stack" style={{ gap: 10 }}>
              <p className="muted">Nothing coming up. Create an event and it shows here.</p>
              <Link href="/dashboard/events/new" className="btn btn--primary btn--sm" style={{ justifySelf: "start" }}><span>New event</span><span className="btn__arrow" aria-hidden="true"><Icon name="add-circle" /></span></Link>
            </div>
          )}
        </article>

        <section className="card awidget s-7" data-reveal>
          <header className="awidget__head">
            <span className="awidget__ic"><Icon name="ticket" size={18} /></span>
            <div><h2>Your events against their targets</h2><p>Taken out of capacity, and the pace you need · <Link href="/dashboard/events">My events</Link></p></div>
          </header>
          {targets.length === 0 ? <p className="muted">Nothing upcoming. Publish an event to see how it&rsquo;s selling.</p> : (
            <ul className="evhealth">
              {targets.map(({ e, h, live: isLive }) => (
                <li key={e.id}>
                  <span className="evhealth__t"><b><Link href={`/dashboard/events/${e.id}`}>{e.title}</Link></b><small>{isLive ? "Happening now" : h.daysLeft === 0 ? "Today" : h.daysLeft === 1 ? "Tomorrow" : `In ${h.daysLeft} days`} · {formatDate(e.starts_at, { day: "numeric", month: "short" })}</small></span>
                  <span className={`badge ${isLive ? "badge--ok" : TONE[h.tone]}`}>{isLive ? "Live" : h.label}</span>
                  <span className="evhealth__bar" aria-label={`${h.sold} of ${h.cap} taken`}><i style={{ "--w": Math.min(1, h.pct) } as React.CSSProperties} className={`evhealth__fill--${isLive ? "ok" : h.tone}`} /></span>
                  <small className="evhealth__n">{h.sold.toLocaleString("en-NG")} / {h.cap.toLocaleString("en-NG")} · {Math.round(h.pct * 100)}%</small>
                </li>
              ))}
            </ul>
          )}
          <details className="khow"><summary>How it&rsquo;s judged</summary><p>{HEALTH_HOW}</p></details>
        </section>

        <section className="card awidget s-5" data-reveal>
          <header className="awidget__head">
            <span className={`awidget__ic${alerts.some((a) => a.tone !== "info") ? " awidget__ic--marigold" : " awidget__ic--green"}`}><Icon name={attention ? "warning" : "check-circle"} size={18} /></span>
            <div><h2>{attention ? `${attention} thing${attention === 1 ? "" : "s"} need${attention === 1 ? "s" : ""} you` : "All set"}</h2><p>Measured against your own normal, plus quick fixes</p></div>
          </header>
          {attention === 0 ? <p className="muted">Sales, pace and the gate all look normal. Nothing needs your attention.</p> : (
            <ul className="todo">
              {shownAlerts.map((a, i) => (
                <li key={`a${i}`} className={`todo__alert todo__alert--${a.tone}`}><Link href={a.href}><Icon name={a.tone === "info" ? "check-circle" : "warning"} size={18} /><span><b>{a.title}</b><small>{a.detail}</small></span><span className="todo__cta">{a.cta}<Icon name="arrow-right" size={14} /></span></Link></li>
              ))}
              {shownTodo.map((t, i) => (
                <li key={`t${i}`}><Link href={t.href}><Icon name={t.icon} size={18} /><span>{t.text}</span><Icon name="arrow-right" size={16} /></Link></li>
              ))}
            </ul>
          )}
          {more > 0 && <p className="small muted"><Link href="/dashboard/events">{more} more on My events</Link></p>}
        </section>

        <article className="card awidget s-12" data-reveal>
          <header className="awidget__head">
            <span className="awidget__ic awidget__ic--green"><Icon name="scan" size={18} /></span>
            <div><h2>{cur.checkins.toLocaleString("en-NG")} checked in</h2><p>Gate scans per day, {period}</p></div>
          </header>
          <BarChart points={series.map((d) => ({ label: d.label, sub: d.sub, value: d.checkins }))} unit="scanned in" color="var(--ganor-success)" />
        </article>
      </div>

      <p className="hov__foot small muted">
        All time: {(stats?.all_time.tickets ?? 0).toLocaleString("en-NG")} tickets · {(stats?.all_time.take_home ?? 0) > 0 ? formatNaira(stats!.all_time.take_home) : "₦0"} take-home · {(stats?.all_time.checkins ?? 0).toLocaleString("en-NG")} checked in. Updated {formatTime(new Date().toISOString())}.
      </p>
    </div>
  )
}
