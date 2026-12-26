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

// The answer to send with the form, or a short wait for it if the check is still running.
export type HumanAnswer = { current: string }
export async function waitForAnswer(answer: HumanAnswer) {
  // When Cloudflare is showing its box, the guest has to tick it: say so now rather than after a long wait.
  const asks = () => !!document.querySelector(".humancheck[data-asks]")
  for (let end = Date.now() + 12_000; !answer.current && Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 150))
    if (asks()) end = Math.min(end, Date.now() + 1_500)
  }
  const token = answer.current
  answer.current = "" // each answer works once
  return token
}

// Cloudflare's bot check. It takes no space and shows nothing unless Cloudflare wants the guest to tick a box.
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
      if (gone || !t || id.current) return
      id.current = t.render(el, {
        sitekey: TURNSTILE_SITE_KEY,
        action: TURNSTILE_ACTION,
        appearance: "interaction-only",
        size: "flexible",
        theme: document.documentElement.classList.contains("theme-dark") ? "dark" : "light",
        "response-field": false,
        "before-interactive-callback": () => { el.classList.add("is-on"); el.dataset.asks = "" },
        "after-interactive-callback": () => { delete el.dataset.asks },
        callback: (token: string) => { answerRef.current = token },
        "expired-callback": () => { answerRef.current = "" },
        "error-callback": () => { answerRef.current = "" },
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

  return <div ref={box} className="humancheck" />
}
