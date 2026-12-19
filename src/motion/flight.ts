import type { Controls, Rider } from '../contracts'

export const G = 9.81
export const flightGravity = (r: Rider) => r.airGravity ?? G

// There is time for a new inversion well after leaving a big kicker.
export const canFlip = (r: Rider) =>
  r.airTime <= (r.rampArc?.flipUntil ?? 0.23) || Math.abs(r.flip) > 0.02

export function flightAxis(r: Rider, input: Controls) {
  if (input.roll) return input.spin ? 'cork' : 'lincoln'
  if (input.flip && canFlip(r)) {
    if (input.spin) return input.flip > 0 ? 'rodeo' : 'misty'
    return input.flip > 0 ? 'backflip' : 'frontflip'
  }
  return input.spin ? 'upright' : null
}
