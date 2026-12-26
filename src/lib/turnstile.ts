// Cloudflare Turnstile: the bot check on the RSVP form. It runs in invisible mode, so guests never see it.
// A guest it can't vouch for still gets in, only at a slower pace (see rsvp.ts). The site key is public;
// the secret (TURNSTILE_SECRET_KEY) lives only in Cloudflare, and the check is enforced once it's there.
export const TURNSTILE_SITE_KEY = "0x4AAAAAAHCek-2RNGQ6xWFt"
export const TURNSTILE_HOST = "app.ganor.ng"
export const TURNSTILE_ACTION = "rsvp"
export const TURNSTILE_FIELD = "cf-turnstile-response"
