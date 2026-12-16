/**
 * Whether train sample clips may be preloaded / played (master bus still applies duck/hide).
 * @param {{ unlocked?: boolean, muted?: boolean, tabHidden?: boolean, stationLive?: boolean }} s
 */
export function shouldRunStationAmbience(s) {
  return Boolean(s.unlocked && !s.muted && !s.tabHidden && s.stationLive !== false)
}

/**
 * @param {{ unlocked?: boolean, muted?: boolean, tabHidden?: boolean, ducked?: boolean }} s
 */
export function canPlayStationSfx(s) {
  return Boolean(s.unlocked && !s.muted && !s.tabHidden && !s.ducked)
}