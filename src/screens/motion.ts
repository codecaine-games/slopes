// Land just below full size at 80 ms. Settle by 110 ms.
export function slam(age: number, reduced: boolean, from = 2.2) {
  if (reduced || age < 0 || age >= 0.11) return ''
  const scale = age < 0.08 ? 0.92 + (from - 0.92) * (1 - age / 0.08) ** 2 : 0.92 + 0.08 * (age - 0.08) / 0.03
  return 'scale(' + scale.toFixed(4) + ')'
}

const offsets = [[-6, 3], [5, -4], [-3, 2], [2, -1], [-1, 0]]
export function shake(age: number, reduced: boolean) {
  const offset = offsets[Math.floor((age - 0.08) * 60)]
  return reduced || !offset ? '' : 'translate(' + offset[0] + 'px,' + offset[1] + 'px)'
}

export const punch = (age: number, reduced: boolean) =>
  !reduced && age >= 0.08 && age < 0.08 + 2 / 60 ? '0.35' : '0'

export function slideIn(age: number, reduced: boolean) {
  if (reduced || age < 0 || age >= 0.16) return ''
  const x = age < 0.11 ? 2 - 115 * (1 - age / 0.11) ** 2 : 2 * (0.16 - age) / 0.05
  return `translateX(${x.toFixed(2)}%)`
}

// The final plate already owns its full slot, so the other rows never reflow.
export function growTotal(age: number, reduced: boolean) {
  if (reduced || age >= 0.18) return ''
  const size = age < 0 ? 0.55 : age < 0.09 ? 1.055 - 0.505 * (1 - age / 0.09) ** 2 : 1 + 0.055 * (0.18 - age) / 0.09
  return `scale(${size.toFixed(4)})`
}

// The stamp starts at the viewport centre. CSS supplies its destination for each orientation.
export function stampMove(age: number, reduced: boolean) {
  if (reduced || age < 0 || age >= 0.87) return ''
  const progress = Math.max(0, (age - 0.61) / 0.26)
  const t = (progress ** 2 * (3 - 2 * progress)).toFixed(4)
  const move = `translate(calc(var(--game-rank-x) * ${t}), calc(var(--game-rank-y) * ${t}))`
  return `${move} rotate(-8deg) scale(${(1.4 - 0.4 * Number(t)).toFixed(4)}) ${slam(age, false)}`.trim()
}

export function breathe(age: number, reduced: boolean) {
  if (reduced) return ''
  const beat = Math.floor(age * 8) * Math.PI / 12
  return `scale(${(1 + 0.009 * (1 - Math.cos(beat))).toFixed(4)})`
}

// Follow the upper carved line in SVG coordinates, independent of the viewport.
export function snowball(age: number, reduced: boolean) {
  if (age < 0 || reduced) return ''
  const t = age % 3 / 3
  const u = 1 - t
  const x = u ** 3 * 10 + 3 * u * u * t * 115 + 3 * u * t * t * 265 + t ** 3 * 362
  const y = u ** 3 * 9 + 3 * u * u * t * 5 + 3 * u * t * t * 47 + t ** 3 * 30
  return `translate(${(x - 10).toFixed(2)}px, ${(y - 9).toFixed(2)}px)`
}
