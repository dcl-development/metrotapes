import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  TRAIN_PARKED_DWELL_SEC,
  advanceParkedTimer,
  shouldAutoDepart,
  trainMotionGain,
  trainPhaseCue,
} from './trainCycle.js'

describe('advanceParkedTimer', () => {
  it('counts only while parked', () => {
    assert.equal(advanceParkedTimer(0, 0.5, 'parked'), 0.5)
    assert.ok(Math.abs(advanceParkedTimer(4.9, 0.2, 'parked') - 5.1) < 0.001)
    assert.equal(advanceParkedTimer(9, 1, 'departing'), 0)
  })
})

describe('shouldAutoDepart', () => {
  it('fires after dwell when auto cycle is on', () => {
    assert.equal(
      shouldAutoDepart({ phase: 'parked', parkedSec: TRAIN_PARKED_DWELL_SEC, autoCycle: true }),
      true,
    )
    assert.equal(
      shouldAutoDepart({ phase: 'parked', parkedSec: TRAIN_PARKED_DWELL_SEC - 0.01, autoCycle: true }),
      false,
    )
    assert.equal(
      shouldAutoDepart({ phase: 'parked', parkedSec: 99, autoCycle: false }),
      false,
    )
    assert.equal(
      shouldAutoDepart({ phase: 'parked', parkedSec: 99, autoCycle: true, hold: true }),
      false,
    )
  })
})

describe('trainMotionGain', () => {
  it('ramps up on depart and down on arrive', () => {
    const base = { trainZ: -8.4, arriveZ: -86.4, departZ: 52 }
    assert.equal(trainMotionGain({ phase: 'parked', z: -8.4, ...base }), 0)
    const departMid = trainMotionGain({ phase: 'departing', z: 22, ...base })
    assert.ok(departMid > 0.5)
    const arriveFar = trainMotionGain({ phase: 'arriving', z: -80, ...base })
    const arriveNear = trainMotionGain({ phase: 'arriving', z: -8.5, ...base })
    assert.ok(arriveNear > arriveFar)
  })
})

describe('trainPhaseCue', () => {
  it('maps motion phases to one-shot cues', () => {
    assert.equal(trainPhaseCue('departing'), 'depart')
    assert.equal(trainPhaseCue('arriving'), 'arrive')
    assert.equal(trainPhaseCue('parked'), null)
  })
})