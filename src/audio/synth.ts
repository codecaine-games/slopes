import { LOSS } from '../feel'
import { priority, stepSpacing, stepTicks, ticksPerSecond, titleInterval, type Cue, type Voice } from './cues'

export type VoiceBank = Map<string, AudioBuffer>

/** The manifest contains only assets present at build time. No request for absent lines. */
export async function loadVoices(ctx: BaseAudioContext, bank: VoiceBank) {
  const files = import.meta.glob<string>('./voice/*.mp3', { eager: true, query: '?url&no-inline', import: 'default' })
  await Promise.all(Object.entries(files).map(async ([path, url]) => {
    try {
      const response = await fetch(url)
      if (!response.ok) return
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer())
      bank.set(path.slice('./voice/'.length, -4), buffer)
    } catch {
      // Optional audio. A bad file must not silence the other lines or the synth.
    }
  }))
}

type Group = 'title' | 'riser' | 'pulse' | 'roll' | 'cash' | 'effect' | 'voice'
type Playing = { src: AudioScheduledSourceNode; group: Group; end: number }
const scale = [0, 2, 4, 5, 7, 9, 11, 12]
// Accent notes reinforce the third, sixth and seventh steps. Balance the
// fundamental against them so even the unaccented steps grow in energy.
const stepGain = [0, 0.24, 0.28, 0.296, 0.35, 0.38, 0.405, 0.45]
const note = (halfSteps: number) => 392 * 2 ** (halfSteps / 12)

export function synth(ctx: BaseAudioContext, bus: AudioNode, noise: AudioBuffer, bank: VoiceBank) {
  const playing = new Set<Playing>()
  let line: { id: Voice; end: number } | undefined

  // stop() also cancels sources whose start time is still in the future.
  function stop(at: number, group?: Group) {
    for (const item of playing) {
      if (group && item.group !== group) continue
      if (item.end > at) {
        item.src.stop(at)
        item.end = at
      }
      // Keep a future stop cancellable until its actual boundary.
      if (item.end <= ctx.currentTime) playing.delete(item)
    }
    if (!group || group === 'voice') line = undefined
  }
  function play(src: AudioScheduledSourceNode, at: number, duration: number, group: Group) {
    const end = at + duration
    playing.add({ src, group, end })
    src.start(at)
    src.stop(end)
  }

  function strike(src: AudioScheduledSourceNode, output: AudioNode, at: number, length: number, volume: number, group: Group) {
    const gain = ctx.createGain()
    output.connect(gain).connect(bus)
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(volume, at + 0.002)
    gain.gain.exponentialRampToValueAtTime(volume * 0.002, at + length)
    play(src, at, length, group)
  }
  function tone(at: number, hz: number, length: number, volume: number, end = hz, type: OscillatorType = 'sine', group: Group = 'effect') {
    const src = ctx.createOscillator()
    src.type = type
    src.frequency.setValueAtTime(hz, at)
    src.frequency.exponentialRampToValueAtTime(end, at + length * 0.65)
    strike(src, src, at, length, volume, group)
  }
  function burst(at: number, hz: number, length: number, volume: number, group: Group = 'effect') {
    const src = ctx.createBufferSource()
    src.buffer = noise
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = hz
    filter.Q.value = 0.9
    strike(src, src.connect(filter), at, length, volume, group)
  }
  function sweep(t: number, duration: number, group: 'title' | 'riser') {
    const title = group === 'title'
    const src = ctx.createBufferSource()
    src.buffer = noise
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.Q.value = 2.8
    filter.frequency.setValueAtTime(title ? 1480 : 370, t)
    filter.frequency.exponentialRampToValueAtTime(title ? 2520 : 3280, t + duration)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(title ? 0.072 : 0.52, t + duration * (title ? 0.46 : 0.96))
    gain.gain.linearRampToValueAtTime(0, t + duration)
    src.connect(filter).connect(gain).connect(bus)
    play(src, t, duration, group)
  }
  function boom(at: number, size: number, big: boolean) {
    const power = 0.45 + size * 0.55
    tone(at, 134, 0.47, power * 0.81, 43)
    if (big) tone(at + 0.036, 61, 0.73 + size * 0.8, power * 0.53, 31)
    burst(at, 2260, 0.155, 0.89 * power)
    burst(at + 0.018, 390, 0.61 + 0.46 * size, 1.14 * power)
  }
  function voice(at: number, id: Voice) {
    const buffer = bank.get(id)
    if (!buffer) return
    if (line && line.end > at) {
      if (priority(id) <= priority(line.id)) return
      stop(at, 'voice')
    }
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.value = 0.85
    src.connect(gain).connect(bus)
    play(src, at, buffer.duration, 'voice')
    line = { id, end: at + buffer.duration }
  }

  function cue(t: number, c: Cue, now: number) {
    for (const item of playing) if (item.end <= now) playing.delete(item)
    switch (c.kind) {
      case 'voice':
        voice(t, c.id)
        break
      case 'title':
        sweep(t, titleInterval * 1.18, 'title')
        tone(t, 78, 0.74, 0.086, 59, 'sine', 'title')
        burst(t + 0.31, 2310, 0.095, 0.047, 'title')
        burst(t + 0.38, 1890, 0.05, 0.036, 'title')
        break
      case 'end-title':
        stop(t, 'title')
        break
      case 'start':
        tone(t, 118, 0.42, 0.45, 51)
        for (const [i, n] of [0, 7, 14, 19].entries()) {
          tone(t + i * 0.075, note(n), 0.32, 0.23, note(n), 'triangle')
          tone(t + i * 0.075, note(n - 12), 0.24, 0.14)
        }
        break
      case 'pop':
        tone(t, [640, 711, 590][c.variation], 0.078, 0.18, [265, 294, 247][c.variation])
        break
      case 'knock':
        burst(t, 485, 0.14, 0.66)
        tone(t, 220, 0.14, 0.21, 141, 'triangle')
        break
      case 'chime':
        for (const [i, n] of [[19, 24], [21, 24], [19, 26]][c.variation].entries()) {
          const at = t + i * [0.088, 0.077, 0.097][c.variation]
          tone(at, note(n), 0.26, 0.13)
          tone(at, note(n) * 2.02, 0.13, 0.042)
        }
        break
      case 'step': {
        // Dry pitched clicks sit below the charge ticks. Leave a gap before
        // the sustained scale note, even at the fastest five-click pickup.
        const count = stepTicks(c.tier)
        for (let i = 0; i < count; i++) {
          tone(t + i * stepSpacing, 1050 + 55 * i, 0.019, 0.18, 770, 'triangle')
        }
        const at = t + count * stepSpacing
        const hz = note(scale[c.tier])
        const accent = [3, 6, 7].includes(c.tier)
        const length = accent ? 0.54 : 0.35
        tone(at, hz, length, stepGain[c.tier], hz, 'triangle')
        tone(at + 0.01, hz * 2, length * 0.69, 0.1 + c.tier * 0.006)
        if (accent) {
          tone(at + 0.054, hz * 1.5, 0.28, 0.12)
          tone(at + 0.096, hz, 0.38, c.tier === 7 ? 0.23 : 0.13)
        }
        break
      }
      case 'roll': {
        // The finish bank can still be rolling as the first tally row starts.
        const group = c.track === 'cash' ? 'cash' : 'roll'
        stop(t, group)
        const base = { charge: 1580, cash: 1170, row: 820 + (c.row ?? 0) * 140, total: 980 }[c.track]
        for (let i = 0; i < c.duration * ticksPerSecond; i++) {
          const dt = i / ticksPerSecond
          const hz = base * (1 + 0.89 * dt / c.duration)
          tone(t + dt, hz, 0.023, c.track === 'charge' ? 0.078 : 0.13, hz * 0.94, 'sine', group)
        }
        break
      }
      case 'pulse': {
        if (!c.tier) stop(t, 'pulse')
        const i = c.beat % 16
        if (c.tier && i % 4 === 0) {
          // When the bass drops out too, leave a little more of the kick.
          const idle = c.tier >= 5 ? 0.32 : 0.25
          tone(t, 105, 0.2, 0.124 * (idle + (1 - idle) * c.energy), 52, 'sine', 'pulse')
        }
        if (c.energy === 0) break
        if (c.tier >= 3 && i % 4 === 2) burst(t, 3420, 0.08, 0.14 * c.energy, 'pulse')
        if (c.tier >= 5 && (i % 4 === 2 || i === 15)) {
          const hz = note(i === 10 ? -17 : -24)
          tone(t, hz, 0.18, 0.105 * c.energy, hz, 'triangle', 'pulse')
        }
        if (c.tier >= 7 && i % 2 === 1) {
          const hz = note([0, 7, 10, 14, 12, 7, 3, 7][i >> 1])
          tone(t, hz, 0.12, 0.058, hz, 'triangle', 'pulse')
        }
        break
      }
      case 'gate': {
        const hz = c.hot ? 1175 : 784
        tone(t, hz, 0.13, 0.21)
        tone(t + 0.065, hz * 1.5, 0.16, 0.19)
        break
      }
      case 'latch':
        stop(t, 'pulse')
        stop(t, 'roll')
        burst(t, 1840, 0.029, 0.45)
        tone(t, 420, 0.027, 0.14, 190)
        break
      case 'bank':
        boom(t, Math.min(1, Math.log1p(c.amount / 1000) / Math.log(51)), c.amount >= 20000)
        break
      case 'snap':
        burst(t, 2880, 0.062, 0.64)
        tone(t, 1490, 0.13, 0.21, 1370)
        tone(t, 2570, 0.095, 0.16, 2450)
        break
      case 'lost':
        stop(t, 'pulse')
        stop(t, 'roll')
        tone(t, 171, 0.19, 0.43, 53)
        tone(t, 617, 0.92, 0.26, 42, 'triangle')
        tone(t, 438, 0.82, 0.18, 33)
        burst(t, 740, 0.59, 0.45)
        break
      case 'scatter': {
        // Uneven, shrinking glass fragments after the freeze. Keep the
        // middle of the voice band open as the announcer comes in.
        const shards = [2870, 3520, 2320, 3160, 2500, 3710]
        for (const [i, hz] of shards.entries()) {
          const fraction = (i / shards.length) ** 1.4
          const at = t + fraction * LOSS.shatter
          const gain = 0.12 * (1 - fraction)
          tone(at, hz, LOSS.shatter * 0.21, gain, hz * 0.91)
          burst(at, hz, LOSS.shatter * 0.08, gain * 1.4)
        }
        break
      }
      case 'bonus':
        tone(t, 2410, 0.097, 0.17, 3020)
        break
      case 'hit':
        tone(t, 196 + c.row * 31, 0.19, 0.32, 97 + c.row * 18, 'triangle')
        burst(t, 1960, 0.092, 0.32)
        break
      case 'total-hit':
        tone(t, 151, 0.39, 0.57, 60)
        tone(t, 784, 0.21, 0.17, 392, 'triangle')
        burst(t, 910, 0.16, 0.66)
        break
      case 'riser':
        sweep(t, c.duration, 'riser')
        break
      case 'stamp':
        boom(t, 1, true)
        tone(t, 392, 0.48, 0.24, 196, 'triangle')
        break
      case 'best':
        for (const [i, n] of [0, 4, 7, 12, 16, 19].entries()) {
          tone(t + i * 0.1, note(n), 0.54, 0.25, note(n), 'triangle')
          tone(t + i * 0.1, note(n - 12), 0.36, 0.19)
        }
        break
      case 'confirm':
        stop(t, 'title')
        burst(t, 2950, 0.092, 0.64)
        burst(t + 0.023, 590, 0.34, 0.73)
        tone(t, 195, 0.26, 0.38, 78)
        tone(t + 0.018, 480, 0.21, 0.22, 1580, 'triangle')
        break
      case 'pause':
      case 'resume': {
        const hz = c.kind === 'pause' ? 790 : 498
        tone(t, hz, 0.13, 0.195)
        tone(t + 0.063, c.kind === 'pause' ? 498 : 790, 0.2, 0.19)
        break
      }
      case 'skip':
        stop(t, 'riser')
        stop(t, 'roll')
        stop(t, 'cash')
        tone(t, 525, 0.13, 0.21, 1490, 'triangle')
        break
      case 'move':
        tone(t, 927, 0.07, 0.12)
        break
    }
  }
  return { cue, stop, play }
}
