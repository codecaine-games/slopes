// The four hand buttons form columns. The D-pad picks the row.
// Hold a hand button to keep the chosen move while steering or tweaking.
export const handRows = [
  { grab: 'safety', key: 'J', pad: 4, arcade: 0, extra: 'japan', extraKey: '1', style: 'air_layout' },
  { grab: 'mute', key: 'L', pad: 5, arcade: 2, extra: 'blunt', extraKey: '2', style: 'shifty_left' },
  { grab: 'tail', key: 'U', pad: 3, arcade: 3, extra: 'nose', extraKey: '3', style: 'air_flail' },
  { grab: 'critical', key: 'O', pad: 1, arcade: 1, extra: 'stale', extraKey: '9', style: 'air_pitch_fwd' },
] as const
type Hand = (typeof handRows)[number]
export type Grab = Hand['grab' | 'extra'] | null

// Air-only ski moves. Each uses the free face button (Arcade uses LB).
// A held shape requests a save, subject to normal contact arbitration.
export const skiModifier = (arcade: boolean) => (arcade ? 4 : 2)
export const skiMoves = [
  { id: 'iron_cross', digit: '1', pad: 4, arcade: 0, save: 'one_ski' },
  { id: 'screamin_seaman', digit: '2', pad: 5, arcade: 2, save: 'one_ski' },
  { id: 'tap_nose', digit: '3', pad: 12, arcade: 12, save: 'hands_down' },
  { id: 'tap_tail', digit: '4', pad: 13, arcade: 13, save: 'hands_down' },
  { id: 'backscratcher', digit: '5', pad: null, arcade: null, save: 'knuckle' },
] as const
export const skiMove = (id?: string) => (id ? skiMoves.find((m) => m.id === id) : undefined)
export type Style = Hand['style'] | 'air_spread' | (typeof skiMoves)[number]['id']
export type Stride = 'skate' | 'double_pole' | 'shuffle' | 'sideslip_left'

export function keyboardMove(keys: ReadonlySet<string>) {
  if (keys.has('ShiftLeft') || keys.has('ShiftRight')) {
    for (const move of skiMoves) {
      if (keys.has('Digit' + move.digit)) return { grab: null, style: move.id, skid: false }
    }
  }
  for (const [i, row] of handRows.entries()) {
    if (row.extra && keys.has('Digit' + row.extraKey)) return { grab: row.extra }
    if (keys.has('Digit' + (i + 4))) return { grab: null, style: row.style }
  }
  if (keys.has('Digit8')) return { grab: null, style: 'air_spread' as const }
  if (keys.has('KeyO')) return { grab: 'critical' as const }
  return { grab: handRows.find((h) => keys.has('Key' + h.key))?.grab ?? null }
}
