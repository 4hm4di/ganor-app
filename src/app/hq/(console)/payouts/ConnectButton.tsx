"use client"

import { useFormStatus } from "react-dom"
import { Loader } from "@/components/Loader"

// Sits in the same form as Verify/Reject but runs its own action.
export function ConnectButton({ action }: { action: (fd: FormData) => Promise<void> }) {
  const { pending, action: running } = useFormStatus()
  const mine = pending && running === action
  return <button type="submit" formAction={action} disabled={pending} className="btn btn--primary btn--xs btn--plain">{mine && <Loader size={18} />}<span>{mine ? "Connecting…" : "Connect to Paystack"}</span></button>
}
