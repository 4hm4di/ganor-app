// Copies the icons used on ticket pictures out of the icon set, as plain shapes: node tools/ticket-icons.mjs
// (only needed when public/icons/sprite.svg changes, or a name is added below).
import { readFileSync, writeFileSync } from "node:fs"
const names = ["calendar", "clock", "location", "user", "users", "ticket", "receipt", "venue", "group", "map", "chair"]
const sprite = readFileSync("public/icons/sprite.svg", "utf8")
const lines = names.map((n) => {
  const body = sprite.match(new RegExp(`<symbol id="i-${n}"[^>]*>(.*?)</symbol>`, "s"))?.[1]
  if (!body) throw new Error(`No icon called ${n}`)
  const shapes = [...body.matchAll(/<path d="([^"]*)"([^>]*)>/g)].map(([, d, rest]) => ({ d, ...(rest.includes('opacity="0.5"') ? { dim: true } : {}) }))
  return `  ${n}: ${JSON.stringify(shapes)},`
})
writeFileSync("src/lib/ticketIcons.generated.ts", `// Made by tools/ticket-icons.mjs. Don't edit. 24 x 24 outlines, 1.5 thick; \`dim\` ones are drawn at half strength.\nexport const TICKET_ICONS = {\n${lines.join("\n")}\n} satisfies Record<string, { d: string; dim?: boolean }[]>\nexport type TicketIcon = keyof typeof TICKET_ICONS\n`)
