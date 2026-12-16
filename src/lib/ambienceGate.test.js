import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { canPlayStationSfx, shouldRunStationAmbience } from './ambienceGate.js'

describe('shouldRunStationAmbience', () => {
  it('needs unlock and visible station', () => {
    assert.equal(shouldRunStationAmbience({ unlocked: true, muted: false }), true)
    assert.equal(shouldRunStationAmbience({ unlocked: false }), false)
    assert.equal(shouldRunStationAmbience({ unlocked: true, muted: true }), false)
    assert.equal(shouldRunStationAmbience({ unlocked: true, tabHidden: true }), false)
    assert.equal(shouldRunStationAmbience({ unlocked: true, stationLive: false }), false)
  })
})

describe('canPlayStationSfx', () => {
  it('blocks ducked props', () => {
    assert.equal(canPlayStationSfx({ unlocked: true, muted: false }), true)
    assert.equal(canPlayStationSfx({ unlocked: true, muted: false, ducked: true }), false)
  })
})