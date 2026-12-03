import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decodeXml } from './youtubePlaylist.js'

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
