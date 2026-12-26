// Turns the PDF fonts into code: node tools/pdf-fonts.mjs (only needed when a font in src/lib/pdf-fonts changes)
import { readFileSync, writeFileSync } from "node:fs"
const fonts = { interRegular: "Inter-Regular", interSemiBold: "Inter-SemiBold", soraExtraBold: "GanorSora-ExtraBold" }
const lines = Object.entries(fonts).map(([name, file]) => `export const ${name} = "${readFileSync(`src/lib/pdf-fonts/${file}.ttf`).toString("base64")}"`)
writeFileSync("src/lib/pdfFonts.generated.ts", `// Made by tools/pdf-fonts.mjs. Don't edit.\n${lines.join("\n")}\n`)
