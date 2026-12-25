// Pictures are made small in the browser before they are saved, so storage and guests' data last.
// PICK_MB is the biggest file someone can choose; *_KB is the most the saved picture may take.
// The storage buckets enforce their own limits too (1 MB for event images, 512 KB for logos).
export const PICK_MB = 10
export const BANNER_KB = 350
export const LOGO_KB = 120
export const DESIGN_KB = 700

const TYPES = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" } as Record<string, string>
export const extOf = (b: Blob) => TYPES[b.type] ?? "webp"

const encode = (c: HTMLCanvasElement, type: string, q: number) => new Promise<Blob | null>((r) => c.toBlob(r, type, q))

function seeThrough(c: HTMLCanvasElement) {
  const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data
  for (let i = 3; i < d.length; i += 4) if (d[i]! < 250) return true
  return false
}

// The best-looking version that fits: first a lower quality, then a smaller picture.
export async function shrink(source: HTMLCanvasElement, maxKB: number): Promise<{ blob: Blob; w: number; h: number }> {
  // Some browsers can't save WebP and quietly hand back a heavy PNG. Those use JPEG, or PNG when parts are see-through.
  const webp = (await encode(source, "image/webp", 0.8))?.type === "image/webp"
  const type = webp ? "image/webp" : seeThrough(source) ? "image/png" : "image/jpeg"
  for (const s of [1, 0.85, 0.7, 0.55, 0.4]) {
    let c = source
    if (s < 1) {
      c = document.createElement("canvas")
      c.width = Math.round(source.width * s); c.height = Math.round(source.height * s)
      const ctx = c.getContext("2d")!
      ctx.imageSmoothingQuality = "high"
      ctx.drawImage(source, 0, 0, c.width, c.height)
    }
    for (const q of type === "image/png" ? [1] : [0.86, 0.78, 0.7, 0.6]) {
      const blob = await encode(c, type, q)
      if (blob && blob.size <= maxKB * 1024) return { blob, w: c.width, h: c.height }
    }
  }
  throw new Error("We couldn't make that image small enough. Try a different one.")
}
