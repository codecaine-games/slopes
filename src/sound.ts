import type { Rider } from './contracts'
import type { Frame } from './feel'
import { cues, initial, type Cue, type TimedCue } from './audio/cues'
import { loadVoices, synth, type VoiceBank } from './audio/synth'

const clamp = (x: number) => Math.min(1, Math.max(0, x))
type Mix = {
  spin: number
  speed: number
  edge: number
  rail: number
  steel: boolean
  impact: number
  hit: boolean
}

// Feed both the speaker and the fixed-tick recorder with the same game events.
type Action = TimedCue | { mix: Mix | null } | { mute: boolean } | { reset: true }
function voices(ctx: BaseAudioContext, bank: VoiceBank) {
  const master = ctx.createGain()
  // Leave room for overlapping impacts before the saturator. Even a full-scale
  // input hits a ceiling below -1 dBFS, with the exact same curve on both paths.
  master.gain.value = 0.5
  const limit = ctx.createWaveShaper()
  limit.curve = Float32Array.from({ length: 8193 }, (_, i) => 0.88 * Math.tanh(2.32 * (i / 4096 - 1)))
  const output = ctx.createGain()
  master.connect(limit).connect(output).connect(ctx.destination)
  let seed = 1357
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2147483648 - 1
  const noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate)
  const samples = noise.getChannelData(0)
  for (let i = 0; i < samples.length; i++) samples[i] = random()

  const fx = synth(ctx, master, noise, bank)
  const beds: GainNode[] = []
  function layer(type: BiquadFilterType, q: number, offset: number, smoothing = 0.038, cut = false) {
    const source = ctx.createBufferSource()
    source.buffer = noise
    source.loop = true
    const tone = ctx.createBiquadFilter()
    tone.type = type
    tone.Q.value = q
    const gain = ctx.createGain()
    gain.gain.value = 0
    beds.push(gain)
    source.connect(tone).connect(gain).connect(master)
    source.start(0, offset)
    return (t: number, hz: number, volume: number) => {
      tone.frequency.setTargetAtTime(hz, t, 0.06)
      if (cut && !volume) gain.gain.setValueAtTime(0, t)
      else gain.gain.setTargetAtTime(volume, t, smoothing)
    }
  }
  const wind = layer('lowpass', 0.32, 0)
  const edge = layer('bandpass', 0.72, 1.25)
  const rail = layer('bandpass', 6, 2.17)
  const blade = layer('bandpass', 22, 3.2)
  const spin = layer('bandpass', 1.2, 0.57)
  const fuse = layer('bandpass', 2.4, 2.63, 0.016, true)
  // A short, low descending hit under a longer granular snow burst.
  const thump = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.46), ctx.sampleRate)
  const wave = thump.getChannelData(0)
  let grit = 0
  for (let i = 0; i < wave.length; i++) {
    const t = i / ctx.sampleRate
    grit += (random() - grit) * 0.29
    wave[i] =
      Math.min(1, t * 340) *
      (0.57 * Math.sin(2 * Math.PI * (107 * t - 94 * t * t)) * Math.exp(-17 * t) + grit * Math.exp(-10 * t))
  }
  function mix(t: number, now: number, frame: Mix | null) {
    const speed = frame?.speed ?? 0
    const pressure = frame?.edge ?? 0
    const scrape = frame?.rail ?? 0
    const gust = 0.92 + 0.045 * Math.sin(now * 5.3) + 0.035 * Math.sin(now * 12.9)
    wind(t, 215 + 490 * speed * gust, speed * speed * 0.49 * gust)
    edge(t, 750 + 1150 * speed + 470 * pressure, pressure * 0.36)
    rail(t, (frame?.steel ? 2420 : 1040) + speed * 530, scrape * 0.58)
    blade(t, (frame?.steel ? 3250 : 1820) + speed * 690, scrape * 0.22)
    const rotation = frame?.spin ?? 0
    spin(t, 450 + rotation * 1250, rotation * 0.37)
    if (frame?.impact) {
      const src = ctx.createBufferSource()
      const gain = ctx.createGain()
      src.buffer = thump
      src.playbackRate.value = frame.hit ? 0.78 : 1.24 - 0.27 * frame.impact
      gain.gain.value = frame.impact
      src.connect(gain).connect(master)
      fx.play(src, t, thump.duration / src.playbackRate.value, 'effect')
    }
  }
  return (t: number, now: number, action: Action) => {
    if ('mix' in action) return mix(t, now, action.mix)
    if ('cue' in action) {
      const at = Math.max(0, t + (action.at - now))
      const c = action.cue
      if (c.kind === 'fuse') fuse(at, 850 + c.level * 2700, c.level ? 0.07 + c.level * 0.3 : 0)
      else fx.cue(at, c, t)
      return
    }
    if ('mute' in action) {
      output.gain.setValueAtTime(action.mute ? 0 : 1, t)
      if (!action.mute) return
    }
    fx.stop(t)
    for (const bed of beds) bed.gain.setValueAtTime(0, t)
  }
}

export class Sound {
  private on = true
  private muted = false
  private now = 0
  private ctx?: AudioContext
  private update?: ReturnType<typeof voices>
  private bank: VoiceBank = new Map()
  private loading?: Promise<void>
  private generation = 0
  private state = initial
  private tape: { now: number; action: Action }[] = []
  private hit = false
  private impact = 0
  private riding = false

  constructor(private readonly record = false) {}

  get enabled() { return this.on }
  set enabled(value: boolean) {
    this.on = value
    if (!value) this.mute(true)
  }
  start() {
    if (!this.enabled || !window.AudioContext) return
    if (!this.ctx) {
      this.ctx = new AudioContext()
      this.update = voices(this.ctx, this.bank)
      this.loading = loadVoices(this.ctx, this.bank)
    }
    void this.ctx.resume()
  }
  private send(action: Action) {
    const { now, ctx, update } = this
    if (this.record) this.tape.push({ now, action })
    if (!ctx || !update) return
    // A context that waits for the first gesture keeps time at zero. Cues sent
    // then would all fire together on resume.
    if ('cue' in action && ctx.state !== 'running') return
    if ('cue' in action && action.cue.kind === 'voice' && !this.bank.has(action.cue.id)) {
      // First Enter starts both decode and the run. Never replay a stale call.
      const generation = this.generation
      void this.loading?.then(() => {
        if (generation === this.generation && this.now - now < 0.35) update(ctx.currentTime, now, action)
      })
    } else update(ctx.currentTime, now, action)
  }
  private mute(value: boolean) {
    if (value === this.muted) return
    this.muted = value
    this.generation++
    this.send({ mute: value })
  }
  reset() {
    this.generation++
    this.send({ reset: true })
    this.state = initial
    this.riding = this.hit = false
    this.impact = 0
  }
  frame(f: Frame) {
    this.now = f.now
    this.mute(!this.enabled || f.muted)
    const lockedTitle = f.phase === 'title' && !this.record && this.ctx?.state !== 'running'
    const { state, out } = cues((this.muted || lockedTitle) && !f.muted ? { ...f, muted: true } : f, this.state)
    this.state = state
    if (f.phase !== 'ski' && this.riding) this.mix()
    for (const item of out) this.send(item)
  }
  /** Isolate one instrument for the lab, on the current frame clock. */
  audition(cue: Cue) {
    if (!this.muted) this.send({ cue, at: this.now })
  }
  contact(force: number, crash: boolean) {
    this.impact = Math.max(this.impact, crash ? 1 : 0.17 + 0.67 * clamp(force / 11))
    this.hit ||= crash
  }
  mix(r?: Rider) {
    if (r && !this.muted && (this.ctx || this.record)) {
      const speed = clamp(r.speed / 27)
      const skid = Math.abs(Math.sin(r.yaw - Math.atan2(r.vx, r.vs)))
      const load = r.support === 'fallen' ? 1 : clamp(Math.abs(r.lean) * 0.85 + skid)
      const angle = Math.hypot(r.spin, r.flip)
      this.send({ mix: {
        speed,
        edge: r.support === 'air' || r.feature ? 0 : Math.sqrt(speed) * (0.32 + 0.84 * load),
        rail: r.feature ? Math.sqrt(speed) : 0,
        steel: r.support === 'rail',
        spin: r.support === 'air' ? clamp(angle) * (0.55 + 0.45 * Math.sin(angle)) : 0,
        impact: this.impact,
        hit: this.hit,
      } })
      this.riding = true
    } else if (this.riding) {
      this.send({ mix: null })
      this.riding = false
    }
    this.impact = 0
    this.hit = false
  }

  /** Mono signed 16-bit PCM, 44.1 kHz, starting at presentation time zero. */
  async render(seconds: number, offset = 0) {
    const ctx = new OfflineAudioContext(1, Math.ceil(seconds * 44100), 44100)
    if (this.tape.some(({ action }) => 'cue' in action && action.cue.kind === 'voice')) {
      this.loading ??= loadVoices(ctx, this.bank)
      await this.loading
    }
    const update = voices(ctx, this.bank)
    for (const { now, action } of this.tape) update(now + offset, now, action)
    const data = (await ctx.startRendering()).getChannelData(0)
    return Int16Array.from(data, sample => sample * 32767)
  }
  dispose() {
    this.generation++
    void this.ctx?.close()
  }
}
