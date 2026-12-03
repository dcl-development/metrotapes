import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  VIDEOS_CACHE_CONTROL,
  VIDEOS_SHORT_CACHE_CONTROL,
  decodeXml,
  videosCacheControl,
} from './youtubePlaylist.js'

describe('decodeXml', () => {
  it('leaves a double-encoded less-than as &lt;', () => {
    assert.equal(decodeXml('&amp;lt;'), '&lt;')
  })

  it('leaves a double-encoded ampersand as &amp;', () => {
    assert.equal(decodeXml('&amp;amp;'), '&amp;')
  })

  it('decodes a single less-than entity', () => {
    assert.equal(decodeXml('&lt;'), '<')
  })

  it('decodes a decimal numeric apostrophe', () => {
    assert.equal(decodeXml("&#39;"), "'")
  })

  it('decodes hex and decimal numeric entities', () => {
    assert.equal(decodeXml('&#x26; and &#38;'), '& and &')
  })

  it('decodes named entities in a title without a second pass', () => {
    assert.equal(decodeXml('A &amp;lt; B &amp; C'), 'A &lt; B & C')
  })
})

describe('videosCacheControl', () => {
  it('keeps the hour cache for a non-empty playlist', () => {
    assert.match(VIDEOS_CACHE_CONTROL, /s-maxage=3600/)
    assert.equal(
      videosCacheControl({ status: 200, body: { videos: [{ id: 'abc' }] } }),
      VIDEOS_CACHE_CONTROL,
    )
  })

  it('uses a short cache for an empty playlist', () => {
    assert.match(VIDEOS_SHORT_CACHE_CONTROL, /s-maxage=60/)
    assert.match(VIDEOS_SHORT_CACHE_CONTROL, /stale-while-revalidate/)
    assert.equal(
      videosCacheControl({
        status: 200,
        body: { videos: [], empty: true, detail: 'No YouTube playlist is set in Sanity yet.' },
      }),
      VIDEOS_SHORT_CACHE_CONTROL,
    )
  })

  it('uses a short cache for an upstream or unexpected error', () => {
    assert.equal(
      videosCacheControl({ status: 502, body: { videos: [], detail: 'YouTube request failed.' } }),
      VIDEOS_SHORT_CACHE_CONTROL,
    )
    assert.equal(
      videosCacheControl({ status: 500, body: { detail: 'Could not load videos.' } }),
      VIDEOS_SHORT_CACHE_CONTROL,
    )
  })
})
