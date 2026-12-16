/**
 * Procedural Web Audio + lazy station samples (public/audio). Unlocks on first gesture.
 */

import { canPlayStationSfx, shouldRunStationAmbience } from './ambienceGate.js'

export const SOUND_STORAGE_KEY = 'metrotapes.soundMuted'

export const STATION_AUDIO = {
  ambient: '/audio/station-ambient.mp3',
  trainDepart: '/audio/train-depart.mp3',
  trainArrive: '/audio/train-arrive.mp3',
}

const AMBIENCE_LEVEL = 0.38
const TRAIN_BED_LEVEL = 0.72

/** Audible on laptop speakers; still warm via bus EQ, not harsh. */
const MASTER_NORMAL = 0.72
const MASTER_DUCK = 0.28
const MASTER_TAB_HIDDEN = 0

/** @typedef {'ui' | 'board' | 'glide' | 'boot' | 'muteTick' | 'metroTap' | 'crtZap' | 'steam' | 'rat' | 'filmTick' | 'shutterOpen' | 'shutterDismiss' | 'lineBounce' | 'tapeSelect'} SoundId */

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
  steam: 0.07,
  rat: 0.09,
  filmTick: 0.1,
  shutterOpen: 0.14,
  shutterDismiss: 0.085,
  lineBounce: 0.12,
  tapeSelect: 0.16,
}

export const FILM_TICK_MIN_MS = 58
export const LINE_BOUNCE_MIN_MS = 105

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
let ambientSrc = null
let ambientGain = null
let trainBedGain = null
/** @type {AudioBufferSourceNode | null} */
let trainOneShot = null
let stationLive = true
let stationAudioBound = false
let lastSteamAt = 0
let lastRatAt = 0
let lastFilmTickAt = 0
let lastLineBounceAt = 0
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

function stopAmbientLoop() {
  if (ambientSrc) {
    try { ambientSrc.stop() } catch { /* already stopped */ }
    ambientSrc.disconnect()
    ambientSrc = null
  }
}

function startAmbientLoop() {
  const c = getContext()
  const buf = sampleBuffers.ambient
  if (!c || !buf || !ambientGain) return
  stopAmbientLoop()
  ambientSrc = c.createBufferSource()
  ambientSrc.buffer = buf
  ambientSrc.loop = true
  ambientSrc.connect(ambientGain)
  ambientSrc.start()
  fadeGain(ambientGain, AMBIENCE_LEVEL)
}

function stopTrainOneShot() {
  if (!trainOneShot) return
  try { trainOneShot.stop() } catch { /* ignore */ }
  trainOneShot.disconnect()
  trainOneShot = null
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
  trainOneShot = c.createBufferSource()
  trainOneShot.buffer = buf
  const g = c.createGain()
  g.gain.value = kind === 'arrive' ? 0.55 : 0.85
  trainOneShot.connect(g)
  g.connect(trainBedGain)
  trainOneShot.start()
  fadeGain(trainBedGain, TRAIN_BED_LEVEL, 0.05)
  trainOneShot.onended = () => {
    trainOneShot = null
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
    stopAmbientLoop()
    fadeGain(ambientGain, 0, 0.06)
    fadeGain(trainBedGain, 0, 0.06)
    stopTrainOneShot()
    return
  }
  void resumeRunningContext().then((running) => {
    if (!running) return
    return ensureSampleBuffers()
  }).then(() => {
    if (!shouldRunStationAmbience({
      unlocked,
      muted,
      tabHidden,
      stationLive,
    })) return
    if (!ambientSrc && sampleBuffers.ambient) startAmbientLoop()
    else fadeGain(ambientGain, AMBIENCE_LEVEL)
  })
}

/** Pause ambience when the 3D station is not shown (e.g. flat home). */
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
    ambientGain = ctx.createGain()
    ambientGain.gain.value = 0
    trainBedGain = ctx.createGain()
    trainBedGain.gain.value = 0
    ambientGain.connect(warmth)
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

/** Resume an already-unlocked context without re-entering notify (station sync). */
function resumeRunningContext() {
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

/**
 * Resume (or create) the context. Call from gesture handlers / playSound.
 * Marks unlocked synchronously so a same-gesture click is not dropped.
 */
export function ensureAudioRunning() {
  markUnlockedFromGesture()
  return resumeRunningContext()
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
    case 'steam':
      noiseBurst(t0, 0.18, { freq: 680, q: 0.35, gain: CUE_PEAK_GAIN.steam * 0.9 })
      noiseBurst(t0 + 0.04, 0.22, { freq: 1100, q: 0.5, gain: CUE_PEAK_GAIN.steam * 0.55 })
      break
    case 'rat':
      noiseBurst(t0, 0.05, { freq: 2400, q: 1.4, gain: g('rat') * 0.4 })
      toneClick(t0, 920, g('rat') * 0.35, 0.035)
      toneClick(t0 + 0.022, 610, g('rat') * 0.3, 0.04)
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
    case 'lineBounce':
      toneClick(t0, 520 + 80 * scale, g('lineBounce'), 0.038)
      toneClick(t0 + 0.016, 380, g('lineBounce') * 0.85, 0.034)
      noiseBurst(t0, 0.018, { freq: 1600, q: 1.15, gain: g('lineBounce') * 0.28 })
      break
    case 'tapeSelect':
      noiseBurst(t0, 0.045, { freq: 620, q: 0.75, gain: g('tapeSelect') * 0.55 })
      toneClick(t0, 145, g('tapeSelect') * 0.9, 0.055)
      toneClick(t0 + 0.02, 96, g('tapeSelect') * 0.55, 0.048)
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
  playSound('boot', { bypassUnlock: false })
}
export function playMuteTick() { playSound('muteTick', { force: true }) }
export function playMetroTap() { playSound('metroTap') }
export function playCrtZap() { playSound('crtZap') }

/** Rate-limited steam puff hiss for particles. */
export function playSteamPuff() {
  const t = typeof performance !== 'undefined' ? performance.now() : Date.now()
  if (t - lastSteamAt < 280) return
  lastSteamAt = t
  playSound('steam')
}

/** Rate-limited scurry when the rat darts. */
export function playRatScurry() {
  const t = typeof performance !== 'undefined' ? performance.now() : Date.now()
  if (t - lastRatAt < 2800) return
  lastRatAt = t
  playSound('rat')
}

/** Filmstrip / gallery index step — throttled for fast scroll. */
export function playFilmTick() {
  const t = typeof performance !== 'undefined' ? performance.now() : Date.now()
  if (!shouldAllowRateLimitedCue(t, lastFilmTickAt, FILM_TICK_MIN_MS)) return
  lastFilmTickAt = t
  playSound('filmTick')
}

export function playShutterOpen() { playSound('shutterOpen') }
export function playShutterDismiss() { playSound('shutterDismiss') }

/**
 * @param {{ impact?: number }} [opts]
 */
export function playLineBounce(opts = {}) {
  const t = typeof performance !== 'undefined' ? performance.now() : Date.now()
  if (!shouldAllowRateLimitedCue(t, lastLineBounceAt, LINE_BOUNCE_MIN_MS)) return
  lastLineBounceAt = t
  const impact = typeof opts.impact === 'number' ? opts.impact : 1
  const gainScale = 0.28 + Math.min(1, Math.max(0, impact / 2.6)) * 0.72
  playSound('lineBounce', { gainScale })
}

export function playTapeSelect() { playSound('tapeSelect') }

/** @param {'depart' | 'arrive'} kind */
export function playTrainPhaseCue(kind) {
  if (!unlocked || muted || tabHidden) return
  void ensureSampleBuffers().then(() => playTrainOneShot(kind))
}

/** @param {number} gain01 */
export function setTrainMotionBed(gain01) {
  if (!trainBedGain || !ctx) return
  const level = TRAIN_BED_LEVEL * Math.min(1, Math.max(0, gain01))
  fadeGain(trainBedGain, level, 0.1)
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
  stopAmbientLoop()
  stopTrainOneShot()
  ctx = null
  bus = null
  master = null
  ambientGain = null
  trainBedGain = null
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
  lastSteamAt = 0
  lastRatAt = 0
  lastFilmTickAt = 0
  lastLineBounceAt = 0
  notifying = false
  notifyAgain = false
  resumeChain = Promise.resolve()
}