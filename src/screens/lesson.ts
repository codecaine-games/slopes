import type { Html } from '@effect/ui/html'
import { WORDS } from '../brand'
import { state, write } from '../hud/elements'
import { glyph } from '../input/glyphs'

type LessonFrame = {
  index: number
  total: number
  title: string
  key: string
  hint: string
  fill: number
  complete: boolean
  skip: string
  pause: string
}

const action = <M>(h: Html.H<M>, id: string, label: string) =>
  h.button
    .class(id === 'maps' ? 'primary' : 'lesson-shortcut')
    .attr('type', 'button')
    .attr('data-action', id)
    .children(label, h.kbd.attr('aria-hidden', 'true').children())

export const lessonScreen = <M>(h: Html.H<M>) =>
  h.section.class('lesson').attr('aria-label', 'Tutorial').children(
    h.div.class('lesson-card').children(
      h.div.class('lesson-cue').attr('aria-live', 'polite').attr('aria-atomic', 'true').children(
        h.div.class('lesson-step').children('Tutorial ', h.span()),
        h.h2(),
        h.kbd.class('lesson-key').children(),
        h.p(),
      ),
      action(h, 'maps', WORDS.maps),
      h.div.class('lesson-track').attr('role', 'progressbar').attr('aria-label', 'Lesson progress').children(h.i()),
    ),
    h.div.class('lesson-actions').children(action(h, 'skip', 'Skip'), action(h, 'pause', 'Pause')),
  )

function prompt(node: HTMLElement, value: string) {
  if (node.dataset.glyph !== value) glyph(node, value)
}

// The game Mount owns the nodes. Keep the continuously changing meter outside the live cue.
export function createLessonScreen(root: HTMLElement) {
  const lesson = root.querySelector<HTMLElement>('.lesson')!
  const at = (selector: string) => lesson.querySelector<HTMLElement>(selector)!
  const step = at('.lesson-step span')
  const title = at('h2')
  const key = at('.lesson-key')
  const hint = at('p')
  const maps = at('[data-action="maps"] kbd')
  const skip = at('[data-action="skip"] kbd')
  const pause = at('[data-action="pause"] kbd')
  const track = at('.lesson-track')
  const bar = at('.lesson-track i')
  let lastFill: number | undefined

  return (frame: LessonFrame) => {
    state(lesson, 'complete', String(frame.complete))
    write(step, frame.index + ' / ' + frame.total)
    write(title, frame.title)
    prompt(key, frame.complete ? '' : frame.key)
    write(hint, frame.hint)
    prompt(maps, frame.complete ? frame.key : '')
    prompt(skip, frame.skip)
    prompt(pause, frame.pause)
    if (lastFill !== frame.fill) {
      lastFill = frame.fill
      bar.style.transform = 'scaleX(' + frame.fill + ')'
      const percent = String(Math.round(frame.fill * 100))
      if (track.getAttribute('aria-valuenow') !== percent) track.setAttribute('aria-valuenow', percent)
    }
  }
}
