import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { getUserId } from "@/lib/supabase/server"
import { siteOrigin } from "@/lib/auth"
import { Icon } from "@/components/Icon"
import { checkInState, eventEndsAt, formatDate, formatTime } from "@/lib/ganor"
import { NewStaffForm, StaffCard } from "./TeamForms"

const clock = () => Date.now()

export const metadata: Metadata = { title: "Gate team" }

export default async function Team() {
  const { supabase, userId } = await getUserId()
  if (!userId) redirect("/login?next=/dashboard/team")
  const [{ data: staff }, { data: links }, { data: events }] = await Promise.all([
    supabase.from("host_staff").select("id, username, display_name, active, locked_until, failed_attempts, last_login_at, created_at").eq("host_id", userId).order("created_at"),
    supabase.from("host_staff_events").select("staff_id, event_id"),
    supabase.from("events").select("id, title, starts_at, ends_at, status, venue_name, event_kind, rsvp_plan, plan_paid_at").eq("host_id", userId).order("starts_at"),
  ])
  const gateUrl = `${await siteOrigin()}/gate`
  // The one check-in rule (lib/ganor checkInState, same as the gate app and the database):
  // published events until 12 hours after they end; drafts can be ticked ahead and show once published.
  const now = clock()
  const closed = new Set((events ?? []).filter((e) => checkInState(e, now) === "closed").map((e) => e.id))
  const evs = (events ?? [])
    .filter((e) => !closed.has(e.id))
    .map((e) => {
      // Free RSVP events (free plan or not yet paid) get one gate account.
      const free = e.event_kind === "rsvp" && (e.rsvp_plan === "free" || !e.plan_paid_at)
      const heldBy = free ? (links ?? []).find((l) => l.event_id === e.id)?.staff_id ?? null : null
      return {
        id: e.id,
        label: e.title,
        when: formatDate(e.starts_at, { weekday: "short", day: "numeric", month: "short" }),
        wd: formatDate(e.starts_at, { weekday: "short" }),
        day: formatDate(e.starts_at, { day: "numeric" }),
        mon: formatDate(e.starts_at, { month: "short" }),
        time: formatTime(e.starts_at),
        venue: e.venue_name,
        draft: e.status === "draft",
        live: e.status === "published" && new Date(e.starts_at).getTime() <= now && now < eventEndsAt(e),
        free,
        heldBy,
        heldByName: heldBy ? (staff ?? []).find((s) => s.id === heldBy)?.display_name ?? null : null,
      }
    })

  return (
    <div className="wrap">
      <div className="pagehead">
        <div>
          <span className="kicker"><Icon name="users" size={18} />Gate team</span>
          <h1 style={{ marginTop: 10 }}>People who check guests in</h1>
          <p className="muted">Give each person their own username and password. They can only scan tickets for the events you tick, nothing else, on one phone at a time. They sign in at <b>{gateUrl.replace(/^https?:\/\//, "")}</b>.</p>
        </div>
      </div>
      <div className="team">
        <section className="card stack" aria-labelledby="new-h" data-reveal>
          <h2 id="new-h" className="card__title" style={{ font: "700 18px/24px var(--ganor-font-body)" }}><Icon name="add-circle" />Add a gate account</h2>
          <NewStaffForm events={evs} gateUrl={gateUrl} />
        </section>
        <section className="stack" aria-labelledby="list-h">
          <h2 id="list-h" className="section-t section-t--ic"><Icon name="users" size={18} />Accounts ({staff?.length ?? 0})</h2>
          {(staff ?? []).length === 0 && <div className="card wallet__empty"><Icon name="scan" size={28} /><div><b>No gate accounts yet.</b><p className="muted small">Add the people who&rsquo;ll scan tickets at your door. You can always scan yourself from an event&rsquo;s Gate check-in card.</p></div></div>}
          {(staff ?? []).map((s) => (
            <StaffCard
              key={s.id}
              staff={s}
              assigned={(links ?? []).filter((l) => l.staff_id === s.id).map((l) => l.event_id)}
              past={(links ?? []).filter((l) => l.staff_id === s.id && closed.has(l.event_id)).length}
              events={evs}
              gateUrl={gateUrl}
            />
          ))}
        </section>
      </div>
    </div>
  )
}
