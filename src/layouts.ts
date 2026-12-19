import type { Feature } from './contracts'
import type { MapId } from './maps'

/** Metres of vertical drop per metre down the piste, before shaped features. */
export const grade = 0.39

type Profile = [distance: number, value: number][]
type Layout = {
  stations: Profile
  widths: Profile
  checkpoints: number[]
  ramps: [lip: number, width: number, height: number, table: number][]
  mainDecks: [id: string, kind: Feature['kind'], start: number, length: number, width: number, lift: number][]
  sideDecks: [id: string, kind: Feature['kind'], start: number, length: number, offset: number, width: number][]
  rollers: [crest: number, radius: number, height: number][]
  hips: [crest: number, offset: number][]
}

// All courses use the same lift crossing, rail bench, halfpipe and finish apron.
// Hold the line straight from the start of a jump ramp through its landing.
const sundial: Layout = {
  checkpoints: [0, 305, 605, 930, 1235, 1540],
  stations: [
    [-90, 0],
    [12, 0],
    [76, -12],
    [145, 0],
    [246, 0],
    [314, 24],
    [366, 6],
    [419, 6],
    [481, -13],
    [575, -13],
    [648, 12],
    [731, 12],
    [794, -10],
    [888, -10],
    [950, 4],
    [1018, 4],
    [1086, -7],
    [1194, -7],
    [1252, 3],
    [1320, 3],
    [1402, -10],
    [1510, -10],
    [1571, 10],
    [1622, 10],
    [1672, -7],
    [1716, 0],
    [1990, 0],
  ],
  widths: [
    [-90, 16],
    [32, 16],
    [98, 12],
    [150, 21],
    [227, 21],
    [288, 12],
    [344, 25],
    [410, 26],
    [457, 18],
    [498, 25],
    [545, 25],
    [605, 9],
    [670, 9],
    [706, 8],
    [766, 9],
    [812, 13],
    [855, 13],
    [903, 8],
    [970, 18],
    [1060, 23],
    [1320, 23],
    [1410, 30],
    [1490, 17],
    [1550, 11],
    [1620, 14],
    [1680, 10],
    [1730, 21],
    [1800, 21],
    [1880, 15],
  ],
  ramps: [
    [180, 9, 2.8, 7],
    [510, 9, 3.4, 9],
    [820, 10, 3.8, 10],
    [1120, 10, 4.3, 11],
    [1430, 11, 4.7, 12],
    [1740, 12, 5.2, 14],
  ],
  mainDecks: [
    ['box-1', 'box', 390, 14, 2.2, 0.48],
    ['flat', 'rail', 705, 13, 0.36, 0.65],
    ['down', 'rail', 989, 16, 0.32, 0.72],
    ['box-2', 'box', 1290, 18, 1.45, 0.58],
    ['kink', 'rail', 1590, 20, 0.34, 0.68],
  ],
  sideDecks: [
    ['box', 'box', 166, 17, 11.4, 1.75],
    ['starter', 'rail', 158, 19, -12, 0.38],
    ['step', 'box', 369, 14, 11, 2.1],
    ['long', 'rail', 378, 26, -12, 0.38],
    ['outer', 'box', 385, 20, -18, 1.7],
    ['rail', 'rail', 493, 18, -11.4, 0.34],
    ['wide', 'box', 496, 19, 12, 2.3],
    ['pro', 'rail', 499, 23, 18, 0.32],
    ['timber', 'box', 806, 14, -10.5, 1.55],
    ['terrace', 'rail', 979, 21, -10, 0.36],
    ['shelf', 'box', 1100, 20, -12, 1.8],
    ['high', 'rail', 1106, 17, -18, 0.34],
    ['low', 'rail', 1278, 25, -9.5, 0.38],
    ['picnic', 'box', 1289, 16, -16, 2.4],
    ['ridge', 'rail', 1415, 18, 12, 0.35],
    ['home', 'box', 1721, 18, -13, 2],
    ['last', 'rail', 1727, 21, 13, 0.38],
  ],
  rollers: [
    [58, 27, 1.65],
    [108, 24, 1.15],
    [302, 29, 2.1],
    [347, 19, 0.9],
    [450, 27, 1.55],
    [618, 23, 1.25],
    [761, 24, 1.8],
    [930, 26, 1.7],
    [1235, 25, 1.15],
    [1362, 27, 1.8],
    [1550, 22, 1.15],
    [1652, 30, 1.85],
    [1863, 23, 1.35],
  ],
  hips: [
    [119, -8],
    [280, 8],
    [444, -10],
    [757, 6.5],
    [941, -8],
    [1216, -11],
    [1364, -12],
    [1548, 8],
    [1660, -7],
    [1850, 9],
  ],
}

// Wide arcs across the bowl. Low rollers and broad boxes leave room to tuck
// from one jump to the next, with an open return from the pipe on the right.
const bluebird: Layout = {
  checkpoints: [0, 340, 625, 958, 1270, 1550],
  stations: [
    [-90, 0], [8, 0], [155, 23], [295, 23], [460, -14], [580, -14],
    [755, 16], [915, 16], [1015, 0], [1130, -13], [1245, -13],
    [1410, -4], [1490, -4], [1650, 18], [1795, 18], [1880, 0], [1990, 0],
  ],
  widths: [
    [-90, 22], [20, 22], [160, 30], [300, 30], [390, 24], [500, 29],
    [650, 21], [810, 28], [985, 23], [1140, 30], [1300, 26], [1410, 32],
    [1520, 25], [1640, 22], [1740, 30], [1880, 18],
  ],
  ramps: [
    [215, 12, 2.8, 7],
    [526, 13, 3, 8],
    [835, 12, 3.1, 8],
    [1440, 14, 3.3, 9],
    [1715, 13, 3.5, 9],
  ],
  mainDecks: [
    ['meadow', 'box', 490, 15, 2.8, 0.48],
    ['cruiser', 'box', 1175, 19, 2.6, 0.5],
  ],
  sideDecks: [
    ['starter', 'box', 195, 16, -15, 2.5],
    ['bowl', 'rail', 486, 20, 12, 0.4],
    ['home', 'box', 1696, 18, 14, 2.4],
  ],
  rollers: [[90, 34, 0.8], [380, 32, 0.9], [615, 37, 1], [997, 32, 0.9], [1340, 42, 1], [1590, 38, 1]],
  hips: [],
}

// A tight opening traverse, two steel lines in the trees and a double
// switchback below the pipe. The steeper headwall carries a kinked rail.
const razorback: Layout = {
  checkpoints: [0, 275, 625, 942, 1260, 1510],
  stations: [
    [-90, 0], [14, 0], [59, -16], [117, 6], [218, 6], [284, -18],
    [335, 3], [388, -13], [441, -13], [495, 7], [588, 7], [648, -15],
    [688, 0], [731, 0], [789, 20], [888, 20], [952, -5], [1018, -5],
    [1070, 5], [1130, -14], [1238, -14], [1306, 1], [1363, 1],
    [1422, 12], [1480, -8], [1539, 12], [1592, 12], [1656, -12],
    [1710, 8], [1830, 8], [1880, 0], [1990, 0],
  ],
  widths: [
    [-90, 12], [20, 12], [68, 8], [124, 18], [195, 18], [274, 8],
    [330, 10], [391, 15], [438, 15], [500, 20], [564, 20], [630, 8],
    [704, 10], [753, 8], [805, 16], [860, 16], [918, 8], [970, 17],
    [1060, 13], [1130, 22], [1220, 22], [1260, 14], [1320, 19], [1410, 25],
    [1465, 13], [1510, 11], [1550, 17], [1590, 17], [1652, 8], [1720, 20],
    [1800, 20], [1880, 13],
  ],
  ramps: [
    [145, 9, 3.1, 8],
    [520, 9, 3.6, 9],
    [815, 10, 4.1, 10],
    [1160, 10, 4.6, 12],
    [1740, 11, 5.2, 14],
  ],
  mainDecks: [
    ['chute', 'rail', 407, 18, 0.36, 0.72],
    ['flat', 'rail', 705, 13, 0.36, 0.65],
    ['groove', 'box', 976, 20, 1.6, 0.55],
    ['ridge', 'rail', 1324, 20, 0.34, 0.72],
    ['kink', 'rail', 1558, 20, 0.34, 0.68],
  ],
  sideDecks: [
    ['first', 'rail', 129, 18, 12, 0.36],
    ['gap', 'box', 132, 16, -12, 1.8],
    ['cross', 'box', 408, 15, 10, 1.75],
    ['lift', 'rail', 401, 23, -10, 0.34],
    ['outer', 'rail', 504, 21, -14, 0.32],
    ['bowl', 'box', 508, 17, 12, 1.8],
    ['timber', 'rail', 800, 18, -12, 0.36],
    ['entry', 'rail', 972, 19, -11, 0.34],
    ['shelf', 'box', 1140, 22, -12, 1.8],
    ['high', 'rail', 1145, 18, -18, 0.34],
    ['low', 'rail', 1318, 24, -12, 0.36],
    ['drop', 'box', 1557, 16, 11, 1.8],
    ['last', 'rail', 1724, 24, 14, 0.34],
    ['home', 'box', 1721, 17, -13, 1.9],
  ],
  rollers: [
    [51, 24, 1.4], [94, 18, 1], [269, 21, 1.6], [350, 23, 1.2],
    [467, 20, 1.2], [642, 21, 1.25], [763, 24, 1.6], [934, 22, 1.3],
    [1048, 23, 1.45], [1102, 18, 1.1], [1286, 19, 1.1], [1396, 22, 1.45],
    [1622, 25, 1.5], [1680, 20, 1.15], [1865, 22, 1.2],
  ],
  hips: [
    [86, 7], [265, -7], [328, 8], [464, -10], [645, 7], [755, -7],
    [929, 7], [1065, -10], [1276, -11], [1402, -12], [1644, -7], [1854, 10],
  ],
}

function smooth(t: number) {
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t)
}

function segment(profile: Profile, s: number) {
  let lo = 0
  let hi = profile.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (s < profile[mid][0]) hi = mid
    else lo = mid
  }
  return lo
}

function sample(profile: Profile, s: number) {
  const i = segment(profile, s)
  const from = profile[i][0], x = profile[i][1]
  const to = profile[i + 1][0], dest = profile[i + 1][1]
  return x + (dest - x) * smooth((s - from) / (to - from))
}

function layout(spec: Layout) {
  const { stations, widths, ramps, mainDecks, sideDecks } = spec
  return {
    ...spec,
    length: 1900,
    center: (s: number) => sample(stations, s),
    width: (s: number) => sample(widths, s),
    bank(s: number) {
      const i = segment(stations, s)
      const a = stations[i][0], left = stations[i][1]
      const b = stations[i + 1][0], right = stations[i + 1][1]
      return -(right - left) * Math.sin((2 * Math.PI * (s - a)) / (b - a))
    },
    jumps: ramps.map(([lip]) => lip),
    slides: [...mainDecks, ...sideDecks].map((deck) => deck[2]),
  }
}

const layouts = {
  'sundial-cut': layout(sundial),
  bluebird: layout(bluebird),
  razorback: layout(razorback),
}

export function layoutFor(id: MapId) {
  return layouts[id]
}
