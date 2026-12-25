import "server-only"

// Downloads are sent in pieces: a file sent in one go is refused by the host above about 4.5 MB.
export function streamText(chunks: Iterable<string>) {
  const it = chunks[Symbol.iterator](), enc = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    pull(c) { const { value, done } = it.next(); if (done) c.close(); else c.enqueue(enc.encode(value)) },
  })
}
export function streamBytes(bytes: Uint8Array, size = 256 * 1024) {
  let at = 0
  return new ReadableStream<Uint8Array>({
    pull(c) { if (at >= bytes.length) return c.close(); c.enqueue(bytes.slice(at, (at += size))) },
  })
}
