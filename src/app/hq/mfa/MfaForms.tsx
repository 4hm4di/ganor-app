"use client"

import { useActionState, useState, useTransition } from "react"
import { finishSetup, startSetup, verifyCode, type MfaState } from "./actions"
import { SubmitButton } from "@/components/SubmitButton"
import { Icon } from "@/components/Icon"

function CodeField({ autoFocus }: { autoFocus?: boolean }) {
  return (
    <label className="field"><span className="field__label">6-digit code</span>
      <input name="code" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]*" maxLength={7} autoFocus={autoFocus}
        spellCheck={false} placeholder="123 456" style={{ fontVariantNumeric: "tabular-nums", letterSpacing: ".12em" }} />
      <span className="field__hint">It changes every 30 seconds. Use the newest one.</span>
    </label>
  )
}

function Err({ s }: { s?: string }) {
  return s ? <div className="alert alert--error" role="alert"><Icon name="warning" /><span>{s}</span></div> : null
}

export function VerifyForm() {
  const [state, action] = useActionState<MfaState, FormData>(verifyCode, {})
  return (
    <form action={action} className="stack" noValidate>
      <Err s={state.error} />
      <CodeField autoFocus />
      <SubmitButton block pendingText="Checking…">Continue</SubmitButton>
    </form>
  )
}

export function SetupForm() {
  const [started, setStarted] = useState<MfaState>({})
  const [starting, start] = useTransition()
  const [state, action] = useActionState<MfaState, FormData>(finishSetup, {})
  const setup = state.setup ?? started.setup

  if (!setup) {
    return (
      <div className="stack">
        <Err s={started.error} />
        <ol className="small muted" style={{ paddingLeft: 18, display: "grid", gap: 6 }}>
          <li>Install an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password.</li>
          <li>Tap below, then scan the QR code with the app.</li>
          <li>Type the 6-digit code the app shows.</li>
        </ol>
        <button type="button" className="btn btn--primary btn--block" disabled={starting} aria-busy={starting}
          onClick={() => start(async () => setStarted(await startSetup()))}>
          {starting ? "Preparing…" : "Set up authenticator app"}
        </button>
      </div>
    )
  }

  return (
    <form action={action} className="stack" noValidate>
      <Err s={state.error} />
      <input type="hidden" name="factor" value={setup.factorId} />
      <div style={{ justifySelf: "center", background: "#fff", padding: 12, borderRadius: 12, lineHeight: 0 }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a one-off data: QR from Supabase */}
        <img src={setup.qr} alt="QR code to scan with your authenticator app" width={184} height={184} />
      </div>
      <details className="small">
        <summary>Can&rsquo;t scan? Enter this key instead</summary>
        <p style={{ marginTop: 8 }}><code style={{ wordBreak: "break-all", userSelect: "all" }}>{setup.secret}</code></p>
      </details>
      <CodeField autoFocus />
      <SubmitButton block pendingText="Checking…">Turn on and continue</SubmitButton>
    </form>
  )
}
