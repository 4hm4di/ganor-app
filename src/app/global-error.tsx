"use client"

// Last-resort screen when the root layout itself fails. It can't use the app's styles,
// so it carries its own, and follows the phone's light or dark setting.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en-NG">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif", background: "Canvas", color: "CanvasText", colorScheme: "light dark" }}>
        <title>Something went wrong · Ganor</title>
        <main style={{ maxWidth: 420, padding: 24, textAlign: "center" }}>
          <p style={{ fontWeight: 800, fontSize: 22, margin: "0 0 8px" }}>Ganor</p>
          <h1 style={{ fontSize: 26, margin: "0 0 8px" }}>This page didn&rsquo;t load.</h1>
          <p style={{ opacity: 0.75, margin: "0 0 20px" }}>It&rsquo;s on our side, not yours. Try again, or try again later if it keeps happening.</p>
          <button type="button" onClick={() => retry()} style={{ font: "inherit", fontWeight: 700, padding: "12px 20px", borderRadius: 999, border: 0, background: "#3730B8", color: "#fff", cursor: "pointer", minHeight: 44 }}>Try again</button>
          <p style={{ marginTop: 16 }}><a href="https://ganor.ng" style={{ color: "inherit" }}>Ganor homepage</a></p>
        </main>
      </body>
    </html>
  )
}
