/**
 * Procedural Web Audio — no sample files. Unlocks on first user gesture.
 */

export const SOUND_STORAGE_KEY = 'metrotapes.soundMuted'

const MASTER_NORMAL = 0.38
const MASTER_DUCK = 0.12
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
    bus.frequency.value = 3800
    bus.Q.value = 0.65
    bus.connect(master)
    master.connect(ctx.destination)
    applyMasterGain()
  }
  return ctx
}

function applyMasterGain() {
  if (!master) return
  const level = masterGainLevel({ ducked, tabHidden })
  master.gain.setTargetAtTime(level, ctx?.currentTime ?? 0, 0.04)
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

async function unlockFromGesture() {
  loadPrefs()
  const c = getContext()
  if (!c) return
  try {
    if (c.state === 'suspended') await c.resume()
  } catch {
    return
  }
  const first = !unlocked
  unlocked = true
  if (first && parseMutedStorage(
    typeof localStorage !== 'undefined' ? localStorage.getItem(SOUND_STORAGE_KEY) : null,
  ) == null) {
    muted = false
    persistMuted()
  }
  notify()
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
  const unlock = () => { unlockFromGesture() }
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
  const g = env(t0, 0.004, dur, gain, bus)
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
  const g = env(t0, 0.002, dur, gain, bus)
  osc.connect(g)
  osc.start(t0)
  osc.stop(t0 + dur + 0.02)
}

function synth(id) {
  const t0 = now() + 0.005
  switch (id) {
    case 'ui':
      noiseBurst(t0, 0.035, { freq: 1200, q: 0.9, gain: 0.045 })
      toneClick(t0, 180, 0.035, 0.04)
      break
    case 'board':
      noiseBurst(t0, 0.07, { freq: 320, q: 0.75, gain: 0.09 })
      toneClick(t0, 95, 0.07, 0.09)
      toneClick(t0 + 0.012, 62, 0.05, 0.07)
      break
    case 'glide': {
      const dur = 0.22
      noiseBurst(t0, dur, { freq: 280, q: 0.5, gain: 0.028 })
      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(140, t0)
      osc.frequency.exponentialRampToValueAtTime(70, t0 + dur)
      const g = env(t0, 0.04, dur, 0.022, bus)
      osc.connect(g)
      osc.start(t0)
      osc.stop(t0 + dur + 0.02)
      break
    }
    case 'boot':
      toneClick(t0, 392, 0.05, 0.14)
      toneClick(t0 + 0.1, 523.25, 0.045, 0.2)
      break
    case 'muteTick':
      toneClick(t0, 660, 0.03, 0.05)
      noiseBurst(t0, 0.02, { freq: 2400, q: 2, gain: 0.02 })
      break
    default:
      break
  }
}

/**
 * @param {SoundId} id
 * @param {{ force?: boolean, soft?: boolean }} [opts] soft = half gain glide (reduced motion)
 */
export function playSound(id, opts = {}) {
  bindGestures()
  if (!opts.force && !canPlaySound({ unlocked, muted, tabHidden, ducked })) return
  const c = getContext()
  if (!c || c.state === 'closed') return
  if (c.state === 'suspended') {
    c.resume().then(() => {
      if (canPlaySound({ unlocked, muted, tabHidden, ducked }) || opts.force) synth(id)
    }).catch(() => {})
    return
  }
  if (id === 'glide' && opts.soft) {
    const prev = bus.frequency.value
    bus.frequency.setTargetAtTime(2600, c.currentTime, 0.08)
    synth(id)
    bus.frequency.setTargetAtTime(prev, c.currentTime + 0.25, 0.1)
    return
  }
  synth(id)
}

export function playUiClick() { playSound('ui') }
export function playBoardSelect() { playSound('board') }
export function playCameraGlide({ reducedMotion = false } = {}) {
  if (reducedMotion) {
    playSound('glide', { soft: true })
    return
  }
  playSound('glide')
}
export function playBootChime() { playSound('boot') }
export function playMuteTick() { playSound('muteTick', { force: true }) }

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
}