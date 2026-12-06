"use client"

import Link from "next/link"
import { DP_NAME_KEY } from "@/lib/dp"
import { Icon } from "./Icon"

// "Get your DP" call to action. Carries the guest's name to the DP page for this tab only (sessionStorage), never in the URL.
export function GetDpLink({ href, name, sub = "Post an “I’ll be there” picture with the event design." }: { href: string; name?: string; sub?: string }) {
  return (
    <Link href={href} className="dpcta" onClick={() => { if (name) try { sessionStorage.setItem(DP_NAME_KEY, name) } catch { /* private mode */ } }}>
      <span className="dpcta__icon" aria-hidden="true"><Icon name="image" size={22} /></span>
      <span className="dpcta__text"><b>Get your DP</b><small>{sub}</small></span>
      <span className="dpcta__go" aria-hidden="true"><Icon name="arrow-right" size={18} /></span>
    </Link>
  )
}
