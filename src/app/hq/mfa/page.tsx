import type { Metadata } from "next"
import { notFound, redirect } from "next/navigation"
import { getHq } from "@/lib/hq"
import { SignOutButton } from "@/components/SignOutButton"
import { SetupForm, VerifyForm } from "./MfaForms"

export const metadata: Metadata = { title: { absolute: "Ganor" }, robots: { index: false, follow: false } }

// HQ two-step sign-in: after the password, a code from an authenticator app.
// Staff without an app set one up here once; HQ rights switch on only after the code.
export default async function HqMfa() {
  const { me } = await getHq()
  if (!me) notFound()
  if (me.mfa === "ok") redirect("/hq")
  const setup = me.mfa !== "verify"
  return (
    <div className="wrap--narrow" style={{ maxWidth: 440, paddingTop: "clamp(32px, 8vw, 72px)" }}>
      <div className="card stack">
        <h1 style={{ font: "800 28px/1.1 var(--ganor-font-display)" }}>{setup ? "Set up two-step sign-in" : "Enter your code"}</h1>
        <p className="small muted">
          {setup
            ? "Ganor HQ needs a code from an authenticator app as well as your password. You set it up once; after that, each sign-in asks for the code."
            : "Open your authenticator app and enter the code for Ganor HQ."}
        </p>
        {setup ? <SetupForm /> : <VerifyForm />}
        {!setup && <p className="small muted">Lost your phone? Ask your HQ owner to reset your two-step sign-in.</p>}
        <SignOutButton action="/auth/signout?to=hq" className="btn btn--ghost btn--sm btn--plain" icon={false} label="Sign out" />
      </div>
    </div>
  )
}
