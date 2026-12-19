import { DT, neutral, type Controls, type MarkerTimes } from './contracts'
import { createRider, step } from './physics'
import { createMotion } from './motion'
import { createBot } from './bot'
import { Tricks } from './tricks'
import { Score } from './score'

export class Run {
  readonly rider = createRider()
  readonly score = new Score()
  readonly tricks = new Tricks()
  readonly motion
  private readonly driver = createBot()
  input = neutral()
  ticks = 0
  constructor(
    readonly demo = false,
    markers?: MarkerTimes,
  ) {
    this.motion = createMotion(markers)
  }
  tick(controls: Controls) {
    if (this.rider.finished) return
    this.input = this.demo ? this.driver(this.rider) : controls
    step(this.rider, this.input, DT)
    this.motion.step(this.rider, this.input, DT)
    this.tricks.step(this.rider, this.motion.layers)
    this.score.step(this.rider, this.tricks)
    this.ticks++
  }
}
