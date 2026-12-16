/**
 * Procedural Web Audio — no sample files. Unlocks on first user gesture.
 */

export const SOUND_STORAGE_KEY = 'metrotapes.soundMuted'

/** Audible on laptop speakers; still warm via bus EQ, not harsh. */
const MASTER_NORMAL = 0.72
const MASTER_DUCK = 0.28
const MASTER_TAB_HIDDEN = 0

/** @typedef {'ui' | 'board' | 'glide' | 'boot' | 'muteTick'} SoundId */

/**
 * @param {string | null | undefined} raw
 * @returns {boolean | null} null = no stored preference
 */
export function parseMutedStorage(raw) {
  if (raw === '1' || raw === 'true') return true
  if (raw === '0' || raw === 'false') return false
  return null
}

/**
 * @param {{ unlocked?: boolean, muted?: boolean, tabHidden?: boolean, ducked?: boolean }} s
 */
export function canPlaySound(s) {
  return Boolean(s.unlocked && !s.muted && !s.tabHidden && !s.ducked)
}

/**
 * @param {{ normal?: boolean, ducked?: boolean, tabHidden?: boolean }} o
 */
export function masterGainLevel({ ducked = false, tabHidden = false } = {}) {
  if (tabHidden) return MASTER_TAB_HIDDEN
  if (ducked) return MASTER_DUCK
  return MASTER_NORMAL
}

/** Peak envelope targets used in synthesis (for tests / tuning). */
export const CUE_PEAK_GAIN = {
  ui: 0.14,
  board: 0.22,
  glide: 0.1,
  boot: 0.18,
  muteTick: 0.12,
}

const listeners = new Set()

let ctx = null
let bus = null
let master = null
let unlocked = false
let muted = false
let tabHidden = typeof document !== 'undefined' ? document.hidden : false
let ducked = false
let bound = false
let prefsLoaded = false
let resumeChain = Promise.resolve()

function notify() {
  const snap = { muted, unlocked, tabHidden, ducked }
  listeners.forEach((fn) => {
    try { fn(snap) } catch { /* ignore */ }
  })
}

function loadPrefs() {
  if (prefsLoaded || typeof localStorage === 'undefined') return
  prefsLoaded = true
  const stored = parseMutedStorage(localStorage.getItem(SOUND_STORAGE_KEY))
  if (stored != null) muted = stored
}

function persistMuted() {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(SOUND_STORAGE_KEY, muted ? '1' : '0')
  } catch { /* quota / private mode */ }
}

function getContext() {
  if (typeof window === 'undefined') return null
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) return null
  if (!ctx) {
    try {
      ctx = new Ctx()
    } catch {
      return null
    }
    master = ctx.createGain()
    bus = ctx.createBiquadFilter()
    bus.type = 'lowpass'
    bus.frequency.value = 6800
    bus.Q.value = 0.55
    const warmth = ctx.createBiquadFilter()
    warmth.type = 'highshelf'
    warmth.frequency.value = 3200
    warmth.gain.value = -2.5
    warmth.connect(bus)
    bus.connect(master)
    master.connect(ctx.destination)
    // Store entry for synth — oscillators connect to warmth
    bus._warmthIn = warmth
    applyMasterGain()
    master.gain.setValueAtTime(masterGainLevel({ ducked, tabHidden }), ctx.currentTime)
  }
  return ctx
}

function synthBus() {
  return bus?._warmthIn ?? bus
}

function applyMasterGain() {
  if (!master || !ctx) return
  const level = masterGainLevel({ ducked, tabHidden })
  master.gain.setTargetAtTime(level, ctx.currentTime, 0.02)
}

function scheduleSuspend() {
  if (!ctx || ctx.state === 'closed') return
  if (tabHidden) {
    ctx.suspend().catch(() => {})
  } else if (unlocked) {
    ctx.resume().catch(() => {})
  }
  applyMasterGain()
}

function markUnlockedFromGesture() {
  loadPrefs()
  const first = !unlocked
  unlocked = true
  if (first && typeof localStorage !== 'undefined') {
    const stored = parseMutedStorage(localStorage.getItem(SOUND_STORAGE_KEY))
    if (stored == null) {
      muted = false
      persistMuted()
    }
  }
  notify()
}

/**
 * Resume (or create) the context. Call from gesture handlers / playSound.
 * Marks unlocked synchronously so a same-gesture click is not dropped.
 */
export function ensureAudioRunning() {
  markUnlockedFromGesture()
  const c = getContext()
  if (!c || c.state === 'closed') return resumeChain.then(() => null)
  resumeChain = resumeChain.then(async () => {
    try {
      if (c.state === 'suspended') await c.resume()
    } catch {
      return null
    }
    return c.state === 'running' ? c : null
  })
  return resumeChain
}

async function unlockFromGesture() {
  await ensureAudioRunning()
}

function onVisibility() {
  if (typeof document === 'undefined') return
  tabHidden = document.hidden
  scheduleSuspend()
  notify()
}

function bindGestures() {
  if (bound || typeof window === 'undefined') return
  bound = true
  loadPrefs()
  const unlock = () => { void unlockFromGesture() }
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true })
  window.addEventListener('keydown', unlock, { capture: true, passive: true })
  document.addEventListener('visibilitychange', onVisibility)
  tabHidden = document.hidden
}

/** Idempotent — call once from the app shell. */
export function initSound() {
  bindGestures()
}

export function getSoundMuted() {
  loadPrefs()
  return muted
}

/** @param {boolean} next */
export function setSoundMuted(next) {
  loadPrefs()
  muted = Boolean(next)
  persistMuted()
  notify()
}

/** @param {(state: { muted: boolean, unlocked: boolean, tabHidden: boolean, ducked: boolean }) => void} fn */
export function subscribeSound(fn) {
  listeners.add(fn)
  loadPrefs()
  fn({ muted, unlocked, tabHidden, ducked })
  return () => listeners.delete(fn)
}

/**
 * Lower master level while external media (e.g. YouTube) plays. PR 3 wires VideoPage.
 * @param {boolean} active
 */
export function setSoundDucked(active) {
  ducked = Boolean(active)
  applyMasterGain()
  notify()
}

function now() {
  return ctx?.currentTime ?? 0
}

function env(t0, atk, dec, peak, busNode) {
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + atk)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + atk + dec)
  g.connect(busNode)
  return g
}

function noiseBurst(t0, dur, { freq = 900, q = 1.2, gain = 0.08 } = {}) {
  const len = Math.max(2, Math.ceil(ctx.sampleRate * dur))
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < len; i += 1) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / len)
  }
  const src = ctx.createBufferSource()
  src.buffer = buf
  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.value = freq
  bp.Q.value = q
  const g = env(t0, 0.004, dur, gain, synthBus())
  src.connect(bp)
  bp.connect(g)
  src.start(t0)
  src.stop(t0 + dur + 0.02)
}

function toneClick(t0, freq, gain = 0.06, dur = 0.06) {
  const osc = ctx.createOscillator()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(freq, t0)
  osc.frequency.exponentialRampToValueAtTime(freq * 0.55, t0 + dur)
  const g = env(t0, 0.002, dur, gain, synthBus())
  osc.connect(g)
  osc.start(t0)
  osc.stop(t0 + dur + 0.02)
}

function synth(id) {
  const t0 = now() + 0.005
  const busNode = synthBus()
  switch (id) {
    case 'ui':
      noiseBurst(t0, 0.04, { freq: 1400, q: 0.85, gain: CUE_PEAK_GAIN.ui * 0.55 })
      toneClick(t0, 220, CUE_PEAK_GAIN.ui, 0.045)
      break
    case 'board':
      noiseBurst(t0, 0.08, { freq: 380, q: 0.7, gain: CUE_PEAK_GAIN.board * 0.65 })
      toneClick(t0, 110, CUE_PEAK_GAIN.board * 0.85, 0.1)
      toneClick(t0 + 0.014, 72, CUE_PEAK_GAIN.board * 0.55, 0.085)
      break
    case 'glide': {
      const dur = 0.24
      noiseBurst(t0, dur, { freq: 340, q: 0.45, gain: CUE_PEAK_GAIN.glide * 0.5 })
      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(160, t0)
      osc.frequency.exponentialRampToValueAtTime(78, t0 + dur)
      const g = env(t0, 0.035, dur, CUE_PEAK_GAIN.glide, busNode)
      osc.connect(g)
      osc.start(t0)
      osc.stop(t0 + dur + 0.02)
      break
    }
    case 'boot':
      toneClick(t0, 392, CUE_PEAK_GAIN.boot, 0.16)
      toneClick(t0 + 0.11, 523.25, CUE_PEAK_GAIN.boot * 0.9, 0.22)
      break
    case 'muteTick':
      toneClick(t0, 740, CUE_PEAK_GAIN.muteTick, 0.055)
      noiseBurst(t0, 0.025, { freq: 2800, q: 1.6, gain: CUE_PEAK_GAIN.muteTick * 0.35 })
      break
    default:
      break
  }
}

/**
 * @param {SoundId} id
 * @param {{ force?: boolean, bypassUnlock?: boolean }} [opts] force = ignore mute; bypassUnlock for boot after unlock
 */
export function playSound(id, opts = {}) {
  bindGestures()
  void (async () => {
    if (!opts.bypassUnlock) {
      const running = await ensureAudioRunning()
      if (!running) return
    } else {
      const c = getContext()
      if (!c) return
      if (c.state === 'suspended') {
        try { await c.resume() } catch { return }
      }
      unlocked = true
    }
    if (!opts.force && !canPlaySound({ unlocked, muted, tabHidden, ducked })) return
    synth(id)
  })()
}

export function playUiClick() { playSound('ui') }
export function playBoardSelect() { playSound('board') }
export function playCameraGlide({ reducedMotion = false } = {}) {
  if (reducedMotion) return
  playSound('glide')
}
export function playBootChime() {
  playSound('boot', { bypassUnlock: false })
}
export function playMuteTick() { playSound('muteTick', { force: true }) }

/**
 * Render a cue offline and return peak sample magnitude (browser / vitest only).
 * @param {SoundId} id
 * @param {number} [seconds]
 */
export async function measureCuePeak(id, seconds = 0.5) {
  const OAC = typeof OfflineAudioContext !== 'undefined'
    ? OfflineAudioContext
    : typeof globalThis !== 'undefined' && globalThis.OfflineAudioContext
  if (!OAC) return null
  const sampleRate = 48000
  const oac = new OAC(1, sampleRate * seconds, sampleRate)
  const offMaster = oac.createGain()
  offMaster.gain.value = MASTER_NORMAL
  const offBus = oac.createBiquadFilter()
  offBus.type = 'lowpass'
  offBus.frequency.value = 6800
  offBus.connect(offMaster)
  offMaster.connect(oac.destination)
  const prevCtx = ctx
  const prevBus = bus
  const prevMaster = master
  ctx = oac
  bus = offBus
  master = offMaster
  bus._warmthIn = offBus
  synth(id)
  ctx = prevCtx
  bus = prevBus
  master = prevMaster
  const rendered = await oac.startRendering()
  const data = rendered.getChannelData(0)
  let peak = 0
  for (let i = 0; i < data.length; i += 1) {
    const a = Math.abs(data[i])
    if (a > peak) peak = a
  }
  return peak
}

/** @internal test-only reset */
export function _resetSoundStateForTests() {
  listeners.clear()
  ctx = null
  bus = null
  master = null
  unlocked = false
  muted = false
  tabHidden = false
  ducked = false
  bound = false
  prefsLoaded = false
  resumeChain = Promise.resolve()
}