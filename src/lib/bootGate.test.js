import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  advanceBootProgress,
  bootOutlineEase,
  BOOT_PLAY_MS,
  withTimeout,
} from './bootGate.js'

describe('advanceBootProgress', () => {
  it('caps a long frame gap so progress cannot jump to done', () => {
    let p = 0.4
    p = advanceBootProgress(p, 900, BOOT_PLAY_MS)
    assert.ok(p < 0.43)
    assert.ok(p > 0.42)
  })

  it('still reaches 1 over enough normal frames', () => {
    let p = 0
    for (let i = 0; i < 80; i += 1) {
      p = advanceBootProgress(p, 50, BOOT_PLAY_MS)
    }
    assert.equal(p, 1)
  })
})

describe('bootOutlineEase', () => {
  it('eases out toward the end of the lap', () => {
    assert.equal(bootOutlineEase(0), 0)
    assert.equal(bootOutlineEase(1), 1)
    assert.ok(bootOutlineEase(0.5) > 0.5)
  })
})

describe('withTimeout', () => {
  it('finishes when the work resolves', async () => {
    assert.equal(await withTimeout(Promise.resolve('ok'), 50), 'done')
  })

  it('finishes when the work rejects', async () => {
    assert.equal(await withTimeout(Promise.reject(new Error('nope')), 50), 'done')
  })

  it('does not wait forever when the work never settles', async () => {
    assert.equal(await withTimeout(new Promise(() => {}), 30), 'timeout')
  })
})
