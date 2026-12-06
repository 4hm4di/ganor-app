"use client"

import { useCallback, useEffect, useRef, useState } from "react"

// Six one-digit boxes for an authenticator code. Typing moves along, Backspace moves back,
// pasting (or a password manager filling the first box) spreads the digits across.
// When the person comes back from their authenticator app with a code copied, the code is
// picked up from the clipboard if the browser allows it (Chrome after the first "Paste code",
// Safari shows its own Paste prompt when a box is tapped). Six digits submit the form.
const LEN = 6
const digitsOf = (s: string) => s.replace(/\D/g, "").slice(0, LEN)

// After a wrong code the parent gives it a new `key`, so the boxes start empty with the first one focused.
export function CodeBoxes({ name = "code", error, autoFocus, autoSubmit = true }: { name?: string; error?: string; autoFocus?: boolean; autoSubmit?: boolean }) {
  const [vals, setVals] = useState<string[]>(() => Array(LEN).fill(""))
  const [note, setNote] = useState("")
  const boxes = useRef<(HTMLInputElement | null)[]>([])
  const hidden = useRef<HTMLInputElement>(null)
  const submitted = useRef("")
  const code = vals.join("")

  const focusAt = (i: number) => {
    const el = boxes.current[Math.max(0, Math.min(LEN - 1, i))]
    el?.focus()
    el?.select()
  }

  // Put digits in from box `from` onwards.
  const fill = useCallback((raw: string, from = 0) => {
    const d = digitsOf(raw)
    if (!d) return false
    setVals((prev) => {
      const next = [...prev]
      for (let k = 0; k < d.length && from + k < LEN; k++) next[from + k] = d[k]
      return next
    })
    requestAnimationFrame(() => focusAt(Math.min(LEN - 1, from + d.length)))
    return true
  }, [])

  // A full code from the clipboard, if the browser lets us read it.
  const fromClipboard = useCallback(async (quiet: boolean) => {
    try {
      const text = (await navigator.clipboard?.readText?.()) ?? ""
      const d = digitsOf(text)
      if (d.length === LEN) {
        fill(d)
        setNote("Code pasted from your clipboard.")
        return true
      }
      if (!quiet) setNote("Copy the 6-digit code in your authenticator app first.")
    } catch {
      if (!quiet) setNote("Your browser didn't allow pasting. Long-press a box and choose Paste.")
    }
    return false
  }, [fill])

  // Coming back to this tab from the authenticator app: pick up a copied code without a prompt.
  useEffect(() => {
    const check = async () => {
      if (document.hidden || code.length > 0) return
      try {
        const perm = await navigator.permissions?.query({ name: "clipboard-read" as PermissionName })
        if (perm?.state !== "granted") return
      } catch {
        return
      }
      void fromClipboard(true)
    }
    window.addEventListener("focus", check)
    document.addEventListener("visibilitychange", check)
    return () => {
      window.removeEventListener("focus", check)
      document.removeEventListener("visibilitychange", check)
    }
  }, [code.length, fromClipboard])

  // Six digits in: send it (once per code).
  useEffect(() => {
    if (!autoSubmit || code.length !== LEN || submitted.current === code) return
    submitted.current = code
    hidden.current?.form?.requestSubmit()
  }, [code, autoSubmit])

  const onChange = (i: number, v: string) => {
    const d = digitsOf(v)
    if (d.length > 1) { fill(d, d.length === LEN ? 0 : i); return } // autofill or a paste that skipped onPaste
    setVals((prev) => { const next = [...prev]; next[i] = d; return next })
    if (d) focusAt(i + 1)
  }

  const onKeyDown = (i: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      if (vals[i]) { setVals((p) => { const n = [...p]; n[i] = ""; return n }); e.preventDefault(); return }
      e.preventDefault()
      setVals((p) => { const n = [...p]; if (i > 0) n[i - 1] = ""; return n })
      focusAt(i - 1)
    } else if (e.key === "ArrowLeft") { e.preventDefault(); focusAt(i - 1) }
    else if (e.key === "ArrowRight") { e.preventDefault(); focusAt(i + 1) }
    else if (e.key.length === 1 && /\d/.test(e.key) && vals[i]) {
      // Typing over a filled box replaces its digit.
      e.preventDefault()
      setVals((p) => { const n = [...p]; n[i] = e.key; return n })
      focusAt(i + 1)
    }
  }

  const onPaste = (i: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text")
    const d = digitsOf(text)
    if (!d) return
    e.preventDefault()
    fill(d, d.length === LEN ? 0 : i)
  }

  return (
    <div className="codebox">
      <input ref={hidden} type="hidden" name={name} value={code} />
      <div className={`codebox__row${error ? " is-invalid" : ""}`} role="group" aria-label="6-digit code" aria-describedby="codebox-hint">
        {vals.map((v, i) => (
          <input
            key={i}
            ref={(el) => { boxes.current[i] = el }}
            className="codebox__cell"
            value={v}
            onChange={(e) => onChange(i, e.target.value)}
            onKeyDown={(e) => onKeyDown(i, e)}
            onPaste={(e) => onPaste(i, e)}
            onFocus={(e) => e.target.select()}
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete={i === 0 ? "one-time-code" : "off"}
            autoFocus={autoFocus && i === 0}
            maxLength={i === 0 ? LEN : 1}
            aria-label={`Digit ${i + 1} of ${LEN}`}
            aria-invalid={error ? true : undefined}
            spellCheck={false}
          />
        ))}
      </div>
      <div className="codebox__foot">
        <span className="field__hint" id="codebox-hint" aria-live="polite">{note || "It changes every 30 seconds. Use the newest one."}</span>
        <button type="button" className="codebox__paste" onClick={() => void fromClipboard(false)}>Paste code</button>
      </div>
    </div>
  )
}
