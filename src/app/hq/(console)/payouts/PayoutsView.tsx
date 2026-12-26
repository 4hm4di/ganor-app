import Link from "next/link"
import { formatDate, formatNaira, formatTime } from "@/lib/ganor"
import { maskAccount } from "@/lib/banks"
import { planById, naira } from "@/lib/plans"
import { connectPayout, feeReturned, setPayoutStatus, setPlanPaid } from "../actions"
import { ConnectButton } from "./ConnectButton"
import { Icon } from "@/components/Icon"
import { GanorWallet, type GanorWalletData } from "../GanorWallet"
import { Figure } from "@/components/widgets/Figure"
import { SubmitButton } from "@/components/SubmitButton"


export type Tab = "accounts" | "plans" | "track"
export type Search = { tab?: string; show?: string; full?: string; q?: string }

const STATUS: Record<string, { label: string; badge: string; tone: string; icon: string }> = {
  pending: { label: "To check", badge: "badge--warn", tone: "medium", icon: "clock" },
  missing: { label: "No details", badge: "badge--bad", tone: "bad", icon: "warning" },
  verified: { label: "Verified", badge: "badge--ok", tone: "info", icon: "verified" },
  rejected: { label: "Rejected", badge: "badge--bad", tone: "bad", icon: "close-circle" },
}
const SHOW: { value: string; label: string }[] = [
  { value: "pending", label: "To check" },
  { value: "missing", label: "No details" },
  { value: "verified", label: "Verified" },
  { value: "rejected", label: "Rejected" },
  { value: "all", label: "All" },
]

export type Tracked = {
  code: string; price_kobo: number; checked_in_at: string | null; checked_in_by: string | null; created_at: string
  ticket_type: string | null; event_id: string; event_title: string; event_slug: string; starts_at: string; event_status: string; event_kind: string; visibility: string
  host_name: string | null; order_id: string; order_ref: string; order_status: string; total_kobo: number
  buyer_name: string; buyer_phone: string | null; buyer_email: string | null; paystack_reference: string | null
  paid_at: string | null; refunded_at: string | null; view_token: string | null; order_tickets: number
}

function ticketState(t: Tracked): { label: string; badge: string; icon: string; tone: string } {
  if (t.order_status === "refunded") return { label: "Refunded", badge: "badge--bad", icon: "receipt", tone: "bad" }
  if (t.order_status === "cancelled") return { label: "Cancelled", badge: "badge--bad", icon: "close-circle", tone: "bad" }
  if (t.order_status === "pending") return { label: "Awaiting payment", badge: "badge--warn", icon: "clock", tone: "medium" }
  if (t.checked_in_at) return { label: "Checked in", badge: "badge--ok", icon: "check-circle", tone: "info" }
  return { label: "Valid · not used yet", badge: "badge--ok", icon: "ticket", tone: "live" }
}

const when = (iso: string) => `${formatDate(iso, { day: "numeric", month: "short", year: "numeric" })}, ${formatTime(iso)}`

export type PayoutRow = { host_id: string; host_name: string; account_type: string | null; business_name: string | null; bank_name: string | null; account_number: string | null; account_name: string | null; status: string; status_note: string | null; updated_at: string | null; paid_events: number; gross_kobo: number; tickets_sold: number }
export type PlanDue = { event_id: string; title: string; host_name: string; plan: string; paid_at: string | null; starts_at: string }

export type PayIssue = { reference: string; kind: string; outcome: string; amount_kobo: number | null; at: string; buyer: string | null; phone: string | null; event: string | null }
export type PayState = { mode: "test" | "live"; testers: string[]; issues: PayIssue[] }

export type FeeOwed = { event_id: string; event: string; sales: number; owed_kobo: number; host: string | null; bank_name: string | null; account_number: string | null; account_name: string | null }

// What HQ needs to do about a payment that didn't end in a ticket or a plan.
const ISSUE: Record<string, string> = {
  sold_out: "Paid after the tickets sold out. No ticket was issued: the host owes them a refund.",
  event_cancelled: "Paid for an event that had been cancelled. The host owes them a refund.",
  amount_mismatch: "The amount paid doesn't match the order. Nothing was issued: check it in Paystack.",
  plan_paid_twice: "The host paid for the same plan twice. Refund this one from Paystack.",
  not_pending: "Paid on an order that was already closed. Check it in Paystack.",
}

export function PayoutsView({ sp, all, plans, found, trackError, wallet = null, pay = null, keyMode = null, connected = [], owed = [] }: { owed?: FeeOwed[]; pay?: PayState | null; keyMode?: "test" | "live" | null; connected?: string[]; sp: Search; all: PayoutRow[]; plans: PlanDue[]; found: Tracked[] | null; trackError: string; wallet?: GanorWalletData }) {
  const tab: Tab = sp.tab === "plans" || sp.tab === "track" ? sp.tab : "accounts"
  const due = plans.filter((p) => !p.paid_at)
  const toCheck = all.filter((r) => r.status === "pending").length
  const show = SHOW.some((s) => s.value === sp.show) ? sp.show! : toCheck > 0 ? "pending" : "all"
  const rows = all.filter((r) => show === "all" || r.status === show)
  const sum = (k: "gross_kobo" | "tickets_sold") => all.reduce((n, r) => n + Number(r[k] ?? 0), 0)
  const full = sp.full === "1"
  const href = (p: Partial<Search>) => {
    const u = new URLSearchParams()
    const next = { tab, show: tab === "accounts" ? show : undefined, full: full ? "1" : undefined, ...p }
    Object.entries(next).forEach(([k, v]) => { if (v) u.set(k, v) })
    return `/hq/payouts?${u.toString()}`
  }
  const q = (sp.q ?? "").trim().slice(0, 80)
  const tiles = [
    { label: "Paid sales", value: Math.round(sum("gross_kobo") / 100), naira: true, icon: "wallet", tone: "green", sub: "All hosts, all time" },
    { label: "Paid tickets", value: sum("tickets_sold"), icon: "ticket", tone: "ink", sub: "Tickets sold for money" },
    { label: "Accounts to check", value: toCheck, icon: "verified", tone: toCheck ? "marigold" : "ink", sub: toCheck ? <Link href={href({ tab: "accounts", show: "pending" })}>Check them now</Link> : "All checked" },
    { label: "RSVP plans due", value: due.length, icon: "receipt", tone: due.length ? "marigold" : "ink", sub: due.length ? <Link href={href({ tab: "plans", show: undefined })}>See who owes</Link> : "Nothing owed" },
  ]

  return (
    <div className="stack">
      <h1 className="hq__h1"><Icon name="wallet" size={26} />Payouts</h1>
      <p className="muted">Check hosts&rsquo; bank details, confirm RSVP plan transfers, and look up any ticket.</p>

      {pay && (keyMode === null
        ? <div className="alert alert--info" role="status"><Icon name="info" /><span><b>Online payments are off.</b> They start when the Paystack key is added in Cloudflare.</span></div>
        : keyMode !== pay.mode
          ? <div className="alert alert--error" role="alert"><Icon name="warning" /><span><b>Payments are paused.</b> Ganor is in {pay.mode} mode but the Paystack key is a {keyMode} key.</span></div>
          : pay.mode === "test" && <div className="alert alert--warn" role="status"><Icon name="info" /><span><b>Payments are in test mode.</b> No real money moves, and only hosts on the test list ({all.filter((r) => pay.testers.includes(r.host_id)).map((r) => r.host_name).join(", ") || "none yet"}) can sell. Test sales show in these totals until they&rsquo;re deleted.</span></div>)}
      {pay && pay.issues.length > 0 && (
        <section className="card stack" style={{ gap: 12 }}>
          <h2 className="card__title"><Icon name="warning" />Payments to look at <span className="ptabs__n">{pay.issues.length}</span></h2>
          <ul className="payissues">
            {pay.issues.map((x, i) => (
              <li key={i}>
                <b>{x.amount_kobo ? formatNaira(Number(x.amount_kobo)) : "Payment"} · {x.event ?? "Unknown event"}</b>
                <small>{x.kind.startsWith("charge.dispute") ? "A buyer opened a dispute with their bank. Answer it in Paystack before the deadline." : ISSUE[x.outcome] ?? x.outcome}</small>
                <small className="muted">{[x.buyer, x.phone, when(x.at)].filter(Boolean).join(" · ")} · <span className="mono">{x.reference}</span></small>
              </li>
            ))}
          </ul>
        </section>
      )}

      {owed.length > 0 && (
        <section className="card stack" style={{ gap: 12 }}>
          <h2 className="card__title"><Icon name="receipt" />Ganor fees to send back <span className="ptabs__n">{owed.length}</span></h2>
          <p className="small muted">When an event is cancelled, guests get everything back, so Ganor returns its fee. Send the amount to the host&rsquo;s account from Ganor&rsquo;s bank, then mark it here.</p>
          <ul className="payissues">
            {owed.map((f) => (
              <li key={f.event_id}>
                <b>{formatNaira(Number(f.owed_kobo))} · {f.host ?? "Host"}</b>
                <small>{f.event} · {f.sales} {f.sales === 1 ? "sale" : "sales"} refunded</small>
                <small className="muted">{f.bank_name ? <>{f.bank_name} · <span className="mono">{full ? f.account_number : maskAccount(f.account_number ?? "")}</span> · {f.account_name}{!full && <> · <Link href={href({ full: "1" })}>show full number</Link></>}</> : "No payout account on file"}</small>
                <form action={feeReturned} style={{ marginTop: 6 }}>
                  <input type="hidden" name="event_id" value={f.event_id} />
                  <input type="hidden" name="kobo" value={f.owed_kobo} />
                  <SubmitButton size="xs" arrow={false} pendingText="Saving…">Mark sent back</SubmitButton>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className={wallet ? "hqwallet" : undefined}>
      {wallet && <GanorWallet w={wallet} />}
      <div className="astats">
        {tiles.map((t) => (
          <article key={t.label} className={`card astat astat--${t.tone}`} data-reveal>
            <span className="astat__ic" aria-hidden="true"><Icon name={t.icon} size={22} /></span>
            <p className="astat__l">{t.label}</p>
            <p className="astat__v"><Figure value={t.value} naira={Boolean(t.naira)} /></p>
            <p className="astat__s">{t.sub}</p>
          </article>
        ))}
      </div>
      </div>

      <nav className="tabs ptabs" aria-label="Payout sections">
        <Link href={href({ tab: "accounts", show: undefined })} className={`tabs__t${tab === "accounts" ? " is-on" : ""}`} aria-current={tab === "accounts" ? "page" : undefined}><Icon name="card" size={18} /><span className="ptabs__l">Bank accounts</span><span className="ptabs__s">Accounts</span>{toCheck > 0 && <span className="ptabs__n">{toCheck}</span>}</Link>
        <Link href={href({ tab: "plans", show: undefined })} className={`tabs__t${tab === "plans" ? " is-on" : ""}`} aria-current={tab === "plans" ? "page" : undefined}><Icon name="receipt" size={18} /><span className="ptabs__l">RSVP plan payments</span><span className="ptabs__s">Plans</span>{due.length > 0 && <span className="ptabs__n">{due.length}</span>}</Link>
        <Link href={href({ tab: "track", show: undefined })} className={`tabs__t${tab === "track" ? " is-on" : ""}`} aria-current={tab === "track" ? "page" : undefined}><Icon name="search" size={18} /><span className="ptabs__l">Track a ticket</span><span className="ptabs__s">Track</span></Link>
      </nav>

      {tab === "accounts" && (
        <section className="stack" style={{ gap: 12 }}>
          <ol className="psteps">
            <li><span>1</span><span>Open your bank app and start a transfer to the account number.</span></li>
            <li><span>2</span><span>Compare the name the bank shows with the account name here.</span></li>
            <li><span>3</span><span>Same name: <b>Mark verified</b>. Different or wrong: <b>Reject</b> with a note telling the host what to fix.</span></li>
          </ol>
          <div className="pfilter">
            <div className="seg2" role="group" aria-label="Show">
              {SHOW.map((s) => {
                const n = s.value === "all" ? all.length : all.filter((r) => r.status === s.value).length
                return <Link key={s.value} href={href({ show: s.value })} className={show === s.value ? "is-on" : ""} aria-current={show === s.value ? "true" : undefined}>{s.label} <small>{n}</small></Link>
              })}
            </div>
            <Link href={href({ full: full ? undefined : "1" })} className="btn btn--ghost btn--xs btn--plain"><Icon name={full ? "lock" : "card"} size={16} />{full ? "Hide full numbers" : "Show full numbers"}</Link>
          </div>
          {rows.length === 0 ? (
            <div className="card pempty"><Icon name="check-circle" size={28} /><p><b>{show === "pending" ? "No accounts waiting to be checked." : "Nothing here."}</b><br /><span className="muted small">New payout details from hosts show up under To check.</span></p></div>
          ) : (
            <div className="alist">
              {rows.map((r) => {
                const st = STATUS[r.status] ?? STATUS.missing
                return (
                  <article key={r.host_id} className="card arow pacct">
                    <span className={`arow__ic arow__ic--${st.tone}`} aria-hidden="true"><Icon name={st.icon} size={20} /></span>
                    <div className="arow__main">
                      <b>{r.host_name} <span className={`badge ${st.badge}`}>{st.label}</span></b>
                      {r.bank_name ? (
                        <dl className="pacct__dl">
                          <div><dt>Bank</dt><dd>{r.bank_name}</dd></div>
                          <div><dt>Account number</dt><dd className="mono">{full ? r.account_number : maskAccount(r.account_number ?? "")}</dd></div>
                          <div><dt>Account name</dt><dd>{r.account_name}</dd></div>
                          <div><dt>Type</dt><dd>{r.account_type === "business" ? `Business · ${r.business_name}` : "Individual"}</dd></div>
                        </dl>
                      ) : <small><Icon name="warning" size={14} /> No payout account yet, but they sell paid tickets. They can&rsquo;t be paid until they add one.</small>}
                      <small className="pacct__sales"><Icon name="ticket" size={14} />{r.tickets_sold.toLocaleString("en-NG")} paid tickets · {formatNaira(Number(r.gross_kobo))} sales · {r.paid_events} paid {r.paid_events === 1 ? "event" : "events"}{r.updated_at ? ` · details updated ${formatDate(r.updated_at, { day: "numeric", month: "short" })}` : ""}</small>
                      {r.status === "verified" && <small><Icon name={connected.includes(r.host_id) ? "check-circle" : "clock"} size={14} /> {connected.includes(r.host_id) ? "Connected to Paystack: sales settle to this account" : "Not connected to Paystack yet, so paid tickets aren\u2019t on sale"}</small>}
                      {r.status === "rejected" && r.status_note && <small className="pacct__note"><Icon name="info" size={14} />Note to host: {r.status_note}</small>}
                    </div>
                    {r.bank_name && (
                      <form action={setPayoutStatus} className="arow__side pacct__act">
                        <input type="hidden" name="host_id" value={r.host_id} />
                        <label className="pacct__notef">
                          <span className="small muted">Note to host {r.status !== "rejected" ? "(needed to reject)" : ""}</span>
                          <input name="note" placeholder="e.g. Account name doesn't match" maxLength={200} defaultValue={r.status === "rejected" ? r.status_note ?? "" : ""} />
                        </label>
                        <div className="actions" style={{ gap: 6 }}>
                          {r.status === "verified" && !connected.includes(r.host_id) && keyMode && <ConnectButton action={connectPayout} />}
                          {r.status !== "verified" && <SubmitButton name="status" value="verified" size="xs" arrow={false} pendingText="Saving…">Mark verified</SubmitButton>}
                          {r.status !== "rejected" && <SubmitButton name="status" value="rejected" variant="danger" size="xs" arrow={false} pendingText="Saving…">Reject</SubmitButton>}
                        </div>
                      </form>
                    )}
                  </article>
                )
              })}
            </div>
          )}
        </section>
      )}

      {tab === "plans" && (
        <section className="stack" style={{ gap: 12 }}>
          <ol className="psteps">
            <li><span>1</span><span>The host emails support with the event reference and pays by transfer.</span></li>
            <li><span>2</span><span>Find the transfer in the bank statement using the reference.</span></li>
            <li><span>3</span><span><b>Mark paid</b>. The host can publish straight away.</span></li>
          </ol>
          {plans.length === 0 ? (
            <div className="card pempty"><Icon name="receipt" size={28} /><p><b>No RSVP plan events yet.</b></p></div>
          ) : (
            <div className="alist">
              {[...plans].sort((a, b) => Number(!!a.paid_at) - Number(!!b.paid_at)).map((p) => {
                const plan = planById(p.plan)
                const ref = p.event_id.slice(0, 8).toUpperCase()
                return (
                  <article key={p.event_id} className="card arow">
                    <span className={`arow__ic arow__ic--${p.paid_at ? "info" : "medium"}`} aria-hidden="true"><Icon name={p.paid_at ? "check-circle" : "clock"} size={20} /></span>
                    <div className="arow__main">
                      <b>{p.title} <span className={`badge ${p.paid_at ? "badge--ok" : "badge--warn"}`}>{p.paid_at ? "Paid" : "Waiting for payment"}</span></b>
                      <dl className="pacct__dl">
                        <div><dt>Reference</dt><dd className="mono">{ref}</dd></div>
                        <div><dt>Amount</dt><dd>{naira(plan.price)} · {plan.name}</dd></div>
                        <div><dt>Host</dt><dd>{p.host_name}</dd></div>
                        <div><dt>Event date</dt><dd>{formatDate(p.starts_at, { day: "numeric", month: "short", year: "numeric" })}</dd></div>
                      </dl>
                      {p.paid_at && <small><Icon name="check-circle" size={14} /> Marked paid {formatDate(p.paid_at, { day: "numeric", month: "short" })}</small>}
                    </div>
                    <form action={setPlanPaid} className="arow__side">
                      <input type="hidden" name="event_id" value={p.event_id} />
                      {p.paid_at
                        ? <SubmitButton name="paid" value="0" variant="ghost" size="xs" arrow={false} pendingText="Saving…">Undo paid</SubmitButton>
                        : <SubmitButton name="paid" value="1" size="xs" arrow={false} pendingText="Saving…">Mark paid</SubmitButton>}
                    </form>
                  </article>
                )
              })}
            </div>
          )}
        </section>
      )}

      {tab === "track" && (
        <section className="stack" style={{ gap: 12 }}>
          <form className="afilter track" role="search">
            <input type="hidden" name="tab" value="track" />
            <input name="q" defaultValue={q} placeholder="Ticket code, order reference, phone or email" aria-label="Find a ticket" autoComplete="off" autoCapitalize="characters" spellCheck={false} enterKeyHint="search" autoFocus={!q} />
            <button className="btn btn--primary btn--sm btn--plain" aria-label="Find ticket"><Icon name="search" size={18} /><span className="track__l">Find</span></button>
          </form>
          <p className="small muted">Ticket codes are on the guest&rsquo;s ticket under the QR code. Phone and email find every order made with them. Each search is recorded in the HQ log.</p>
          {trackError && <div className="alert alert--error" role="alert"><Icon name="warning" /><span>{trackError}</span></div>}
          {found && found.length === 0 && (
            <div className="card pempty"><Icon name="search" size={28} /><p><b>No ticket matches &ldquo;{q}&rdquo;.</b><br /><span className="muted small">Check the code for typos (codes never use 0, O, 1, I or L), or try the buyer&rsquo;s phone number.</span></p></div>
          )}
          {found && found.length > 0 && (
            <>
              <p className="small muted">{found.length === 25 ? "Showing the 25 most recent matches." : `${found.length} ${found.length === 1 ? "ticket" : "tickets"} found.`}</p>
              <div className="alist">
                {found.map((t) => {
                  const st = ticketState(t)
                  return (
                    <article key={t.code} className="card trk">
                      <header className="trk__head">
                        <span className={`arow__ic arow__ic--${st.tone}`} aria-hidden="true"><Icon name={st.icon} size={20} /></span>
                        <div>
                          <p className="trk__code mono">{t.code}</p>
                          <p className="small muted">{t.ticket_type ?? "Ticket"} · {t.price_kobo > 0 ? formatNaira(t.price_kobo) : "Free"}</p>
                        </div>
                        <span className={`badge ${st.badge}`}>{st.label}</span>
                      </header>
                      <dl className="pacct__dl">
                        <div><dt>Event</dt><dd>{t.event_title}{t.event_status !== "published" ? ` (${t.event_status})` : ""}{t.visibility === "private" ? " · private" : ""}</dd></div>
                        <div><dt>Date</dt><dd>{when(t.starts_at)}</dd></div>
                        <div><dt>Host</dt><dd>{t.host_name ?? "Unknown"}</dd></div>
                        <div><dt>Guest</dt><dd>{t.buyer_name}</dd></div>
                        <div><dt>Phone</dt><dd>{t.buyer_phone ? <a href={`tel:${t.buyer_phone}`}>{t.buyer_phone}</a> : "None"}</dd></div>
                        <div><dt>Email</dt><dd>{t.buyer_email ? <a href={`mailto:${t.buyer_email}`}>{t.buyer_email}</a> : "None"}</dd></div>
                        <div><dt>Order</dt><dd className="mono">{t.order_ref} · {t.order_tickets} {t.order_tickets === 1 ? "ticket" : "tickets"} · {t.total_kobo > 0 ? formatNaira(t.total_kobo) : "Free"}</dd></div>
                        {t.paystack_reference && <div><dt>Paystack ref</dt><dd className="mono">{t.paystack_reference}</dd></div>}
                      </dl>
                      <ol className="trk__time">
                        <li className="is-done"><Icon name="add-circle" size={16} /><span><b>{t.event_kind === "rsvp" ? "RSVP made" : "Order placed"}</b><small>{when(t.created_at)}</small></span></li>
                        {t.paid_at && <li className="is-done"><Icon name="wallet" size={16} /><span><b>{t.total_kobo > 0 ? "Paid" : "Confirmed"}</b><small>{when(t.paid_at)}</small></span></li>}
                        {t.checked_in_at ? <li className="is-done"><Icon name="scan" size={16} /><span><b>Checked in{t.checked_in_by ? ` by ${t.checked_in_by}` : ""}</b><small>{when(t.checked_in_at)}</small></span></li> : t.order_status === "paid" && <li><Icon name="scan" size={16} /><span><b>Not checked in yet</b><small>Can be scanned at the gate</small></span></li>}
                        {t.refunded_at && <li className="is-bad"><Icon name="receipt" size={16} /><span><b>Refunded</b><small>{when(t.refunded_at)}</small></span></li>}
                      </ol>
                      <div className="actions" style={{ gap: 6 }}>
                        {t.view_token && t.order_status === "paid" && <a href={`/t/${t.view_token}`} target="_blank" rel="noopener" className="btn btn--outline btn--xs btn--plain"><Icon name="ticket" size={16} />Open ticket</a>}
                        <a href={`/e/${t.event_slug}`} target="_blank" rel="noopener" className="btn btn--ghost btn--xs btn--plain"><Icon name="calendar" size={16} />Event page</a>
                        {t.buyer_phone && <a href={`https://wa.me/${t.buyer_phone.replace(/\D/g, "")}`} target="_blank" rel="noopener" className="btn btn--ghost btn--xs btn--plain"><Icon name="whatsapp" size={16} />WhatsApp guest</a>}
                      </div>
                    </article>
                  )
                })}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  )
}
