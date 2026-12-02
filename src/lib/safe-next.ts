// Where to send someone after sign-in. Only a path on this site is allowed.
// Browsers read "\" as "/" and drop tabs and line breaks from addresses, so "/\evil.com" and
// "/<tab>/evil.com" would leave the site; those are refused, and the path is resolved against a
// placeholder origin to make sure it stays on it.
const BASE = "https://ganor.invalid"
const UNSAFE = /[\\\u0000-\u001f\u007f]/

export function safeNext(next: unknown, fallback = "/dashboard") {
  const n = typeof next === "string" ? next : ""
  if (!n.startsWith("/") || n.startsWith("//") || UNSAFE.test(n)) return fallback
  try {
    const url = new URL(n, BASE)
    const path = url.pathname + url.search + url.hash
    // Dot segments can collapse into "//host" (e.g. "/../..//evil.com"), so check the result too.
    if (url.origin !== BASE || path.startsWith("//")) return fallback
    return path
  } catch {
    return fallback
  }
}
