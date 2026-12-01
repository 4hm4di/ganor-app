"use client"

import Link from "next/link"
import { Icon } from "@/components/Icon"

// Shown when a page crashes on the server or in the browser, instead of the bare Next.js screen.
// The layout (header, footer) stays, so the guest or host always has a way back.
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String((error as Error & { digest?: string }).digest ?? "") : ""
  return (
    <div className="wrap nf">
      <title>Something went wrong · Ganor</title>
      <div className="nf__ticket" aria-hidden="true">
        <span className="nf__code">Oops</span>
        <span className="nf__stub"><Icon name="ticket" size={28} /></span>
      </div>
      <div className="nf__text">
        <span className="kicker">Something went wrong</span>
        <h1>This page didn&rsquo;t load.</h1>
        <p className="muted">It&rsquo;s on our side, not yours. Try again, or try again later if it keeps happening.{digest && <> Error code: <span className="mono">{digest}</span></>}</p>
        <div className="nf__actions">
          <button type="button" className="btn btn--primary" onClick={() => retry()}><span>Try again</span><span className="btn__arrow" aria-hidden="true"><Icon name="arrow" /></span></button>
          <Link href="/events" className="btn btn--ghost btn--plain">Find events</Link>
        </div>
      </div>
    </div>
  )
}
