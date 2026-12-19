// Metres along and across the prevailing wind. Translate the field instead
// of rotating it about the origin, which would whip the distant hills around.
export const speed = 4.8
const bearing = 0.32
export const east = Math.cos(bearing)
export const south = Math.sin(bearing)

export function windSample() {
  return { along: 0, across: 0, x: 0, z: 0 }
}

export function drift(time: number, out = windSample()) {
  // Integrate the two crosswind components analytically for replay and pause.
  const a = 0.084,
    b = 0.19
  const lateral = 0.18 * Math.sin(a * time) + 0.07 * Math.sin(b * time)
  const across = speed * ((0.18 * (1 - Math.cos(a * time))) / a + (0.07 * (1 - Math.cos(b * time))) / b)
  const norm = Math.hypot(1, lateral)
  out.along = speed * time
  out.across = across
  out.x = (east - south * lateral) / norm
  out.z = (south + east * lateral) / norm
  return out
}
