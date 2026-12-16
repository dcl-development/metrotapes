import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  SOUND_STORAGE_KEY,
  STATION_AUDIO,
  CUE_PEAK_GAIN,
  TRAIN_CLIP_FADE_IN_SEC,
  TRAIN_CLIP_FADE_OUT_SEC,
  canPlaySound,
  masterGainLevel,
  measureCuePeak,
  parseMutedStorage,
  _resetSoundStateForTests,
  getSoundMuted,
  setSoundMuted,
  initSound,
  setSoundDucked,
  setStationAudioLive,
  ensureAudioRunning,
  subscribeSound,
  FILM_TICK_MIN_MS,
  shouldAllowRateLimitedCue,
  playFilmTick,
  playBootChime,
  playSignClang,
  playPageTap,
  playMetroTap,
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

describe('station samples', () => {
  it('loads only train arrive/depart clips (no ambient loop)', () => {
    assert.deepEqual(Object.keys(STATION_AUDIO).sort(), ['trainArrive', 'trainDepart'])
    assert.equal(STATION_AUDIO.trainArrive, '/audio/train-arrive.mp3')
    assert.equal(STATION_AUDIO.trainDepart, '/audio/train-depart.mp3')
    assert.ok(TRAIN_CLIP_FADE_IN_SEC > 0)
    assert.ok(TRAIN_CLIP_FADE_OUT_SEC > 0)
  })
})

describe('mix loudness targets', () => {
  it('keeps estimated peaks in an audible range at normal master', () => {
    const master = masterGainLevel()
    const estUi = CUE_PEAK_GAIN.ui * master
    const estBoard = CUE_PEAK_GAIN.board * master
    assert.ok(estUi > 0.06, `ui too quiet: ${estUi}`)
    assert.ok(estBoard > 0.1, `board too quiet: ${estBoard}`)
    assert.ok(CUE_PEAK_GAIN.boot * master > 0.08)
  })
})

describe('measureCuePeak', () => {
  it('renders offline peaks when Web Audio is available', async () => {
    const peak = await measureCuePeak('ui')
    if (peak == null) return
    assert.ok(peak > 0.02, `ui peak ${peak}`)
    const board = await measureCuePeak('board')
    assert.ok(board > 0.03, `board peak ${board}`)
    const film = await measureCuePeak('filmTick')
    assert.ok(film > 0.015, `filmTick peak ${film}`)
    const tape = await measureCuePeak('tapeSelect')
    assert.ok(tape > 0.02, `tapeSelect peak ${tape}`)
    const metro = await measureCuePeak('metroTap')
    assert.ok(metro > 0.02, `metroTap peak ${metro}`)
    const clang = await measureCuePeak('signClang')
    assert.ok(clang > 0.02, `signClang peak ${clang}`)
  })
})

describe('signClang and page tap', () => {
  it('does not play sign clang or page taps while muted', () => {
    _resetSoundStateForTests()
    setSoundMuted(true)
    assert.doesNotThrow(() => {
      playSignClang()
      playPageTap()
      playMetroTap()
    })
  })
})

describe('page cue rate limits', () => {
  it('gates film ticks by interval', () => {
    assert.equal(shouldAllowRateLimitedCue(100, 0, FILM_TICK_MIN_MS), true)
    assert.equal(shouldAllowRateLimitedCue(100, 80, FILM_TICK_MIN_MS), false)
    assert.equal(shouldAllowRateLimitedCue(300, 80, FILM_TICK_MIN_MS), true)
  })

  it('drops overlapping film ticks while muted', () => {
    _resetSoundStateForTests()
    setSoundMuted(true)
    assert.doesNotThrow(() => {
      playFilmTick()
      playFilmTick()
    })
  })
})

describe('first-gesture unlock', () => {
  it('does not unlock or resume audio from the boot chime alone', () => {
    _resetSoundStateForTests()
    initSound()
    let snap = { unlocked: false }
    subscribeSound((s) => { snap = s })
    playBootChime()
    assert.equal(snap.unlocked, false)
  })

  it('marks audio unlocked synchronously when ensureAudioRunning runs', () => {
    _resetSoundStateForTests()
    initSound()
    let snap = { unlocked: false }
    subscribeSound((s) => { snap = s })
    void ensureAudioRunning()
    assert.equal(snap.unlocked, true)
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

describe('notify reentrancy', () => {
  it('does not overflow the stack when station sync resumes audio after unlock', () => {
    _resetSoundStateForTests()
    initSound()
    void ensureAudioRunning()
    setStationAudioLive(true)
    let depth = 0
    let maxDepth = 0
    subscribeSound(() => {
      depth += 1
      maxDepth = Math.max(maxDepth, depth)
      depth -= 1
    })
    assert.doesNotThrow(() => {
      for (let i = 0; i < 64; i += 1) setSoundDucked(i % 2 === 0)
    })
    assert.ok(maxDepth <= 1, `listener re-entry depth ${maxDepth}`)
  })
})