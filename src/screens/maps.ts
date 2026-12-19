import type { Html } from '@effect/ui/html'
import { loadBest } from '../best'
import { WORDS } from '../brand'
import { layoutFor } from '../layouts'
import { currentMap, maps, type MapId } from '../maps'
import { drawTrailMap } from './trail-map'

const action = <M>(h: Html.H<M>, id: string, text: string, key: string) =>
  h.button.attr('data-action', id).children(text, h.kbd.attr('aria-hidden', 'true').children(key))

export const mapScreen = <M>(h: Html.H<M>) =>
  h.section
    .class('map-screen')
    .attr('aria-label', WORDS.maps)
    .children(
      h.div.class('map-art').children(h.canvas.attr('role', 'img').children()),
      h.div.class('map-panel').children(
        h.h2(WORDS.maps),
        h.div.class('map-list').attr('role', 'group').attr('aria-label', 'Runs').children(
          ...maps.map((map) =>
            h.button.key(map.id).attr('data-map', map.id).children(
              h.i.class('trail-' + map.shape).attr('aria-hidden', 'true').children(),
              h.strong(map.name),
              h.span(map.difficulty),
            ),
          ),
        ),
        h.div.class('map-info').attr('aria-live', 'polite').children(
          h.p.class('map-details').children(),
          h.p.class('map-best').children(),
        ),
        h.div.class('map-play').children(
          action(h, 'start', WORDS.go, 'Enter'),
          action(h, 'watch', WORDS.watch, 'B'),
        ),
        action(h, 'back', 'Back', 'Esc'),
      ),
    )

// Browsing leaves the live run and its score intact. Only a launch changes course.
export function createMapMenu(root: HTMLElement) {
  const panel = root.querySelector<HTMLElement>('.map-screen')!
  const canvas = panel.querySelector('canvas')!
  const buttons = panel.querySelectorAll<HTMLButtonElement>('[data-map]')
  const start = panel.querySelector<HTMLButtonElement>('[data-action="start"]')!
  const details = panel.querySelector<HTMLElement>('.map-details')!
  const best = panel.querySelector<HTMLElement>('.map-best')!
  let selected = currentMap
  let drawn: MapId | undefined
  function select(map: typeof currentMap) {
    selected = map
    const layout = layoutFor(map.id)
    const record = loadBest(undefined, map.id)
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.map === map.id))
    const jumps = layout.jumps.length
    const slides = layout.slides.length
    details.textContent = [
      layout.length.toLocaleString('en-US') + ' m',
      jumps + (jumps === 1 ? ' jump' : ' jumps'),
      slides + (slides === 1 ? ' slide' : ' slides'),
    ].join('   /   ')
    best.textContent = record ? 'Your best   ' + record.total.toLocaleString('en-US') : ''
    canvas.setAttribute('aria-label', map.name + ' trail map. ' + map.difficulty + '. ' + details.textContent)
    if (drawn !== map.id) {
      drawTrailMap(canvas, map.id)
      drawn = map.id
    }
  }
  return {
    get id() { return selected.id },
    open() { select(currentMap) },
    pick(id: string) {
      const map = maps.find((m) => m.id === id)
      if (map) {
        select(map)
        start.focus({ preventScroll: true })
      }
    },
    move(direction: number) {
      select(maps[(maps.indexOf(selected) + direction + maps.length) % maps.length])
      root.querySelector('canvas')!.focus({ preventScroll: true })
    },
  }
}
