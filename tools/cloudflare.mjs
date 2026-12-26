// Builds the app for Cloudflare Workers. Vercel builds don't use this file.
//   npm run cf:build      build only
//   npm run cf:deploy     build and publish (needs a signed-in Cloudflare account)
// Cloudflare's Next.js adapter doesn't officially support proxy.ts yet, only the older middleware.ts.
// The two are the same code under another name, so it's renamed for this build and put back after.
import { execSync } from "node:child_process"
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"

const TOOLS = "@opennextjs/cloudflare@1.21.2 wrangler@4.177.0"
const run = (cmd) => execSync(cmd, { stdio: "inherit" })
const PROXY = "src/proxy.ts", MIDDLEWARE = "src/middleware.ts", KEPT = "src/.proxy.kept", CONFIG = "open-next.config.ts"

if (!process.env.NEXT_PUBLIC_SUPABASE_URL && !existsSync(".env.local")) throw new Error("NEXT_PUBLIC_SUPABASE_URL is missing. Add it to the build settings first.")
if (!existsSync("node_modules/@opennextjs/cloudflare")) run(`npm install --no-save --no-audit --no-fund ${TOOLS}`)

const source = readFileSync(PROXY, "utf8"), named = "export async function proxy("
if (source.split(named).length !== 2) throw new Error("proxy.ts changed shape: update tools/cloudflare.mjs")
renameSync(PROXY, KEPT)
try {
  writeFileSync(MIDDLEWARE, source.replace(named, "export async function middleware("))
  writeFileSync(CONFIG, 'import { defineCloudflareConfig } from "@opennextjs/cloudflare"\nexport default defineCloudflareConfig()\n')
  run("npx opennextjs-cloudflare build")
} finally {
  rmSync(MIDDLEWARE, { force: true })
  rmSync(CONFIG, { force: true })
  renameSync(KEPT, PROXY)
}

// Files are sent straight from Cloudflare's storage, without passing the app, so their security headers go here.
// Same values as next.config.ts and FILE_CSP in src/lib/csp.ts.
writeFileSync(".open-next/assets/_headers", `/*
  Content-Security-Policy: default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Cross-Origin-Opener-Policy: same-origin
  X-Robots-Tag: noai, noimageai
/_next/static/*
  Cache-Control: public, max-age=31536000, immutable
`)
if (process.argv.includes("--deploy")) run("npx opennextjs-cloudflare deploy")
