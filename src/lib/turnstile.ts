// Cloudflare Turnstile: the bot check on the RSVP form. Most guests never see it. The site key is public;
// the secret (TURNSTILE_SECRET_KEY) lives only in Cloudflare, and the check is enforced once it's there.
export const TURNSTILE_SITE_KEY = "0x4AAAAAAHCek-2RNGQ6xWFt"
export const TURNSTILE_HOST = "app.ganor.ng"
export const TURNSTILE_ACTION = "rsvp"
export const TURNSTILE_FIELD = "cf-turnstile-response"
