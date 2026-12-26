"use client"

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { Icon } from "@/components/Icon"
import { SocialIcon } from "@/components/SocialIcon"
import { toast } from "@/lib/toast"
import type { TicketPicture } from "@/lib/ticketPicture"

type Extra = { href: string; label: string; icon: string }

const noop = () => () => {}
// Phones that can hand a picture to WhatsApp. Computers open WhatsApp with the message instead.
const canSendPicture = () => {
  try {
    return matchMedia("(pointer: coarse)").matches && typeof navigator.canShare === "function" && navigator.canShare({ files: [new File(["x"], "ticket.png", { type: "image/png" })] })
  } catch { return false }
}

async function draw(tickets: TicketPicture[]) {
  const { ticketImage, ticketFileName } = await import("@/lib/ticket-canvas")
  const files: File[] = []
  for (const t of tickets) files.push(new File([await ticketImage(t)], ticketFileName(t), { type: "image/png" }))
  return files
}

// Buttons for getting a private ticket somewhere safe: WhatsApp, copy, open, plus any extras (calendar, directions).
// With `pictures`, WhatsApp gets the ticket itself as an image (event details and QR code) with the message under it.
// Without them, or where a phone can't share images, it opens a chat (the guest's number when given) with the message.
// One even group: WhatsApp full width, the rest in equal columns that follow the space available.
export function TicketLinkActions({ link, phone, message, pictures, whatsappLabel = "Save to my WhatsApp", showOpen = true, extras = [] }: { link: string; phone?: string; message: string; pictures?: TicketPicture[]; whatsappLabel?: string; showOpen?: boolean; extras?: Extra[] }) {
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const sendsPicture = useSyncExternalStore(noop, canSendPicture, () => false) && !!pictures?.length
  const wa = `https://wa.me/${(phone ?? "").replace(/\D/g, "")}?text=${encodeURIComponent(message)}`

  // Drawn ahead of the tap: iPhones only open the share sheet straight after a touch.
  const made = useRef<{ key: string; files: Promise<File[]> } | null>(null)
  const key = JSON.stringify(pictures ?? [])
  const files = useCallback(() => {
    if (made.current?.key !== key) {
      const f = draw(JSON.parse(key) as TicketPicture[])
      f.catch(() => { made.current = null }) // try again on the next tap
      made.current = { key, files: f }
    }
    return made.current!.files
  }, [key])
  useEffect(() => {
    if (!sendsPicture) return
    const t = setTimeout(() => { files().catch(() => {}) }, 400)
    return () => clearTimeout(t)
  }, [sendsPicture, files])

  async function send(e: React.MouseEvent) {
    if (!sendsPicture) return // the plain WhatsApp link opens
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      await navigator.share({ files: await files(), text: message })
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) window.location.href = wa // fall back to the message
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (busy) return
    setBusy(true)
    try {
      for (const f of await files()) {
        const url = URL.createObjectURL(f)
        const a = document.createElement("a")
        a.href = url
        a.download = f.name
        document.body.append(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 10_000)
      }
      toast(pictures!.length > 1 ? "Your tickets are saved as pictures." : "Your ticket is saved as a picture.")
    } catch {
      toast("Couldn't make the picture. Take a screenshot instead, or try again later.", "error")
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); toast("Ticket link copied. Keep it private."); setTimeout(() => setCopied(false), 1800) } catch { toast("Couldn't copy. Press and hold the link to copy it.", "error") }
  }
  const count = 2 + (pictures?.length ? 1 : 0) + (showOpen ? 1 : 0) + extras.length
  return (
    <div className="tlinks-box">
      <div className="tlinks" data-n={count}>
        <a className="btn btn--sm tlinks__wa" href={wa} target="_blank" rel="noopener noreferrer" onClick={send} aria-busy={busy}><SocialIcon name="whatsapp" size={18} /><span>{whatsappLabel}</span></a>
        {!!pictures?.length && <button type="button" className="btn btn--outline btn--sm" onClick={save}><Icon name="image" size={18} /><span>Save picture</span></button>}
        <button type="button" className="btn btn--outline btn--sm" onClick={copy} aria-live="polite"><Icon name={copied ? "check-circle" : "doc"} size={18} /><span>{copied ? "Copied" : "Copy link"}</span></button>
        {showOpen && <a className="btn btn--outline btn--sm" href={link} target="_blank" rel="noopener noreferrer"><Icon name="ticket" size={18} /><span>Open ticket</span></a>}
        {extras.map((x) => (
          <a key={x.label} className="btn btn--outline btn--sm" href={x.href} target="_blank" rel="noopener noreferrer"><Icon name={x.icon} size={18} /><span>{x.label}</span></a>
        ))}
      </div>
    </div>
  )
}
