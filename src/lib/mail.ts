import "server-only"
import { HOST_WELCOME_HTML, HOST_WELCOME_SUBJECT, HOST_WELCOME_TEXT } from "./emails/host-welcome"

// Transactional email through Brevo's API. Quietly does nothing until BREVO_API_KEY is set as a Cloudflare secret,
// so RSVPs never fail because of email. The sender must be a verified Brevo sender.

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

export const emailEnabled = () => Boolean(process.env.BREVO_API_KEY)

export async function sendTicketEmail(m: { to: string; name: string; event: string; when: string; venue: string; ticket: string; code: string; link: string; paid?: string; count?: number }) {
  const key = process.env.BREVO_API_KEY
  if (!key) return false
  const first = m.name.split(/\s+/)[0] || "there"
  const many = (m.count ?? 1) > 1
  const got = m.paid ? `we got your ${m.paid} payment` : "you\u2019re on the list"
  const html = `<!doctype html><html><body style="margin:0;background:#F6F5FB;font-family:Arial,Helvetica,sans-serif;color:#15132A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:16px;border:1px solid #E7E5F0">
<tr><td style="padding:28px 28px 8px"><p style="margin:0;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#6B6880">Your ticket</p>
<h1 style="margin:8px 0 4px;font-size:22px;line-height:28px">${esc(m.event)}</h1>
<p style="margin:0;color:#6B6880;font-size:15px">${esc(m.when)}<br>${esc(m.venue)}</p></td></tr>
<tr><td style="padding:16px 28px"><p style="margin:0 0 12px;font-size:15px">Hi ${esc(first)}, ${esc(got)} (${esc(m.ticket)}). Open your ${many ? "tickets and show each QR code" : "ticket and show the QR code"} at the gate.</p>
<a href="${esc(m.link)}" style="display:inline-block;background:#15132A;color:#fff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:999px">Open my ${many ? "tickets" : "ticket"}</a>
<p style="margin:16px 0 0;font-size:13px;color:#6B6880">Ticket ${many ? "codes" : "code"}: <b style="font-family:monospace;letter-spacing:.1em;color:#15132A">${esc(m.code)}</b><br>Keep this email. Anyone with the link can open your ticket.</p></td></tr>
<tr><td style="padding:12px 28px 24px;font-size:12px;color:#8A879C">Sent by Ganor for the event host. Questions? Reply to this email.</td></tr>
</table></td></tr></table></body></html>`
  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { name: "Ganor", email: process.env.BREVO_SENDER ?? "support@ganor.ng" },
        to: [{ email: m.to, name: m.name }],
        replyTo: { email: "support@ganor.ng" },
        subject: `Your ticket: ${m.event}`,
        htmlContent: html,
        textContent: `Hi ${first}, ${got}. ${m.ticket} for ${m.event} (${m.when}, ${m.venue}).\nOpen your ticket: ${m.link}\nTicket code: ${m.code}`,
        tags: ["ticket"],
      }),
      signal: AbortSignal.timeout(5000),
    })
    return res.ok
  } catch {
    return false
  }
}

// The host marked a paid order as refunded: tell the guest, so nobody is marked refunded without hearing about it.
export async function sendRefundEmail(m: { to: string; name: string; event: string; amount: string; cancelled: boolean }) {
  const key = process.env.BREVO_API_KEY
  if (!key) return false
  const first = m.name.split(/\s+/)[0] || "there"
  const lines = [`The host of ${m.event} has marked your ticket as refunded, so it no longer works. Your refund is ${m.amount}: ${m.cancelled ? "everything you paid" : "the ticket price"}.`, "The host sends the money back to you directly. If it hasn't arrived in 3 working days, reply to this email and we'll look into it."]
  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { name: "Ganor", email: process.env.BREVO_SENDER ?? "support@ganor.ng" },
        to: [{ email: m.to, name: m.name || first }],
        replyTo: { email: "support@ganor.ng" },
        subject: `Refund: ${m.event}`,
        htmlContent: `<!doctype html><html><body style="margin:0;background:#F6F5FB;font-family:Arial,Helvetica,sans-serif;color:#15132A"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 14px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:16px;border:1px solid #E7E5F0"><tr><td style="padding:28px;font-size:15px;line-height:22px"><h1 style="margin:0 0 12px;font-size:22px;line-height:28px">Your refund</h1><p style="margin:0 0 12px">Hi ${esc(first)},</p>${lines.map((l) => `<p style="margin:0 0 12px">${esc(l)}</p>`).join("")}<p style="margin:0;font-size:12px;color:#8A879C">Sent by Ganor for the event host.</p></td></tr></table></td></tr></table></body></html>`,
        textContent: [`Hi ${first},`, ...lines].join("\n\n"),
        tags: ["refund"],
      }),
      signal: AbortSignal.timeout(5000),
    })
    return res.ok
  } catch {
    return false
  }
}

const fillTags = (t: string, v: Record<string, string>, escape: boolean) =>
  t.replace(/\{\{(\w+)\}\}/g, (m, k: string) => (k in v ? (escape ? esc(v[k]) : v[k]) : m))

// Welcome email for a new host (design: tools/emails.py in the site repo). Sent once, see claim_host_welcome.
export async function sendHostWelcome(m: { to: string; name: string }) {
  const key = process.env.BREVO_API_KEY
  if (!key) return false
  const first = m.name.trim().split(/\s+/)[0] || "there"
  const vars = { first_name: first, dashboard_url: "https://app.ganor.ng/dashboard", new_event_url: "https://app.ganor.ng/dashboard/events/new" }
  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { name: "Ganor", email: process.env.BREVO_SENDER ?? "support@ganor.ng" },
        to: [{ email: m.to, name: m.name || first }],
        replyTo: { email: "support@ganor.ng" },
        subject: HOST_WELCOME_SUBJECT,
        htmlContent: fillTags(HOST_WELCOME_HTML, vars, true),
        textContent: fillTags(HOST_WELCOME_TEXT, vars, false),
        tags: ["host-welcome"],
      }),
      signal: AbortSignal.timeout(8000),
    })
    return res.ok
  } catch {
    return false
  }
}
