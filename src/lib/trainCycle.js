/** Seconds the train waits at the platform before auto-departing. */
export const TRAIN_PARKED_DWELL_SEC = 20

/**
 * @typedef {'parked' | 'departing' | 'arriving'} TrainMotionPhase
 */

/**
 * @param {{ phase: TrainMotionPhase, parkedSec: number, autoCycle: boolean, hold?: boolean }} input
 */
export function shouldAutoDepart({
  phase,
  parkedSec,
  autoCycle,
  hold = false,
}) {
  if (hold || !autoCycle || phase !== 'parked') return false
  return parkedSec >= TRAIN_PARKED_DWELL_SEC
}

/**
 * @param {number} parkedSec
 * @param {number} dt
 * @param {TrainMotionPhase} phase
 */
export function advanceParkedTimer(parkedSec, dt, phase) {
  if (phase !== 'parked') return 0
  return parkedSec + Math.max(0, dt)
}

/**
 * Sample-bed gain while the train moves (0 = silent at platform).
 * @param {{ phase: TrainMotionPhase, z: number, trainZ: number, arriveZ: number, departZ: number }} p
 */
export function trainMotionGain({
  phase,
  z,
  trainZ,
  arriveZ,
  departZ,
}) {
  if (phase === 'parked') return 0
  if (phase === 'departing') {
    const span = departZ - trainZ
    if (span <= 0) return 0.7
    const t = Math.min(1, Math.max(0, (z - trainZ) / span))
    return 0.25 + t * 0.75
  }
  if (phase === 'arriving') {
    const span = trainZ - arriveZ
    if (span <= 0) return 0.5
    const t = Math.min(1, Math.max(0, (trainZ - z) / span))
    return 0.2 + (1 - t) * 0.55
  }
  return 0
}

/**
 * @param {TrainMotionPhase} phase
 * @returns {'depart' | 'arrive' | null}
 */
export function trainPhaseCue(phase) {
  if (phase === 'departing') return 'depart'
  if (phase === 'arriving') return 'arrive'
  return null
}