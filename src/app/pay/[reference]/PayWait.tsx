"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Loader } from "@/components/Loader"

// Checks again every few seconds, more slowly as time goes on, for about 10 minutes.
export function PayWait() {
  const router = useRouter()
  const [n, setN] = useState(0)
  useEffect(() => {
    if (n >= 40) return
    const t = setTimeout(() => { router.refresh(); setN(n + 1) }, n < 10 ? 5_000 : 18_000)
    return () => clearTimeout(t)
  }, [n, router])
  return n < 40
    ? <div className="paywait" role="status"><Loader size={28} /><span>Waiting for your bank…</span></div>
    : <button type="button" className="btn btn--primary btn--sm btn--plain" style={{ justifySelf: "start" }} onClick={() => setN(0)}>Check again</button>
}
