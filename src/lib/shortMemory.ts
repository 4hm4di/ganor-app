import "server-only"

// Remembers public data on this server for a few seconds, so a rush of guests opening the same
// event shares one database read instead of making one each. Only for data every signed-out visitor
// may see: never put anything tied to one person in here.
// - Guests arriving together wait for the same read.
// - "Not found" is never kept, so a newly published event shows straight away.
// - If the database can't answer, the last copy is used for a short while; with no copy, it throws.
const FRESH_MS = 5_000
const BACKUP_MS = 30_000
const MAX_ITEMS = 500

type Item = { at: number; value: unknown }
const items = new Map<string, Item>()
const loading = new Map<string, Promise<unknown>>()

export async function remember<T>(key: string, load: () => Promise<T>): Promise<T> {
  const kept = items.get(key)
  if (kept && Date.now() - kept.at < FRESH_MS) return kept.value as T
  let job = loading.get(key) as Promise<T> | undefined
  if (!job) {
    job = load()
      .then((value) => {
        items.delete(key)
        if (value !== null && value !== undefined) {
          items.set(key, { at: Date.now(), value })
          if (items.size > MAX_ITEMS) items.delete(items.keys().next().value!)
        }
        return value
      })
      .finally(() => loading.delete(key))
    loading.set(key, job)
  }
  try {
    return await job
  } catch (e) {
    if (kept && Date.now() - kept.at < BACKUP_MS) return kept.value as T
    throw e
  }
}
