import type { Html } from '@effect/ui/html'
import { brand } from '../brand'

// Each step drops 7% of the cap height of the display face.
export const logo = <M>(h: Html.H<M>) =>
  h.h1.class('logo ' + brand.logo).attr('aria-label', brand.name).children(
    ...Array.from(brand.name.toUpperCase(), (letter, i) =>
      h.span.key(String(i)).attrs({ 'aria-hidden': 'true', 'data-letter': letter })
        .style({ top: `${i * 0.046}em` }).children(letter),
    ),
    h.svg.class('ski-tracks')
      .attrs({ viewBox: '0 0 400 54', 'aria-hidden': 'true', fill: 'none', 'stroke-linecap': 'round' })
      .children(
        h.path.class('tracks-shadow').attr('d', tracks),
        h.path.class('tracks-cut').attr('d', tracks),
        h.path.class('spray').attr('d', 'M354 32Q369 20 382 19L364 29 393 27 370 35 387 40 359 38Z'),
        h.circle.attrs({ cx: '387', cy: '16', r: '3' }),
        h.circle.attrs({ cx: '396', cy: '23', r: '1.8' }),
        h.circle.attrs({ cx: '375', cy: '14', r: '1.6' }),
        h.g.class('snowball').children(
          h.path.attr('d', 'M-7 8 19 4 18 11Z'),
          h.circle.attrs({ cx: '18', cy: '7', r: '7.5' }),
        ),
      ),
  )

const tracks = 'M10 9 C115 5 265 47 362 30 M10 17 C115 13 265 55 362 38'
