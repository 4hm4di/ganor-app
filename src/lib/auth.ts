import "server-only"

export const PROVIDERS = [
  { id: "google", label: "Google", icon: "google" },
  { id: "azure", label: "Microsoft", icon: "microsoft" },
  { id: "apple", label: "Apple", icon: "apple" },
] as const
export type ProviderId = (typeof PROVIDERS)[number]["id"]

// Which sign-in providers are switched on in Supabase (Authentication > Providers).
// Buttons only show for providers that are enabled, so a half-set-up provider never shows a broken button.
export async function enabledProviders(): Promise<ProviderId[]> {
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY! },
      next: { revalidate: 300 },
    })
    if (!res.ok) return []
    const s = (await res.json()) as { external?: Record<string, boolean> }
    return PROVIDERS.filter((p) => s.external?.[p.id]).map((p) => p.id)
  } catch {
    return []
  }
}

export { siteOrigin } from "./requestInfo"
export { safeNext } from "./safe-next"

export const PASSWORD_MIN = 8
