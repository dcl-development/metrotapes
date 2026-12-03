import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { allowVideosRequest, resetVideosGuard } from './videosGuard.js'

describe('allowVideosRequest', () => {
  it('allows a normal GET', () => {
    resetVideosGuard()
    assert.deepEqual(allowVideosRequest({ method: 'GET', url: '/api/videos' }), { ok: true })
  })

  it('rejects other methods', () => {
    resetVideosGuard()
    const result = allowVideosRequest({ method: 'POST', url: '/api/videos' })
    assert.equal(result.ok, false)
    assert.equal(result.status, 405)
  })

  it('rejects an oversized URL', () => {
    resetVideosGuard()
    const result = allowVideosRequest({ method: 'GET', url: `/${'a'.repeat(600)}` })
    assert.equal(result.status, 400)
  })

  it('rate limits one address after 40 requests in the window', () => {
    resetVideosGuard()
    const req = {
      method: 'GET',
      url: '/api/videos',
      headers: { 'x-forwarded-for': '203.0.113.8, 10.0.0.1' },
    }
    for (let i = 0; i < 40; i += 1) {
      assert.equal(allowVideosRequest(req).ok, true)
    }
    const blocked = allowVideosRequest(req)
    assert.equal(blocked.status, 429)
  })

  it('prefers x-real-ip over a spoofed first X-Forwarded-For hop', () => {
    resetVideosGuard()
    const limited = {
      method: 'GET',
      url: '/api/videos',
      headers: {
        'x-forwarded-for': '198.51.100.1, 203.0.113.8',
        'x-real-ip': '203.0.113.8',
      },
    }
    for (let i = 0; i < 40; i += 1) {
      assert.equal(allowVideosRequest(limited).ok, true)
    }
    assert.equal(allowVideosRequest(limited).status, 429)

    const otherRealIp = allowVideosRequest({
      method: 'GET',
      url: '/api/videos',
      headers: {
        'x-forwarded-for': '198.51.100.1, 203.0.113.9',
        'x-real-ip': '203.0.113.9',
      },
    })
    assert.equal(otherRealIp.ok, true)
  })

  it('prefers x-vercel-forwarded-for over a spoofed X-Forwarded-For', () => {
    resetVideosGuard()
    const limited = {
      method: 'GET',
      url: '/api/videos',
      headers: {
        'x-forwarded-for': '198.51.100.1',
        'x-vercel-forwarded-for': '203.0.113.12',
      },
    }
    for (let i = 0; i < 40; i += 1) {
      assert.equal(allowVideosRequest(limited).ok, true)
    }
    assert.equal(allowVideosRequest(limited).status, 429)

    const otherPlatformIp = allowVideosRequest({
      method: 'GET',
      url: '/api/videos',
      headers: {
        'x-forwarded-for': '198.51.100.1',
        'x-vercel-forwarded-for': '203.0.113.13',
      },
    })
    assert.equal(otherPlatformIp.ok, true)
  })

  it('uses the rightmost X-Forwarded-For hop when no platform IP is set', () => {
    resetVideosGuard()
    const limited = {
      method: 'GET',
      url: '/api/videos',
      headers: { 'x-forwarded-for': '198.51.100.1, 203.0.113.10' },
    }
    const otherHop = {
      method: 'GET',
      url: '/api/videos',
      headers: { 'x-forwarded-for': '198.51.100.1, 203.0.113.11' },
    }
    for (let i = 0; i < 40; i += 1) {
      assert.equal(allowVideosRequest(limited).ok, true)
    }
    assert.equal(allowVideosRequest(limited).status, 429)
    assert.equal(allowVideosRequest(otherHop).ok, true)
  })
})
