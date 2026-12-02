// Session-only LRU cache: never persist private compute output to disk.
const MAX_BYTES = 100 * 1024 * 1024
const TTL = 5 * 60 * 1000
interface CachedPreview {
  blob: Blob
  truncated: boolean
  limit: number
  expires: number
}
const cache = new Map<string, CachedPreview>()
export function clearPreviewCache() {
  cache.clear()
}
export function cachePreview(
  key: string,
  blob: Blob,
  truncated = false,
  limit = blob.size
) {
  if (!key || blob.size > MAX_BYTES) return
  cache.delete(key)
  const now = Date.now()
  for (const [id, entry] of cache) if (entry.expires <= now) cache.delete(id)
  let bytes = [...cache.values()].reduce(
    (sum, entry) => sum + entry.blob.size,
    0
  )
  while (bytes + blob.size > MAX_BYTES || cache.size >= 100) {
    const oldest = cache.keys().next().value
    bytes -= cache.get(oldest).blob.size
    cache.delete(oldest)
  }
  cache.set(key, { blob, truncated, limit, expires: now + TTL })
}
export function getCachedPreview(key: string, limit: number) {
  const entry = cache.get(key)
  if (!entry) return
  if (entry.expires <= Date.now()) {
    cache.delete(key)
    return
  }
  if (entry.truncated && entry.limit < limit) return
  cache.delete(key)
  cache.set(key, entry)
  return {
    blob: entry.blob.slice(0, limit),
    truncated: entry.truncated || entry.blob.size > limit
  }
}
