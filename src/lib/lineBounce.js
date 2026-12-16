/**
 * One DVD-style step for a line bullet.
 * A hidden CSS3D screen reports 0×0 (display:none until the kiosk is on
 * screen). Reflecting off that box every frame multiplies velocity by -0.92
 * and pins every bullet to the origin. Skip the step until the LCD has a
 * real box so the same speed is still there when the screen appears.
 */
/**
 * @typedef {{ x: number, y: number, vx: number, vy: number, wallHit?: boolean, impact?: number }} LineBulletState
 */

/**
 * @param {LineBulletState} bullet
 * @param {{ width: number, height: number, size: number }} box
 * @param {number} speed
 * @returns {LineBulletState}
 */
export function stepLineBullet(bullet, { width, height, size }, speed) {
  const maxX = width - size
  const maxY = height - size
  if (!(maxX > 0) || !(maxY > 0)) return bulletCopy(bullet)

  let { x, y, vx, vy } = bullet
  x += vx * speed
  y += vy * speed

  let wallHit = false
  let impact = 0

  if (x <= 0 || x >= maxX) {
    vx = -vx * 0.92
    x = x <= 0 ? 0 : maxX
    wallHit = true
    impact = Math.max(impact, Math.abs(vx))
  }
  if (y <= 0 || y >= maxY) {
    vy = -vy * 0.92
    y = y <= 0 ? 0 : maxY
    wallHit = true
    impact = Math.max(impact, Math.abs(vy))
  }

  const out = { x, y, vx, vy }
  if (wallHit) {
    out.wallHit = true
    out.impact = impact * speed
  }
  return out
}

/** Map collision speed to a soft gain multiplier (for SFX). */
export function lineBounceGainFromImpact(impact, { min = 0.32, max = 1 } = {}) {
  const n = Math.min(1, Math.max(0, impact / 2.4))
  return min + (max - min) * n
}

function bulletCopy(bullet) {
  return { x: bullet.x, y: bullet.y, vx: bullet.vx, vy: bullet.vy }
}
