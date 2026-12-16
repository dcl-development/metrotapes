/**
 * Lamp replay clears `entered` before React Router commits `/`. Without a
 * pending flag, one frame still on a wall route would fly the camera there.
 */
export function stationIntroPhase({ atKiosk, entered, replayPending, shotFromRoute }) {
  const arriving = (atKiosk && !entered) || Boolean(replayPending)
  const shot = arriving ? 'kiosk' : (shotFromRoute || 'kiosk')
  return { arriving, shot }
}

/** Drop the latch once the intro ceremony has finished on home. */
export function clearReplayPending({ replayPending, atKiosk, entered }) {
  return Boolean(replayPending && atKiosk && entered)
}