import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  SOUND_STORAGE_KEY,
  canPlaySound,
  masterGainLevel,
  parseMutedStorage,
  _resetSoundStateForTests,
  getSoundMuted,
  setSoundMuted,
} from './sound.js'

describe('parseMutedStorage', () => {
  it('reads explicit mute flags', () => {
    assert.equal(parseMutedStorage('1'), true)
    assert.equal(parseMutedStorage('0'), false)
    assert.equal(parseMutedStorage('true'), true)
    assert.equal(parseMutedStorage('false'), false)
    assert.equal(parseMutedStorage(null), null)
    assert.equal(parseMutedStorage(''), null)
  })
})

describe('canPlaySound', () => {
  it('requires unlock and allows only when not muted, hidden, or ducked', () => {
    assert.equal(canPlaySound({ unlocked: false, muted: false }), false)
    assert.equal(canPlaySound({ unlocked: true, muted: true }), false)
    assert.equal(canPlaySound({ unlocked: true, muted: false, tabHidden: true }), false)
    assert.equal(canPlaySound({ unlocked: true, muted: false, ducked: true }), false)
    assert.equal(canPlaySound({ unlocked: true, muted: false }), true)
  })
})

describe('masterGainLevel', () => {
  it('drops to zero when the tab is hidden', () => {
    assert.equal(masterGainLevel({ tabHidden: true }), 0)
    assert.ok(masterGainLevel({ ducked: true }) < masterGainLevel({}))
  })
})

describe('mute persistence api', () => {
  it('round-trips through get/set', () => {
    _resetSoundStateForTests()
    setSoundMuted(true)
    assert.equal(getSoundMuted(), true)
    setSoundMuted(false)
    assert.equal(getSoundMuted(), false)
    assert.equal(SOUND_STORAGE_KEY, 'metrotapes.soundMuted')
  })
})