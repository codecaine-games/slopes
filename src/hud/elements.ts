import { WORDS } from '../brand'
import { LADDER } from '../feel'
import { RULES } from '../score'

export function write(el: HTMLElement, text: string) {
  if (el.textContent !== text) el.textContent = text
}

export function opacity(el: HTMLElement, amount: number) {
  const value = String(amount)
  if (el.style.opacity !== value) el.style.opacity = value
}

export function state(el: HTMLElement, key: string, value: string) {
  if (el.dataset[key] !== value) el.dataset[key] = value
}

const format = new Intl.NumberFormat('en-US')
export const points = (n: number) => format.format(n)

/** Kanit digits vary in width even with tabular-nums. Reserve cells from the right,
 * so a leading digit or a comma never shifts the lower places during a roll. */
function digits(parent: HTMLElement) {
  const cells = Array.from({ length: 12 }, (_, i) => {
    const cell = document.createElement('span')
    if (i % 4 === 0) cell.className = 'hud-comma'
    parent.append(cell)
    return cell
  })
  let last = -1
  return (n: number) => {
    if (n === last) return
    last = n
    const text = points(n).padStart(cells.length)
    for (let i = 0; i < cells.length; i++) write(cells[i], text[i] === ' ' ? '' : text[i])
  }
}

/** Build once inside the game's Mount. Frame data only ever goes into text nodes. */
export function elements(section: HTMLElement) {
  section.replaceChildren()
  section.innerHTML = `
    <div class="hud-embers" aria-hidden="true">
      <i></i><i></i><i></i><i></i>
    </div>
    <div class="hud-punch"></div>
    <div class="hud-header">
      <div class="hud-peak">
        <div class="hud-blaze"><div class="hud-streak"></div></div>
        <div class="hud-fire"></div>
        <div class="hud-flash"></div>
        <div class="hud-score hud-display hud-digits"></div>
        <svg class="hud-icon" viewBox="0 0 48 56" aria-hidden="true">
          <path d="M26 4 46 50H2Z" stroke-width="5" stroke-linejoin="round"/>
          <path class="hud-snowcap" d="M26 10 34 29 27 25 22 32 20 26 15 30Z"/>
        </svg>
        <div class="hud-burst"></div>
      </div>
      <div class="hud-run">
        <span class="hud-burning"></span>
        <div class="hud-tip"><span class="hud-marker"></span></div>
      </div>
      <div class="hud-gate hud-label"></div>
      <div class="hud-controls">
        <time class="hud-clock hud-display time"></time>
        <button class="hud-pause" type="button" data-action="pause" aria-label="Pause and controls"></button>
      </div>
      <div class="hud-bot hud-label">Bot run</div>
    </div>
    <div class="hud-speed">
      <span class="hud-velocity velocity hud-display"></span>
      <span class="hud-label">km/h</span>
      <div class="hud-track">
        <div class="hud-speed-bar"></div>
        <span class="hud-target" style="left:${RULES.hotSpeed}%"><span class="hud-label">Hot</span></span>
      </div>
    </div>
    <div class="hud-banner">
      <div class="hud-headline">
        <div class="hud-rays"></div>
        <div class="hud-call hud-display"></div>
      </div>
      <div class="hud-value hud-display"></div>
      <div class="hud-hot hud-label"></div>
    </div>
    <div class="hud-cluster">
      <div class="hud-balance balance"><div class="hud-needle needle"></div></div>
      <div class="hud-trick">
        <div class="hud-tags hud-label"><span class="hud-quality"></span><span class="hud-fresh"></span></div>
        <div class="hud-line hud-display">
          <span class="hud-rotation"></span><span class="hud-name"></span><span class="hud-points"></span>
        </div>
      </div>
      <div class="hud-pack">
        <div class="hud-pips" aria-hidden="true">${LADDER.map(() => '<i></i>').join('')}</div>
        <div class="hud-column">
          <div class="hud-charge hud-display hud-digits"></div>
          <div class="hud-label">${WORDS.charge}</div>
        </div>
        <div class="hud-multiplier hud-display">
          <span class="hud-times">×</span><span class="hud-factor"><span></span><span></span></span>
          <div class="hud-sweep" aria-hidden="true"><div class="hud-heat"></div></div>
        </div>
        <div class="hud-column">
          <div class="hud-risk hud-display hud-digits"></div>
          <div class="hud-label">${WORDS.atRisk}</div>
        </div>
      </div>
    </div>`
  const get = (name: string) => section.querySelector<HTMLElement>('.hud-' + name)!
  const writeScore = digits(get('score'))
  const writeCharge = digits(get('charge'))
  const writeRisk = digits(get('risk'))
  return {
    section, embers: get('embers'), streak: get('streak'), fire: get('fire'), speed: get('speed'),
    pips: [...get('pips').children] as HTMLElement[],
    factors: [...get('factor').children] as HTMLElement[],
    pieces: [...section.querySelectorAll<HTMLElement>('.hud-pack .hud-digits span, .hud-times, .hud-factor span')],
    rays: get('rays'), peak: get('peak'), writeCharge, writeRisk, writeScore,
    score: get('score'), flash: get('flash'), burst: get('burst'),
    burning: get('burning'), tip: get('tip'), marker: get('marker'), gate: get('gate'),
    clock: get('clock'), bot: get('bot'), velocity: get('velocity'), bar: get('speed-bar'),
    banner: get('banner'), call: get('call'), value: get('value'), hot: get('hot'), punch: get('punch'),
    cluster: get('cluster'), balance: get('balance'), needle: get('needle'), trick: get('trick'),
    rotation: get('rotation'), name: get('name'), line: get('line'), points: get('points'), quality: get('quality'), fresh: get('fresh'),
    pack: get('pack'), charge: get('charge'),
    multiplier: get('multiplier'), factor: get('factor'), sweep: get('sweep'), heat: get('heat'),
  }
}

export type Nodes = ReturnType<typeof elements>
