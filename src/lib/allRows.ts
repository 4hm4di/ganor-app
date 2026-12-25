import "server-only"

// The database answers at most 1,000 rows to one question. This asks again until it has them all (up to 50,000).
// The query must have a fixed order, so pages don't overlap.
export async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await page(from, from + 999)
    if (error) throw new Error("The list didn't load")
    rows.push(...(data ?? []))
    if ((data?.length ?? 0) < 1000) break
  }
  return rows
}
