/** Boot must leave even if a texture or the scene never reports ready. */
export const BOOT_LIMIT_MS = 8000
/** The neon loop always travels once, then stays lit briefly, before the fade. */
export const BOOT_PLAY_MS = 1800
export const BOOT_HOLD_MS = 400
export const BOOT_CEREMONY_MS = BOOT_PLAY_MS + BOOT_HOLD_MS
/** Ignore hitch time so a blocked main thread cannot snap the outline forward. */
export const BOOT_FRAME_MS_MAX = 50

/** Advance boot outline progress using only time that actually rendered. */
export function advanceBootProgress(progress, deltaMs, playMs = BOOT_PLAY_MS) {
  const dt = Math.min(Math.max(0, deltaMs), BOOT_FRAME_MS_MAX)
  return Math.min(1, progress + dt / playMs)
}

export function bootOutlineEase(progress) {
  const p = Math.min(1, Math.max(0, progress))
  return 1 - (1 - p) ** 2
}

/**
 * Resolves 'done' when `work` settles, or 'timeout' if it is still pending.
 * A rejection counts as done so a failed preload cannot hold the boot screen.
 */
export function withTimeout(work, ms) {
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve('timeout')
    }, ms)
    Promise.resolve(work).then(() => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve('done')
    }, () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve('done')
    })
  })
}
