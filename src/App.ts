import { Component, Mount, UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Effect, Schema } from 'effect'
import { brand, COURSE, WORDS } from './brand'
import { features, kickers, LENGTH } from './course'
import { LADDER, RANKS } from './feel'
import { startGame } from './game'
import { logo } from './screens/logo'
import { mapScreen } from './screens/maps'
import { lessonScreen } from './screens/lesson'
import { help } from './input/menu'
import { presets, slots } from './input/profile'

const editor = <M>(h: Html.H<M>) =>
  h.div
    .class('pad-editor')
    .children(
      h.div
        .class('pad-title')
        .children(h.h2('Gamepad'), h.button.class('primary').attr('data-pad', 'close').children('Done')),
      h.div.class('presets').children(...presets.map((p) => h.button.attr('data-preset', p).children(p))),
      h.div
        .class('tuning')
        .children(
          ...['calibrate', 'zone', 'rumble', 'reset'].map((cmd, i) =>
            h.button.attr('data-pad', cmd).children(['Calibrate', 'Dead zone', 'Rumble', 'Defaults'][i]),
          ),
        ),
      h.p
        .class('pad-status')
        .attr('aria-live', 'polite')
        .children('Connect a controller and press a button.'),
      h.div
        .class('pad-rows')
        .children(...slots.map((i) => h.button.attr('data-slot', String(i)).children(h.span(), h.kbd()))),
      h.p.class('pad-chords').children(),
    )
const marks = <M>(h: Html.H<M>) =>
  h.span
    .class('piste')
    .attr('aria-hidden', 'true')
    .children(
      ...RANKS.map(({ id, shape, marks }) =>
        h.span
          .key(id)
          .class(shape)
          .children(...Array.from({ length: marks }, (_, i) => h.i.key(String(i)).children())),
      ),
    )

const action = <M>(h: Html.H<M>, name: 'start' | 'maps' | 'pause' | 'watch' | 'tutorial', label: string, key: string, primary = name === 'start') =>
  h.button
    .class(primary ? 'primary' : 'secondary')
    .attr('data-action', name)
    .children(
      label,
      h.kbd.attr('aria-hidden', 'true').children(key),
      primary ? h.i.class('blink').attr('aria-hidden', 'true').children() : '',
    )

const title = <M>(h: Html.H<M>) =>
  h.section
    .class('cover')
    .children(
      logo(h),
      h.p
        .class('facts')
        .children(
          COURSE,
          h.span(
            ` · ${LENGTH.toLocaleString('en-US')} m · ${kickers.length} jumps · ${features.length} slides`,
          ),
        ),
      h.div
        .class('menu')
        .children(
          action(h, 'maps', WORDS.maps, 'Enter', true),
          action(h, 'tutorial', 'Tutorial', 'T'),
          action(h, 'pause', 'Controls', 'Esc'),
        ),
      h.p.class('pad-invite').children('Gamepad · Press a button to connect'),
      h.div
        .class('personal')
        .children(
          h.span('Your best'),
          h.strong(),
          h.b.children(marks(h), h.span.class('best-rank').children()),
        ),
    )

const pause = <M>(h: Html.H<M>) =>
  h.section.class('controls').children(
    h.div
      .class('sheet')
      .children(
        h.h2('Controls'),
        h.div
          .class('actions')
          .children(
            h.button.class('primary back').attr('data-action', 'pause').children('Resume'),
            h.button.class('secondary').attr('data-action', 'restart').children('Restart'),
            h.button.class('secondary').attr('data-pad', 'open').children('Remap'),
            ...(new URLSearchParams(globalThis.location?.search).has('debug') ? [
              h.button.class('secondary').attr('data-pad', 'clips').children('Clips'),
              h.button.class('secondary').attr('data-action', 'debug').children('Graph'),
            ] : []),
            h.button.class('secondary sound').attr('data-action', 'sound').children('Sound on'),
            h.button.class('secondary').attr('data-action', 'maps').children(WORDS.maps),
          ),
        h.div.class('paused-score').children('Score ', h.strong(), ' Multiplier ', h.strong()),
        h.p.class('device-name').children('Keyboard'),
        h.div
          .class('bindings')
          .children(
            ...Object.entries(help).map(([group, rows]) =>
              h.table
                .key(group)
                .children(
                  h.thead.children(h.tr.children(h.th(group), h.th('Input'))),
                  h.tbody.children(
                    ...rows.map(([label, key]) =>
                      h.tr
                        .key(label)
                        .children(
                          h.th.attr('scope', 'row').children(label),
                          h.td(h.kbd.attr('data-key', key).children(key)),
                        ),
                    ),
                  ),
                ),
            ),
          ),
      ),
    editor(h),
    h.div
      .class('clip-check')
      .attr('tabindex', '-1')
      .children(
        h.div
          .class('clip-panel')
          .children(
            h.div
              .class('pad-title')
              .children(
                h.h2('Clip check'),
                h.button.class('primary').attr('data-pad', 'clip-back').children('Back'),
              ),
            h.p.class('clip-number').children(),
            h.div
              .class('clip-list')
              .children(...Array.from({ length: 9 }, (_, i) => h.button.key(String(i)).children())),
            h.div
              .class('clip-route')
              .attr('aria-live', 'polite')
              .children(
                h.strong.class('clip-name').children(),
                h.p.class('clip-pad').children(),
                h.p.class('clip-keys').children(),
              ),
          ),
        h.button.class('clip-camera secondary').attr('data-pad', 'camera').children('Camera'),
        h.p.class('clip-nav').children(),
      ),
    h.div
      .class('pad-prompt')
      .children(
        h.p.class('pad-step').children('Setup'),
        h.h2.class('pad-ask').children('Release all controls'),
        h.p.class('pad-cue').children('Centre the sticks.'),
        h.button.class('primary').attr('data-pad', 'cancel').children('Cancel'),
      ),
    h.p.class('pad-nav').children(''),
  )

const results = <M>(h: Html.H<M>) =>
  h.section.class('results').children(
    h.header.children(
      h.h2(WORDS.done),
      h.p.children(COURSE, ' · ', h.time(), h.span.class('bot-note').children()),
    ),
    h.div
      .class('breakdown')
      .children(
        ...Array.from({ length: 5 }, (_, i) =>
          h.div.key(String(i)).class('score-row').children(h.span(), h.s(), h.small(), h.strong()),
        ),
      ),
    h.div.class('score-total').children(h.span('Total'), h.strong.class('result-score').children()),
    h.p.class('next-rank').children(),
    h.div.class('stats').children(
      h.div.class('best-bank').children(
        'Best bank ',
        ...LADDER.map((multiplier, tier) =>
          h.strong
            .key(String(multiplier))
            .style({ color: `var(--game-tier-${tier})` })
            .children(),
        ),
      ),
      h.span.children('Top speed ', h.b()),
      h.span.children('Falls ', h.b()),
    ),
    h.div.class('rank-wash').attr('aria-hidden', 'true').children(),
    h.div.class('stamp').children(marks(h), h.span('Rank'), h.strong()),
    h.div.class('record').children(),
    h.div
      .class('actions')
      .children(action(h, 'start', WORDS.again, 'Enter'), action(h, 'watch', WORDS.watch, 'B'), action(h, 'maps', WORDS.maps, 'T')),
  )

const empty = Schema.Struct({})

// The still lab supplies a different mount, keeping the exact same markup as the game.
export function makeApp(start: typeof startGame) {
  const Game = Mount.make('Ski run', {}, (root: HTMLElement) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        root.ownerDocument.title = brand.name + ' • ' + COURSE
        return start(root)
      }),
      (dispose) => Effect.sync(dispose),
    ).pipe(Effect.as(Component.noop)),
  )
  return Html.component({
    name: 'App',
    props: empty,
    model: empty,
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      h.main
        .class('game')
        .onMount(Game())
        .children(
          h.canvas
            .attr('aria-label', COURSE + '. Press Enter to choose a map. Press Escape for controls.')
            .attr('tabindex', '0')
            .children(),
          h.div.class('loading').attr('role', 'alert').children(),
          title(h),
          mapScreen(h),
          h.section.class('hud').children(),
          lessonScreen(h),
          h.div.class('ride-hints').children(h.kbd(), h.span(), h.kbd(), h.span(), h.kbd(), h.span()),
          results(h),
          pause(h),
          h.div.class('screen-punch').attr('aria-hidden', 'true').children(),
          h.pre.class('debug').attr('hidden', '').children(),
        ),
  })
}

export const App = makeApp(startGame)
