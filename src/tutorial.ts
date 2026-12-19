import { DT, neutral, skiEvent, type Controls, type MarkerTimes } from './contracts'
import { checkpoints, features, ground, kickers } from './course'
import type { lessonKeys } from './input/lesson'
import { Run } from './run'

const drills = ['speed', 'turns', 'brake', 'grab', 'spin', 'flip', 'rail'] as const
type Drill = typeof drills[number]
type Cue = 'speed' | 'left' | 'right' | 'brake' | 'charge' | 'release' | 'approach' | 'grab' |
  'open' | 'spin' | 'flip' | 'straighten' | 'swap' | 'ride' | 'land' | 'pass' | 'retry' | 'done'
type Keys = ReturnType<typeof lessonKeys> & { skip: string }
const ramp = kickers[0]
const rail = features.find(f => f.kind === 'rail')!
const turn = 2 * Math.PI
const first: Record<Drill, Cue> = {
  speed: 'speed', turns: 'left', brake: 'brake', grab: 'charge', spin: 'approach', flip: 'approach', rail: 'approach',
}
const praise: Record<Drill, string> = {
  speed: 'Up to speed', turns: 'Clean turns', brake: 'Good stop', grab: 'Safety landed',
  spin: '360 landed', flip: 'Flip landed', rail: 'Rail cleared',
}

// Each drill uses the live physics and the player's mapped inputs. Wait at
// the decision points so reading the prompt never costs a jump or a rail.
export class Tutorial {
  run: Run
  cue: Cue = 'speed'
  waiting = true
  private index = 0
  private elapsed = 0
  private progress = 0

  constructor(private markers?: MarkerTimes) {
    this.run = new Run(false, markers)
  }

  private get drill() {
    return drills[this.index]
  }

  private show(cue: Cue) {
    this.cue = cue
    this.elapsed = this.progress = 0
  }

  private place() {
    this.run = new Run(false, this.markers)
    const r = this.run.rider
    if (this.drill === 'speed') return
    if (this.drill === 'turns' || this.drill === 'brake') {
      r.speed = r.vs = 10
      return
    }
    const deck = this.drill === 'rail'
    const s = deck ? rail.start - 16 : ramp.lip - 23
    const x = deck ? rail.x(s) : ramp.x
    const speed = deck ? 12 : 19
    Object.assign(r, {
      x, s, speed, vs: speed, y: ground(x, s), checkpoint: checkpoints.findLastIndex(gate => gate <= s),
      pitch: Math.atan((ground(x, s + 0.1) - ground(x, s - 0.1)) / 0.2),
    })
  }

  next() {
    if (this.cue === 'done') return
    if (this.index === drills.length - 1) return this.show('done')
    this.index++
    if (this.drill === 'turns' || this.drill === 'brake') {
      // A skipped speed drill still leaves room to practise braking.
      const r = this.run.rider
      if (r.speed < 8) r.speed = r.vs = 10
    } else this.place()
    this.show(first[this.drill])
  }

  private waitFor(input: Controls) {
    const c = neutral()
    switch (this.cue) {
      case 'done': return
      case 'pass':
      case 'retry':
        this.elapsed += DT
        if (this.elapsed >= 0.85) {
          if (this.cue === 'pass') this.next()
          else {
            this.place()
            this.show(first[this.drill])
          }
        }
        return
      case 'approach':
      case 'speed':
        if (this.run.rider.support !== 'snow') return c
        if (!input.tuck) return
        c.tuck = true
        c.tuckDepth = input.tuckDepth ?? 1
        break
      case 'left':
      case 'right':
        if (input.steer * (this.cue === 'left' ? -1 : 1) < 0.35) return
        c.steer = input.steer
        break
      case 'brake':
        if (!input.brake || (input.brakeDepth ?? 1) < 0.5) return
        c.brake = true
        c.brakeDepth = input.brakeDepth ?? 1
        break
      case 'charge':
        if (!input.jump) return
        c.jump = true
        break
      case 'release':
        if (input.jump || input.cancelJump) return
        break
      case 'grab':
        if (input.grab !== 'safety') return
        c.grab = input.grab
        break
      case 'open':
        if (input.grab) return
        this.show('land')
        break
      case 'spin':
      case 'flip':
        if (input[this.cue] < 0.55) return
        c[this.cue] = input[this.cue]
        break
      case 'straighten':
        if (Math.abs(input.spin) > 0.15 || Math.abs(input.flip) > 0.15) return
        this.show('land')
        break
      case 'swap':
        if (!input.swap) return
        c.swap = true
        break
    }
    return c
  }

  tick(input: Controls) {
    const r = this.run.rider
    r.events.length = 0
    const c = this.waitFor(input)
    this.waiting = !c
    if (!c) return false
    this.run.tick(c)
    this.elapsed += DT
    if (r.support === 'fallen' || skiEvent(r, 'reset') || this.elapsed > 7) {
      this.show('retry')
      return true
    }
    switch (this.cue) {
      case 'speed':
        this.progress = r.speed * 3.6 / 40
        if (this.progress >= 1) this.show('pass')
        break
      case 'left':
      case 'right':
        this.progress = this.elapsed / 0.38
        if (this.progress >= 1) this.show(this.cue === 'left' ? 'right' : 'pass')
        break
      case 'brake':
        this.progress = 1 - r.speed / 15
        if (r.speed < 0.5) this.show('pass')
        break
      case 'charge':
        this.progress = r.load
        if (r.s >= ramp.lip - 3) this.show('release')
        break
      case 'release':
      case 'approach':
        if (this.drill === 'rail') {
          this.progress = (r.s - rail.start + 16) / 20
          if (r.feature === rail && r.s > rail.start + 4) this.show('swap')
          else if (r.s > rail.end) this.show('retry')
        } else {
          this.progress = (r.s - ramp.lip + 23) / 23
          if (r.support === 'air' && r.airTime >= 0.15)
            this.show(this.drill === 'spin' ? 'spin' : this.drill === 'flip' ? 'flip' : 'grab')
        }
        break
      case 'grab':
        this.progress = this.elapsed / 0.48
        if (this.progress >= 1) this.show('open')
        break
      case 'spin':
      case 'flip': {
        const angle = r[this.cue]
        const coast = this.cue === 'spin' ? 0.64 : 0.52
        this.progress = angle / turn
        if (angle >= turn - coast) this.show('straighten')
        break
      }
      case 'swap':
        if (skiEvent(r, 'swap')) this.show('ride')
        break
      case 'ride':
        this.progress = (r.s - rail.start) / (rail.end - rail.start)
        if (skiEvent(r, 'exit')) this.show('land')
        break
      case 'land':
        this.progress = 1
        if (skiEvent(r, 'land')) this.show('pass')
        break
    }
    return true
  }

  frame(k: Keys) {
    const cue = (title: string, key: string, hint: string) => ({
      index: this.index + 1, total: drills.length, title, key, hint, skip: k.skip, pause: k.pause,
      fill: ['done', 'pass', 'straighten', 'open', 'release'].includes(this.cue) ? 1 : Math.max(0, Math.min(1, this.progress)),
      complete: this.cue === 'done',
    })
    switch (this.cue) {
      case 'speed': return cue('Build speed', k.speed, 'Hold to reach 40 km/h.')
      case 'left': return cue('Carve left', k.left, 'Hold left to lean into the turn.')
      case 'right': return cue('Carve right', k.right, 'Switch edges. Hold right.')
      case 'brake': return cue('Brake', k.brake, 'Hold until the skis stop.')
      case 'charge': return cue('Load a jump', k.jump, 'Hold until you reach the red line.')
      case 'release': return cue('Pop off the lip', k.jump, 'Release jump now.')
      case 'grab': return cue('Safety grab', k.grab, 'Hold to grab the ski beside your boot.')
      case 'open': return cue('Let go', k.grab, 'Release the ski before landing.')
      case 'approach': return this.drill === 'rail'
        ? cue('Ride the rail', k.speed, 'Hold speed. Aim straight at the steel.')
        : cue(this.drill === 'spin' ? 'Set up a 360' : 'Set up a flip', k.speed, 'Hold speed to take the ramp.')
      case 'spin': return cue('Spin right', k.spin, 'Hold until you face downhill again.')
      case 'flip': return cue('Backflip', k.flip, 'Hold through one full flip.')
      case 'straighten': return cue('Line up', this.drill === 'spin' ? k.spin : k.flip, 'Let go of the rotation to land.')
      case 'swap': return cue('Swap your lead', k.swap, 'Tap to switch feet on the rail.')
      case 'ride': return cue('Stay balanced', '', 'Keep the skis centred to ride out.')
      case 'land': return cue('Touch down', '', 'Keep the skis straight. Land on both feet.')
      case 'pass': return cue(praise[this.drill], '', 'Lesson complete')
      case 'retry': return cue('Try again', '', 'Back to the start of this drill.')
      case 'done': return cue('Ready to ride', k.confirm, 'Chain tricks. Cross a gate to bank the points.')
    }
  }
}
