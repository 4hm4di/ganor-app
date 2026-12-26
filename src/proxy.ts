import { createServerClient } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"
import { ACTIVE_COOKIE, IDLE_MINUTES, sessionOnly } from "@/lib/session"
import { isAiBot } from "@/lib/bots"
import { AREA_HEADER, HQ_COOKIE, activeCookieFor, areaFor, cookieOptionsFor } from "@/lib/supabase/area"
import { MISSING_HEADER } from "@/lib/missing"
import { remember } from "@/lib/shortMemory"
import { FILE_CSP, NONCE_HEADER, newNonce, pageCsp } from "@/lib/csp"

const LIVE_COOKIE = "ganor_live"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const missingKind = (path: string) =>
  /^\/e\/[^/]+\/?$/.test(path) ? "event" : /^\/e\/[^/]+\/dp\/?$/.test(path) ? "dp" : /^\/t\/[^/]+\/?$/.test(path) ? "ticket" : /^\/dashboard\/events\/[^/]+\/?$/.test(path) ? "host-event" : ""
const OLD_HOST = "ganor-app.vercel.app"
const APP_ORIGIN = "https://app.ganor.ng"
const HQ_MFA_PATH = "/hq/mfa"

// Refreshes the Supabase session cookie on each request and keeps signed-out visitors
// out of the dashboard. Real access control is in the database (Row Level Security).
export async function proxy(request: NextRequest) {
  // The old address moves to app.ganor.ng permanently (path and query kept). Preview builds stay as they are.
  if (request.headers.get("host") === OLD_HOST) {
    const url = new URL(request.nextUrl.pathname + request.nextUrl.search, APP_ORIGIN)
    return NextResponse.redirect(url, 308)
  }
  // AI crawlers and bulk scrapers that identify themselves get nothing.
  if (isAiBot(request.headers.get("user-agent"))) return new NextResponse("Not available.", { status: 403, headers: { "Content-Security-Policy": FILE_CSP, "X-Robots-Tag": "noai, noimageai" } })

  // A fresh script nonce for this page. Next.js reads it from the request's CSP header and puts
  // it on its own scripts; the browser gets the same policy on the response.
  const nonce = newNonce()
  const csp = pageCsp(nonce)
  request.headers.set(NONCE_HEADER, nonce)
  request.headers.set("content-security-policy", csp)
  const withCsp = (res: NextResponse) => {
    res.headers.set("Content-Security-Policy", csp)
    return res
  }
  if (request.nextUrl.pathname === "/") return withCsp(NextResponse.next({ request }))

  // Host and HQ sign-ins live in separate cookies; tell the page which one this request uses.
  const area = areaFor(request.nextUrl.pathname, request.nextUrl.searchParams)
  request.headers.set(AREA_HEADER, area)
  const kind = missingKind(request.nextUrl.pathname)
  if (kind) request.headers.set(MISSING_HEADER, kind)
  const ACTIVE = activeCookieFor(ACTIVE_COOKIE, area)
  const hadHqSession = area === "hq" && request.cookies.getAll().some((c) => c.name.startsWith(HQ_COOKIE))

  let response = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookieOptions: cookieOptionsFor(area),
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, sessionOnly(options)))
          Object.entries(headers ?? {}).forEach(([key, value]) => response.headers.set(key, value))
        },
      },
    },
  )

  const { data } = await supabase.auth.getClaims()
  let signedIn = Boolean(data?.claims?.sub)
  const path = request.nextUrl.pathname

  if (signedIn) {
    // Idle timeout. A just-completed sign-in (within 5 minutes) counts as activity.
    const amr = (data?.claims?.amr as { timestamp?: number }[] | undefined) ?? []
    const signedInAt = Math.max(0, ...amr.map((a) => a.timestamp ?? 0)) * 1000
    const fresh = Date.now() - signedInAt < 5 * 60_000
    if (!request.cookies.get(ACTIVE) && !fresh) {
      await supabase.auth.signOut({ scope: "local" })
      signedIn = false
      if (path.startsWith("/dashboard")) {
        const url = request.nextUrl.clone()
        url.pathname = "/login"
        url.search = `?expired=1&next=${encodeURIComponent(path)}`
        const redirect = NextResponse.redirect(url)
        response.cookies.getAll().forEach((c) => redirect.cookies.set(c))
        return redirect
      }
      return withCsp(response)
    }
    response.cookies.set(ACTIVE, "1", { httpOnly: true, sameSite: "lax", secure: request.nextUrl.protocol === "https:", path: "/", maxAge: IDLE_MINUTES * 60 })
  }

  // One active device per host account: signing in elsewhere ends this session. Checked at most
  // every 20 seconds per browser (cached in a short cookie) to keep the dashboard fast.
  const hqOnly = Boolean((data?.claims?.app_metadata as { hq?: boolean } | undefined)?.hq)
  const sid = String(data?.claims?.session_id ?? "")
  if (signedIn && !hqOnly && sid && path.startsWith("/dashboard") && request.cookies.get(LIVE_COOKIE)?.value !== sid) {
    const { data: alive, error } = await supabase.rpc("session_active")
    if (!error && alive === false) {
      await supabase.auth.signOut({ scope: "local" })
      const url = request.nextUrl.clone()
      url.pathname = "/login"
      url.search = "?elsewhere=1"
      const redirect = NextResponse.redirect(url)
      response.cookies.getAll().forEach((c) => redirect.cookies.set(c))
      redirect.cookies.delete(LIVE_COOKIE)
      return redirect
    }
    response.cookies.set(LIVE_COOKIE, sid, { httpOnly: true, sameSite: "lax", secure: request.nextUrl.protocol === "https:", path: "/", maxAge: 20 })
  }

  // HQ-only logins (created in HQ, no host account) belong in HQ, not the host dashboard.
  if (signedIn && path.startsWith("/dashboard") && (data?.claims?.app_metadata as { hq?: boolean } | undefined)?.hq) {
    const url = request.nextUrl.clone()
    url.pathname = "/hq"
    url.search = ""
    return NextResponse.redirect(url)
  }

  // /hq never redirects strangers to sign-in, so its address isn't revealed: they get a 404 page.
  // A browser that had an HQ session (it expired or timed out) goes back to the staff sign-in instead.
  if (!signedIn && hadHqSession && area === "hq" && request.nextUrl.pathname.startsWith("/hq") && request.nextUrl.pathname !== "/hq/login") {
    const url = request.nextUrl.clone()
    url.pathname = "/hq/login"
    url.search = "?expired=1"
    const redirect = NextResponse.redirect(url)
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c))
    return redirect
  }

  // HQ needs two-step sign-in. Only staff hold an HQ session, and one that hasn't passed the
  // authenticator code (aal1) can reach nothing but the code screen. The database checks the same.
  if (signedIn && area === "hq" && path.startsWith("/hq") && path !== "/hq/login" && path !== HQ_MFA_PATH && data?.claims?.aal !== "aal2") {
    const url = request.nextUrl.clone()
    url.pathname = HQ_MFA_PATH
    url.search = ""
    const redirect = NextResponse.redirect(url)
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c))
    return redirect
  }

  if (!signedIn && path.startsWith("/dashboard")) {
    const url = request.nextUrl.clone()
    url.pathname = "/login"
    url.search = `?next=${encodeURIComponent(path)}`
    return NextResponse.redirect(url)
  }

  // A missing event, ticket or host event answers 404 here, before the page starts streaming
  // (a streamed page can only answer 200). One indexed yes/no lookup, under the same access rules
  // as the page; if the lookup itself fails, the page decides as before.
  if (kind && await isMissing(supabase, kind, path, signedIn)) {
    const gone = NextResponse.rewrite(new URL("/__missing", request.url), { request })
    response.cookies.getAll().forEach((c) => gone.cookies.set(c))
    return withCsp(gone)
  }

  return withCsp(response)
}

async function isMissing(supabase: ReturnType<typeof createServerClient>, kind: string, path: string, signedIn: boolean) {
  const key = decodeURIComponent(path.replace(/\/$/, "").split("/").pop() ?? "")
  if (kind === "event") {
    const look = async () => {
      const { data, error } = await supabase.from("events").select("id").eq("slug", key).setHeader("x-ganor-event", key).maybeSingle()
      return error || data ? true : null
    }
    // Signed-out guests share the answer for a few seconds (a missing event is never kept).
    return !(await (signedIn ? look() : remember(`event-exists:${key}`, look)))
  }
  if (kind === "ticket") {
    if (!/^[0-9a-f]{32}$/.test(key)) return true
    const { data, error } = await supabase.rpc("ticket_link_exists", { p_token: key })
    return !error && data === false
  }
  if (kind === "host-event" && key !== "new") {
    if (!UUID.test(key)) return true
    const { data, error } = await supabase.from("events").select("id").eq("id", key).maybeSingle()
    return !error && !data
  }
  return false
}

export const config = {
  // Skip static files (anything with an extension, plus the landing page assets). The homepage only gets the bot check.
  matcher: ["/", "/((?!_next/static|_next/image|assets/|brand/|icons/|img/|social/|$|.*\\.[a-z0-9]+$).+)"],
}
