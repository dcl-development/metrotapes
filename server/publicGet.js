/**
 * In-memory GET limiter shared by the public read endpoints.
 * One warm serverless instance shares the counter; a cold start does not.
 * Enough to blunt a hot loop. A normal page load stays under it.
 */

const WINDOW_MS = 60_000
const MAX_PER_WINDOW = 40

function headerValue(headers, name) {
  const titled = name.replace(/(^|-)[a-z]/g, (part) => part.toUpperCase())
  const value = headers[name] || headers[titled]
  return typeof value === 'string' ? value.trim() : ''
}

/** Last hop in a forwarded list; Vercel appends the connecting IP on the right. */
function lastHop(value) {
  if (!value) return ''
  const parts = value.split(',')
  return parts[parts.length - 1].trim().slice(0, 80)
}

function clientIp(req) {
  const headers = req?.headers || {}
  // Prefer Vercel platform-set headers. Clients can spoof the first
  // X-Forwarded-For hop, so never key the limiter on that value.
  const platform = headerValue(headers, 'x-real-ip') || headerValue(headers, 'x-vercel-forwarded-for')
  if (platform) return lastHop(platform)
  const fwd = headerValue(headers, 'x-forwarded-for')
  if (fwd) return lastHop(fwd)
  return req?.socket?.remoteAddress || 'local'
}

export function createPublicGetGuard() {
  const buckets = new Map()

  function prune(now) {
    if (buckets.size < 200) return
    for (const [key, bucket] of buckets) {
      if (now - bucket.start > WINDOW_MS) buckets.delete(key)
    }
  }

  return {
    reset() {
      buckets.clear()
    },
    /**
     * @param {{ method?: string, url?: string, headers?: object, socket?: object }} req
     * @returns {{ ok: true } | { ok: false, status: number, body: { detail: string } }}
     */
    allow(req) {
      const method = req?.method || 'GET'
      if (method !== 'GET') {
        return { ok: false, status: 405, body: { detail: 'Method not allowed' } }
      }

      const url = typeof req?.url === 'string' ? req.url : ''
      if (url.length > 512) {
        return { ok: false, status: 400, body: { detail: 'Bad request' } }
      }

      const now = Date.now()
      const ip = clientIp(req)
      let bucket = buckets.get(ip)
      if (!bucket || now - bucket.start > WINDOW_MS) {
        bucket = { start: now, count: 0 }
        buckets.set(ip, bucket)
      }
      bucket.count += 1
      prune(now)

      if (bucket.count > MAX_PER_WINDOW) {
        return { ok: false, status: 429, body: { detail: 'Too many requests' } }
      }
      return { ok: true }
    },
  }
}
