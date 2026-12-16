/**
 * Procedural Web Audio + lazy train samples (public/audio). Unlocks on first gesture.
 */

import { canPlayStationSfx, shouldRunStationAmbience } from './ambienceGate.js'

export const SOUND_STORAGE_KEY = 'metrotapes.soundMuted'

export const STATION_AUDIO = {
  trainDepart: '/audio/train-depart.mp3',
  trainArrive: '/audio/train-arrive.mp3',
}

export const TRAIN_CLIP_FADE_IN_SEC = 0.1
export const TRAIN_CLIP_FADE_OUT_SEC = 0.22

const TRAIN_BED_LEVEL = 0.72
const TRAIN_ARRIVE_PEAK = 0.58
const TRAIN_DEPART_PEAK = 0.82

/** Audible on laptop speakers; still warm via bus EQ, not harsh. */
const MASTER_NORMAL = 0.72
const MASTER_DUCK = 0.28
const MASTER_TAB_HIDDEN = 0

/** @typedef {'ui' | 'board' | 'glide' | 'boot' | 'muteTick' | 'metroTap' | 'crtZap' | 'filmTick' | 'shutterOpen' | 'shutterDismiss' | 'tapeSelect' | 'signClang'} SoundId */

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
  metroTap: 0.16,
  crtZap: 0.14,
  filmTick: 0.1,
  shutterOpen: 0.14,
  shutterDismiss: 0.085,
  tapeSelect: 0.16,
  signClang: 0.17,
}

export const FILM_TICK_MIN_MS = 58

/**
 * @param {number} nowMs
 * @param {number} lastAtMs
 * @param {number} [minMs]
 */
export function shouldAllowRateLimitedCue(nowMs, lastAtMs, minMs) {
  return nowMs - lastAtMs >= minMs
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

let sampleBuffers = /** @type {Record<string, AudioBuffer | null>} */ ({})
let sampleLoad = null
let trainBedGain = null
/** @type {AudioBufferSourceNode | null} */
let trainOneShot = null
/** @type {GainNode | null} */
let trainOneShotGain = null
let stationLive = true
let stationAudioBound = false
let lastFilmTickAt = 0
let notifying = false
let notifyAgain = false

function notify() {
  if (notifying) {
    notifyAgain = true
    return
  }
  notifying = true
  const snap = { muted, unlocked, tabHidden, ducked }
  try {
    listeners.forEach((fn) => {
      try { fn(snap) } catch { /* ignore */ }
    })
  } finally {
    notifying = false
  }
  if (stationAudioBound) {
    queueMicrotask(() => {
      syncStationAudio({ muted, unlocked, tabHidden, ducked })
    })
  }
  if (notifyAgain) {
    notifyAgain = false
    queueMicrotask(() => notify())
  }
}

async function fetchSample(key, url) {
  const c = getContext()
  if (!c) return null
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const buf = await res.arrayBuffer()
    return await c.decodeAudioData(buf.slice(0))
  } catch {
    return null
  }
}

function ensureSampleBuffers() {
  if (sampleLoad) return sampleLoad
  sampleLoad = (async () => {
    const entries = Object.entries(STATION_AUDIO)
    const loaded = await Promise.all(entries.map(async ([key, url]) => {
      const buf = await fetchSample(key, url)
      return [key, buf]
    }))
    loaded.forEach(([key, buf]) => {
      sampleBuffers[key] = buf
    })
  })()
  return sampleLoad
}

function fadeGain(node, target, tau = 0.08) {
  if (!node || !ctx) return
  node.gain.setTargetAtTime(target, ctx.currentTime, tau)
}

function stopTrainOneShot() {
  if (!trainOneShot || !ctx) return
  const src = trainOneShot
  const clipGain = trainOneShotGain
  trainOneShot = null
  trainOneShotGain = null
  const t = ctx.currentTime
  if (clipGain) {
    clipGain.gain.cancelScheduledValues(t)
    clipGain.gain.setTargetAtTime(0.0001, t, 0.05)
  }
  const stopAt = t + 0.18
  try { src.stop(stopAt) } catch { /* already stopped */ }
  src.onended = () => {
    try { src.disconnect() } catch { /* ignore */ }
    try { clipGain?.disconnect() } catch { /* ignore */ }
    fadeGain(trainBedGain, 0, 0.12)
  }
}

/**
 * @param {'depart' | 'arrive'} kind
 */
function playTrainOneShot(kind) {
  const c = getContext()
  const key = kind === 'depart' ? 'trainDepart' : 'trainArrive'
  const buf = sampleBuffers[key]
  if (!c || !buf || !trainBedGain) return
  if (!canPlayStationSfx({ unlocked, muted, tabHidden, ducked })) return
  stopTrainOneShot()

  const peak = kind === 'arrive' ? TRAIN_ARRIVE_PEAK : TRAIN_DEPART_PEAK
  const t0 = c.currentTime + 0.01
  const dur = buf.duration
  const fadeIn = TRAIN_CLIP_FADE_IN_SEC
  const fadeOut = TRAIN_CLIP_FADE_OUT_SEC

  const src = c.createBufferSource()
  src.buffer = buf
  const clipGain = c.createGain()
  clipGain.gain.setValueAtTime(0.0001, t0)
  clipGain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + fadeIn)
  const fadeOutStart = t0 + Math.max(fadeIn + 0.08, dur - fadeOut)
  clipGain.gain.setValueAtTime(peak, fadeOutStart)
  clipGain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

  src.connect(clipGain)
  clipGain.connect(trainBedGain)
  fadeGain(trainBedGain, TRAIN_BED_LEVEL, 0.04)
  src.start(t0)
  trainOneShot = src
  trainOneShotGain = clipGain
  src.onended = () => {
    trainOneShot = null
    trainOneShotGain = null
    fadeGain(trainBedGain, 0, 0.2)
  }
}

function syncStationAudio(snap) {
  if (!stationAudioBound) return
  const live = shouldRunStationAmbience({
    unlocked: snap.unlocked,
    muted: snap.muted,
    tabHidden: snap.tabHidden,
    stationLive,
  })
  if (!live) {
    stopTrainOneShot()
    fadeGain(trainBedGain, 0, 0.06)
    return
  }
  void resumeRunningContext().then((running) => {
    if (!running) return
    return ensureSampleBuffers()
  })
}

/** Pause train samples when the 3D station is not shown (e.g. flat home). */
export function setStationAudioLive(live) {
  stationLive = Boolean(live)
  notify()
}

function bindStationAudio() {
  stationAudioBound = true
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
    trainBedGain = ctx.createGain()
    trainBedGain.gain.value = 0
    trainBedGain.connect(warmth)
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
  if (first) notify()
}

/**
 * Resume a suspended context.
 * @param {{ fromGesture?: boolean }} [opts] Fresh gestures must not wait on a
 *   stale chain left by playBootChime() or other pre-gesture resume() attempts.
 */
function resumeRunningContext(opts = {}) {
  const c = getContext()
  if (!c || c.state === 'closed') return Promise.resolve(null)
  if (c.state === 'running') return Promise.resolve(c)

  const attempt = (async () => {
    try {
      if (c.state === 'suspended') await c.resume()
    } catch {
      return null
    }
    return c.state === 'running' ? c : null
  })()

  if (opts.fromGesture) {
    resumeChain = attempt.catch(() => null)
    return attempt
  }

  resumeChain = resumeChain.catch(() => null).then(() => attempt)
  return resumeChain
}

/**
 * Resume (or create) the context. Call from gesture handlers / playSound.
 * Marks unlocked synchronously so a same-gesture click is not dropped.
 */
export function ensureAudioRunning() {
  markUnlockedFromGesture()
  return resumeRunningContext()
}

async function kickStationAudioAfterUnlock() {
  const running = await resumeRunningContext({ fromGesture: true })
  if (!running) return
  await ensureSampleBuffers()
  syncStationAudio({ muted, unlocked, tabHidden, ducked })
}

async function unlockFromGesture() {
  markUnlockedFromGesture()
  await kickStationAudioAfterUnlock()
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
  window.addEventListener('touchstart', unlock, { capture: true, passive: true })
  window.addEventListener('click', unlock, { capture: true, passive: true })
  window.addEventListener('keydown', unlock, { capture: true, passive: true })
  document.addEventListener('visibilitychange', onVisibility)
  tabHidden = document.hidden
}

/** Idempotent — call once from the app shell. */
export function initSound() {
  bindGestures()
  bindStationAudio()
  syncStationAudio({ muted, unlocked, tabHidden, ducked })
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

/**
 * @param {SoundId} id
 * @param {{ gainScale?: number }} [mix]
 */
function synth(id, mix = {}) {
  const scale = Math.min(1.25, Math.max(0.08, mix.gainScale ?? 1))
  const g = (key) => (CUE_PEAK_GAIN[key] ?? 0.1) * scale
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
      const gn = env(t0, 0.035, dur, CUE_PEAK_GAIN.glide, busNode)
      osc.connect(gn)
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
    case 'metroTap':
      toneClick(t0, 1240, CUE_PEAK_GAIN.metroTap * 0.9, 0.028)
      toneClick(t0 + 0.018, 880, CUE_PEAK_GAIN.metroTap, 0.04)
      noiseBurst(t0, 0.02, { freq: 4200, q: 1.1, gain: CUE_PEAK_GAIN.metroTap * 0.25 })
      break
    case 'crtZap':
      noiseBurst(t0, 0.14, { freq: 520, q: 0.55, gain: CUE_PEAK_GAIN.crtZap * 0.75 })
      noiseBurst(t0 + 0.03, 0.09, { freq: 2200, q: 0.9, gain: CUE_PEAK_GAIN.crtZap * 0.45 })
      toneClick(t0 + 0.05, 95, CUE_PEAK_GAIN.crtZap * 0.5, 0.08)
      break
    case 'filmTick':
      noiseBurst(t0, 0.022, { freq: 2100, q: 1.35, gain: g('filmTick') * 0.42 })
      toneClick(t0, 640, g('filmTick') * 0.75, 0.028)
      toneClick(t0 + 0.011, 420, g('filmTick') * 0.45, 0.02)
      break
    case 'shutterOpen':
      noiseBurst(t0, 0.035, { freq: 1800, q: 1, gain: g('shutterOpen') * 0.5 })
      toneClick(t0, 310, g('shutterOpen'), 0.05)
      noiseBurst(t0 + 0.018, 0.03, { freq: 480, q: 0.65, gain: g('shutterOpen') * 0.35 })
      break
    case 'shutterDismiss':
      toneClick(t0, 260, g('shutterDismiss'), 0.07)
      noiseBurst(t0 + 0.02, 0.04, { freq: 520, q: 0.5, gain: g('shutterDismiss') * 0.4 })
      break
    case 'tapeSelect':
      noiseBurst(t0, 0.045, { freq: 620, q: 0.75, gain: g('tapeSelect') * 0.55 })
      toneClick(t0, 145, g('tapeSelect') * 0.9, 0.055)
      toneClick(t0 + 0.02, 96, g('tapeSelect') * 0.55, 0.048)
      break
    case 'signClang': {
      const pitch = scale
      const base = 360 * pitch
      noiseBurst(t0, 0.028, { freq: 3100 * pitch, q: 2.1, gain: g('signClang') * 0.72 })
      noiseBurst(t0 + 0.006, { freq: 2200 * pitch, q: 1.35, gain: g('signClang') * 0.38 })
      ;[1, 1.37, 1.89, 2.62].forEach((ratio, i) => {
        const dur = 0.11 + i * 0.038
        const osc = ctx.createOscillator()
        osc.type = i < 2 ? 'triangle' : 'sine'
        osc.frequency.setValueAtTime(base * ratio, t0)
        osc.frequency.exponentialRampToValueAtTime(base * ratio * 0.9, t0 + dur)
        const gn = env(t0, 0.0015, dur, g('signClang') * (0.34 - i * 0.055), busNode)
        osc.connect(gn)
        osc.start(t0)
        osc.stop(t0 + dur + 0.02)
      })
      noiseBurst(t0 + 0.016, 0.04, { freq: 5800, q: 0.95, gain: g('signClang') * 0.22 })
      toneClick(t0 + 0.01, 1650 * pitch, g('signClang') * 0.18, 0.022)
      break
    }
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
    synth(id, { gainScale: opts.gainScale })
  })()
}

export function playUiClick() { playSound('ui') }
export function playBoardSelect() { playSound('board') }
export function playCameraGlide({ reducedMotion = false } = {}) {
  if (reducedMotion) return
  playSound('glide')
}
export function playBootChime() {
  // Boot fade-out is not a user gesture — never create/resume the context here.
  if (!unlocked) return
  playSound('boot')
}
export function playMuteTick() { playSound('muteTick', { force: true }) }
export function playMetroTap() { playSound('metroTap') }
export function playCrtZap() { playSound('crtZap') }

/** Filmstrip / gallery index step — throttled for fast scroll. */
export function playFilmTick() {
  const t = typeof performance !== 'undefined' ? performance.now() : Date.now()
  if (!shouldAllowRateLimitedCue(t, lastFilmTickAt, FILM_TICK_MIN_MS)) return
  lastFilmTickAt = t
  playSound('filmTick')
}

export function playShutterOpen() { playSound('shutterOpen') }
export function playShutterDismiss() { playSound('shutterDismiss') }

export function playTapeSelect() { playSound('tapeSelect') }

/** Hanging exit sign — hollow sheet metal on ceiling rods (pitch jitters per hit). */
export function playSignClang() {
  const jitter = 0.86 + Math.random() * 0.26
  playSound('signClang', { gainScale: jitter })
}

/** Kiosk CRT top tap — shared with wall HTML nav and page controls. */
export function playPageTap() {
  playMetroTap()
}

/** @param {'depart' | 'arrive'} kind */
export function playTrainPhaseCue(kind) {
  if (!canPlayStationSfx({ unlocked, muted, tabHidden, ducked })) return
  void ensureSampleBuffers().then(() => playTrainOneShot(kind))
}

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
  stopTrainOneShot()
  trainOneShot = null
  ctx = null
  bus = null
  master = null
  trainBedGain = null
  trainOneShotGain = null
  sampleBuffers = {}
  sampleLoad = null
  unlocked = false
  muted = false
  tabHidden = false
  ducked = false
  bound = false
  prefsLoaded = false
  stationAudioBound = false
  stationLive = true
  lastFilmTickAt = 0
  notifying = false
  notifyAgain = false
  resumeChain = Promise.resolve()
}