import Link from "next/link"
import { Icon } from "@/components/Icon"
import { Figure } from "@/components/widgets/Figure"
import { BarChart } from "@/components/widgets/BarChart"
import { LiveRefresh } from "@/components/widgets/LiveRefresh"
import { formatDate, formatTime } from "@/lib/ganor"
import { HOW, HEALTH_HOW, PERIODS, delta, eventHealth, outOfNormal, periodAlerts, rate, type Activity, type Delta, type FeedItem } from "@/lib/hq-activity"

const FEED: Record<string, { icon: string; text: (f: FeedItem) => React.ReactNode }> = {
  signed_up: { icon: "user", text: (f) => <><b>{f.host || "A new host"}</b> joined Ganor</> },
  event_created: { icon: "pen", text: (f) => <><b>{f.host}</b> created <b>{f.event}</b></> },
  event_published: { icon: "globe", text: (f) => <><b>{f.host}</b> published <b>{f.event}</b></> },
  event_cancelled: { icon: "close-circle", text: (f) => <><b>{f.host}</b> cancelled <b>{f.event}</b></> },
  event_cancelled_hq: { icon: "shield", text: (f) => <>HQ cancelled <b>{f.event}</b> by {f.host}</> },
  first_guest: { icon: "ticket", text: (f) => <><b>{f.event}</b> got its first guest</> },
  payout_added: { icon: "wallet", text: (f) => <><b>{f.host}</b> added payout details</> },
  gate_added: { icon: "qr-code", text: (f) => <><b>{f.host}</b> added {f.event} to their gate team</> },
}
const TONE: Record<string, string> = { bad: "badge--bad", warn: "badge--warn", ok: "badge--ok", info: "" }

export type SoonEvent = { id: string; title: string; slug: string; starts_at: string; published_at: string | null; created_at: string; profiles: { display_name: string } | null; ticket_types: { quantity: number; sold: number }[] }
type Daily = { day: string; hosts: number; events: number; tickets: number; checkins: number }

// Monitoring for HQ: what hosts are doing and how events are going, against the period before.
export function ActivityView({ a, daily, soon, days, canHosts, canEvents }: { a: Activity | null; daily: Daily[]; soon: SoonEvent[]; days: number; canHosts: boolean; canEvents: boolean }) {
  if (!a) return <div className="card empty"><Icon name="warning" size={44} /><h2>Activity isn&rsquo;t available</h2><p>Try again later.</p></div>
  const { cur, prev } = a.kpis
  const series = (daily ?? []).map((d) => ({ ...d, label: formatDate(`${d.day}T12:00:00Z`, { day: "numeric", month: "short" }), sub: formatDate(`${d.day}T12:00:00Z`, { weekday: "long", day: "numeric", month: "short" }) }))
  const inPeriod = series.slice(-days)
  const alerts = [...outOfNormal(series), ...periodAlerts(cur, prev, days)]
  const hosts = canHosts, events = canEvents
  const hostHref = (name: string | null) => (hosts && name ? `/hq/hosts?q=${encodeURIComponent(name)}` : null)
  const eventHref = (title: string | null) => (events && title ? `/hq/events?status=all&q=${encodeURIComponent(title)}` : null)

  const showNow = rate(cur.ended_checkins, cur.ended_tickets), showPrev = rate(prev.ended_checkins, prev.ended_tickets)
  const showDelta: Delta = showNow === null ? { text: "No events ended", tone: "flat", vs: false } : showPrev === null ? { text: "No events ended the period before", tone: "flat", vs: false }
    : (() => { const pts = Math.round((showNow - showPrev) * 100); return { text: `${pts > 0 ? "+" : ""}${pts} points`, tone: pts > 0 ? "up" : pts < 0 ? "down" : "flat", vs: true } })()
  const kpis = [
    { label: "Active hosts", value: cur.active_hosts, d: delta(cur.active_hosts, prev.active_hosts), sub: `${prev.active_hosts} before`, how: HOW.active_hosts, icon: "users", tone: "indigo", href: hosts ? "/hq/hosts" : null },
    { label: "New hosts", value: cur.new_hosts, d: delta(cur.new_hosts, prev.new_hosts), sub: cur.new_hosts ? `${cur.activated} published an event (${Math.round((cur.activated / cur.new_hosts) * 100)}%)` : "No sign-ups", how: HOW.new_hosts, icon: "user", tone: "green", href: hosts ? "/hq/hosts" : null },
    { label: "Events published", value: cur.events_published, d: delta(cur.events_published, prev.events_published), sub: `${prev.events_published} before`, how: HOW.events_published, icon: "calendar", tone: "indigo", href: events ? "/hq/events" : null },
    { label: "Tickets and RSVPs", value: cur.tickets, d: delta(cur.tickets, prev.tickets), sub: `${prev.tickets.toLocaleString("en-NG")} before`, how: HOW.tickets, icon: "ticket", tone: "marigold", href: null },
    { label: "Gross sales", value: Math.round(cur.gross_kobo / 100), naira: true, d: delta(cur.gross_kobo, prev.gross_kobo), sub: `₦${Math.round(prev.gross_kobo / 100).toLocaleString("en-NG")} before`, how: HOW.gross, icon: "wallet", tone: "indigo", href: null },
    { label: "Show-up rate", value: showNow === null ? null : Math.round(showNow * 100), pct: true, d: showDelta, sub: showNow === null ? "No events ended in this period" : `${cur.ended_checkins.toLocaleString("en-NG")} of ${cur.ended_tickets.toLocaleString("en-NG")} guests scanned in`, how: HOW.showup, icon: "scan", tone: "ink", href: null },
  ]

  const health = (soon ?? []).map((e) => ({ e, h: eventHealth(e) }))
    .sort((x, y) => ({ bad: 0, warn: 1, info: 2, ok: 3 }[x.h.tone] - { bad: 0, warn: 1, info: 2, ok: 3 }[y.h.tone]) || x.e.starts_at.localeCompare(y.e.starts_at))
  const f = a.funnel
  const steps = [
    { label: "Signed up", n: f.signed_up }, { label: "Added a contact number", n: f.contact }, { label: "Created an event", n: f.created },
    { label: "Published an event", n: f.published }, { label: "Got a first guest", n: f.first_guest }, { label: "Added payout details", n: f.payout },
  ]
  const drops = steps.slice(1).map((s, i) => ({ from: steps[i], to: s, lost: steps[i].n - s.n }))
  const worst = drops.reduce((m, d) => (d.lost > m.lost ? d : m), { from: steps[0], to: steps[0], lost: 0 })
  const cityMax = Math.max(1, ...a.by_city.map((c) => c.tickets)), catMax = Math.max(1, ...a.by_category.map((c) => c.tickets))
  const per = `${days} days`

  return (
    <div className="stack aov">
      <div className="aov__head">
        <h1><Icon name="bell" size={26} /> Activity</h1>
        <div className="actions" style={{ gap: 8 }}>
          <nav className="seg actseg" aria-label="Period">
            {PERIODS.map((p) => <Link key={p} href={`/hq/activity?days=${p}`} className={`seg__o${p === days ? " is-on" : ""}`} aria-current={p === days ? "page" : undefined}>{p} days</Link>)}
          </nav>
          <LiveRefresh />
        </div>
      </div>
      <p className="muted small">The last {per}, compared with the {per} before. Open &ldquo;How it&rsquo;s counted&rdquo; on any number for its definition.</p>

      <div className="astats astats--6">
        {kpis.map((k) => (
          <article key={k.label} className={`card astat astat--${k.tone}`} data-reveal>
            <span className="astat__ic" aria-hidden="true"><Icon name={k.icon} size={22} /></span>
            <p className="astat__l">{k.label}</p>
            <p className="astat__v">{k.value === null ? "–" : <Figure value={k.value} naira={"naira" in k && Boolean(k.naira)} suffix={"pct" in k && k.pct ? "%" : ""} />}</p>
            <p className={`kdelta kdelta--${k.d.tone}`}><span aria-hidden="true" className="kdelta__a">{k.d.tone === "up" ? "↑" : k.d.tone === "down" ? "↓" : "→"}</span>{k.d.text}{k.d.vs && <span> vs previous {per}</span>}</p>
            <p className="astat__s">{k.href ? <Link href={k.href}>{k.sub}</Link> : k.sub}</p>
            <details className="khow"><summary>How it&rsquo;s counted</summary><p>{k.how}</p></details>
          </article>
        ))}
      </div>

      <div className="dash">
        <section className="card awidget s-12" data-reveal>
          <header className="awidget__head">
            <span className={`awidget__ic${alerts.some((x) => x.tone !== "info") ? " awidget__ic--marigold" : " awidget__ic--green"}`}><Icon name={alerts.some((x) => x.tone !== "info") ? "warning" : "check-circle"} size={18} /></span>
            <div><h2>{alerts.length ? `${alerts.length} thing${alerts.length === 1 ? "" : "s"} out of the ordinary` : "Everything within the normal range"}</h2><p>Yesterday against the 4 weeks before it, plus cancellations, refunds and no-shows this period</p></div>
          </header>
          {alerts.length > 0 && (
            <ul className="sendlist">
              {alerts.map((x, i) => (
                <li key={i}><span className={`sendlist__ic actalert--${x.tone}`} aria-hidden="true"><Icon name={x.tone === "info" ? "check-circle" : "warning"} size={18} /></span>
                  <span><b>{x.title}</b><small>{x.detail}</small></span>
                  <span className={`badge ${TONE[x.tone] || "badge--ok"}`}>{x.tone === "bad" ? "Act now" : x.tone === "warn" ? "Look into it" : "Good news"}</span></li>
              ))}
            </ul>
          )}
        </section>

        <article className="card awidget s-12" data-reveal>
          <header className="awidget__head">
            <span className="awidget__ic awidget__ic--marigold"><Icon name="ticket" size={18} /></span>
            <div><h2>{cur.tickets.toLocaleString("en-NG")} tickets and RSVPs in {per}</h2><p>Every host on Ganor, day by day</p></div>
          </header>
          <BarChart points={inPeriod.map((d) => ({ label: d.label, sub: d.sub, value: d.tickets }))} unit="tickets and RSVPs" color="var(--chart-bar)" />
        </article>

        <section className="card awidget s-7" data-reveal>
          <header className="awidget__head">
            <span className="awidget__ic awidget__ic--live"><Icon name="calendar" size={18} /></span>
            <div><h2>Next 14 days</h2><p>{health.length} live events · problems first{events && <> · <Link href="/hq/events">All events</Link></>}</p></div>
          </header>
          {health.length === 0 ? <p className="muted">No live events in the next 14 days.</p> : (
            <ul className="evhealth">
              {health.map(({ e, h }) => {
                const href = eventHref(e.title)
                return (
                  <li key={e.id}>
                    <span className="evhealth__t"><b>{href ? <Link href={href}>{e.title}</Link> : e.title}</b><small>{h.daysLeft === 0 ? "Today" : h.daysLeft === 1 ? "Tomorrow" : `In ${h.daysLeft} days`} · {formatDate(e.starts_at, { day: "numeric", month: "short" })} · {e.profiles?.display_name}</small></span>
                    <span className={`badge ${TONE[h.tone]}`}>{h.label}</span>
                    <span className="evhealth__bar" aria-label={`${h.sold} of ${h.cap} taken`}><i style={{ "--w": Math.min(1, h.pct) } as React.CSSProperties} className={`evhealth__fill--${h.tone}`} /></span>
                    <small className="evhealth__n">{h.sold.toLocaleString("en-NG")} / {h.cap.toLocaleString("en-NG")}</small>
                  </li>
                )
              })}
            </ul>
          )}
          <details className="khow"><summary>How it&rsquo;s judged</summary><p>{HEALTH_HOW}</p></details>
        </section>

        <section className="card awidget s-5" data-reveal>
          <header className="awidget__head">
            <span className="awidget__ic awidget__ic--green"><Icon name="filter" size={18} /></span>
            <div><h2>New hosts, step by step</h2><p>Hosts who signed up in the last {per}</p></div>
          </header>
          {f.signed_up === 0 ? <p className="muted">No sign-ups in this period.</p> : (
            <>
              <ul className="funnel">
                {steps.map((s, i) => (
                  <li key={s.label} className={worst.lost > 0 && worst.to.label === s.label ? "is-drop" : ""}>
                    <span className="funnel__t">{s.label}</span>
                    <span className="funnel__n">{s.n}<small> · {Math.round((s.n / f.signed_up) * 100)}%</small></span>
                    <span className="funnel__bar" aria-hidden="true"><i style={{ "--w": s.n / f.signed_up, "--d": `${i * 60}ms` } as React.CSSProperties} /></span>
                  </li>
                ))}
              </ul>
              {worst.lost > 0 && <p className="small muted">Biggest drop: <b>{worst.lost}</b> of {worst.from.n} stopped between &ldquo;{worst.from.label.toLowerCase()}&rdquo; and &ldquo;{worst.to.label.toLowerCase()}&rdquo;.</p>}
            </>
          )}
        </section>

        <section className="card awidget s-7" data-reveal>
          <header className="awidget__head">
            <span className="awidget__ic"><Icon name="clock" size={18} /></span>
            <div><h2>Host activity</h2><p>The latest {a.feed.length} things hosts did on Ganor</p></div>
          </header>
          {a.feed.length === 0 ? <p className="muted">Nothing yet.</p> : (
            <ul className="sendlist actfeed">
              {a.feed.map((x, i) => {
                const k = FEED[x.kind] ?? { icon: "info", text: () => x.kind }
                const href = x.event_id && !["gate_added", "payout_added"].includes(x.kind) ? eventHref(x.event) : hostHref(x.host)
                return (
                  <li key={i}>
                    <span className={`sendlist__ic${x.kind.startsWith("event_cancelled") ? " actalert--warn" : ""}`} aria-hidden="true"><Icon name={k.icon} size={18} /></span>
                    <span>{href ? <Link href={href} className="actfeed__l">{k.text(x)}</Link> : <span>{k.text(x)}</span>}<small>{formatDate(x.at, { day: "numeric", month: "short" })} · {formatTime(x.at)}</small></span>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section className="card awidget s-5" data-reveal>
          <header className="awidget__head">
            <span className="awidget__ic awidget__ic--marigold"><Icon name="support" size={18} /></span>
            <div><h2>Hosts to follow up</h2><p>Stuck or gone quiet: worth a message from HQ</p></div>
          </header>
          {a.stuck_drafts.length + a.gone_quiet.length === 0 ? <p className="muted">Every host is moving. No drafts left for a week, nobody quiet for a month.</p> : (
            <ul className="sendlist">
              {a.stuck_drafts.map((d) => {
                const href = hostHref(d.host)
                return <li key={`d${d.host_id}`}><span className="sendlist__ic" aria-hidden="true"><Icon name="pen" size={18} /></span>
                  <span>{href ? <Link href={href} className="actfeed__l"><b>{d.host || "Unnamed host"}</b></Link> : <b>{d.host || "Unnamed host"}</b>}<small>Draft since {formatDate(d.since, { day: "numeric", month: "short" })}, never published: {d.title}{d.drafts > 1 ? ` and ${d.drafts - 1} more` : ""}</small></span>
                  <span className="badge badge--warn">Stuck in draft</span></li>
              })}
              {a.gone_quiet.map((q) => {
                const href = hostHref(q.host)
                return <li key={`q${q.host_id}`}><span className="sendlist__ic" aria-hidden="true"><Icon name="clock" size={18} /></span>
                  <span>{href ? <Link href={href} className="actfeed__l"><b>{q.host || "Unnamed host"}</b></Link> : <b>{q.host || "Unnamed host"}</b>}<small>Last active {formatDate(q.last_at, { day: "numeric", month: "short", year: "numeric" })}, nothing coming up</small></span>
                  <span className="badge">Gone quiet</span></li>
              })}
            </ul>
          )}
          <details className="khow"><summary>How it&rsquo;s counted</summary><p>Stuck in draft: a draft older than 7 days from a host who has never published. Gone quiet: hosts who have published before, have nothing upcoming, and have done nothing for 30 days.</p></details>
        </section>

        {([["By city", "location", a.by_city, cityMax], ["By category", "filter", a.by_category, catMax]] as const).map(([title, icon, rows, max]) => (
          <section key={title} className="card awidget s-6" data-reveal>
            <header className="awidget__head">
              <span className="awidget__ic awidget__ic--ink"><Icon name={icon} size={18} /></span>
              <div><h2>{title}</h2><p>Tickets and RSVPs, and events published, in {per}</p></div>
            </header>
            {rows.length === 0 ? <p className="muted">Nothing in this period.</p> : (
              <ul className="rank">
                {rows.map((c, i) => (
                  <li key={c.name}><span className="rank__row">
                    <span className="rank__t">{c.name}</span>
                    <span className="rank__n">{c.tickets.toLocaleString("en-NG")}<small> · {c.events} event{c.events === 1 ? "" : "s"}</small></span>
                    <span className="rank__bar" aria-hidden="true"><i style={{ "--w": c.tickets / max, "--d": `${i * 60}ms` } as React.CSSProperties} /></span>
                  </span></li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
