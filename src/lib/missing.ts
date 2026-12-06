// Set by the proxy on event, ticket and host-event links, so the not-found page can say what
// was missing ("event", "ticket") instead of one generic line for everything.
export const MISSING_HEADER = "x-ganor-missing"
export type MissingKind = "event" | "ticket" | "host-event" | "dp" | ""
