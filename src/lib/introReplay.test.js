import assert from 'node:assert/strict'
import test from 'node:test'
import { clearReplayPending, stationIntroPhase } from './introReplay.js'

test('first load on home is arriving with kiosk shot', () => {
  const phase = stationIntroPhase({
    atKiosk: true,
    entered: false,
    replayPending: false,
    shotFromRoute: 'kiosk',
  })
  assert.deepEqual(phase, { arriving: true, shot: 'kiosk' })
})

test('wall visit after intro uses the wall shot', () => {
  const phase = stationIntroPhase({
    atKiosk: false,
    entered: true,
    replayPending: false,
    shotFromRoute: 'about',
  })
  assert.deepEqual(phase, { arriving: false, shot: 'about' })
})

test('lamp replay pending keeps kiosk intro while the URL is still a wall', () => {
  const phase = stationIntroPhase({
    atKiosk: false,
    entered: false,
    replayPending: true,
    shotFromRoute: 'video',
  })
  assert.deepEqual(phase, { arriving: true, shot: 'kiosk' })
})

test('replay latch clears after intro completes on home', () => {
  assert.equal(
    clearReplayPending({ replayPending: true, atKiosk: true, entered: true }),
    true,
  )
  assert.equal(
    clearReplayPending({ replayPending: true, atKiosk: false, entered: false }),
    false,
  )
})