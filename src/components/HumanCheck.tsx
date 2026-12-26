"use client"

import { useEffect, useRef } from "react"
import { TURNSTILE_ACTION, TURNSTILE_SITE_KEY } from "@/lib/turnstile"

type Turnstile = {
  render(el: HTMLElement, o: Record<string, unknown>): string
  reset(id: string): void
  remove(id: string): void
}
const api = () => (window as unknown as { turnstile?: Turnstile }).turnstile

let loading: Promise<Turnstile | null> | undefined
function load() {
  loading ??= new Promise((done) => {
    const s = document.createElement("script")
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
    s.async = true
    s.onload = () => done(api() ?? null)
    s.onerror = () => { loading = undefined; s.remove(); done(null) }
    document.head.appendChild(s)
  })
  return loading
}

// The answer to send with the form. If the check is still running, wait for it briefly; if it failed, don't wait.
export type HumanAnswer = { current: string }
const FAILED = "failed"
export async function waitForAnswer(answer: HumanAnswer) {
  for (const end = Date.now() + 4_000; !answer.current && Date.now() < end;) await new Promise((r) => setTimeout(r, 100))
  const token = answer.current === FAILED ? "" : answer.current
  answer.current = "" // each answer works once
  return token
}

// Cloudflare's bot check, in invisible mode: guests see nothing and never have anything to tick.
// It loads when the form comes near the screen, and runs again after each try (`round` changes).
export function HumanCheck({ answerRef, round }: { answerRef: HumanAnswer; round: unknown }) {
  const box = useRef<HTMLDivElement>(null)
  const id = useRef<string | null>(null)
  const first = useRef(true)

  useEffect(() => {
    const el = box.current
    if (!el) return
    let gone = false
    const start = async () => {
      const t = await load()
      if (gone || id.current) return
      if (!t) { answerRef.current = FAILED; return } // blocked on this phone: don't make them wait
      id.current = t.render(el, {
        sitekey: TURNSTILE_SITE_KEY,
        action: TURNSTILE_ACTION,
        "response-field": false,
        callback: (token: string) => { answerRef.current = token },
        "expired-callback": () => { answerRef.current = "" },
        "error-callback": () => { answerRef.current = FAILED; return true },
      })
    }
    const seen = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { seen.disconnect(); void start() } }, { rootMargin: "600px" })
    seen.observe(el)
    return () => {
      gone = true
      seen.disconnect()
      if (id.current) api()?.remove(id.current)
      id.current = null
      answerRef.current = ""
    }
  }, [answerRef])

  useEffect(() => {
    if (first.current) { first.current = false; return }
    if (id.current) api()?.reset(id.current)
  }, [round])

  return <div ref={box} aria-hidden="true" />
}
