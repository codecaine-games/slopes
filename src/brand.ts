import { currentMap } from './maps'

export const BRAND = 'slopes'
export const brand = {
  id: BRAND,
  name: 'Slopes',
  logo: BRAND,
  top: 'Slope legend!',
  voice: 'slope-legend',
} as const
export const COURSE = currentMap.name

/** The word shown when the multiplier reaches a ladder tier. Empty means no call. */
export const tierWord = (tier: number) => ['', '', '', 'Steep!', '', '', 'Vertical!', brand.top][tier] ?? ''

/** On-screen words. One place, so tone stays consistent and a brand can replace them. */
export const WORDS = {
  start: 'Drop in!',
  stomped: 'Stomped!',
  heavy: 'Heavy',
  sketchy: 'Sketchy',
  fresh: 'New!',
  repeat: 'Repeat',
  bank: 'Boom!',
  bigBank: 'Kaboom!',
  hotGate: 'Hot gate',
  lost: 'Yard sale!',
  lostTag: 'Lost',
  atRisk: 'At risk',
  charge: 'Charge',
  newBest: 'New best!',
  done: 'Run complete',
  again: 'Run it back',
  watch: 'Watch the bot',
  go: 'Drop in',
  maps: 'Choose map',
} as const
