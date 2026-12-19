// Labels come from profile.label, lessonKeys and the help table. Longest forms
// go first so the D-pad, signed axes and calibrated hats stay in one piece.
const controller = /Hat \d+ · -?\d+\.\d+|Axis \d+(?: −| \+(?! \w))?|B\d+|(?:[LR]S|D) [←→↑↓↔↕]|[LR][BST3]|Select|Start|South|East|West|North/
const keyboard = /Shift|Space|Enter|Esc|Tab|F\d{1,2}|[A-Z0-9`←→↑↓↔↕]/
const binding = new RegExp(String.raw`(?<!\w)(${controller.source}|${keyboard.source})(?!\w)`)
const faces: Record<string, string> = { South: 'A', East: 'B', West: 'X', North: 'Y' }
const directions: Record<string, string> = {
  '←': 'left', '→': 'right', '↑': 'up', '↓': 'down', '↔': 'left or right', '↕': 'up or down',
}

function control(doc: Document, token: string, pad: boolean) {
  const icon = doc.createElement('i')
  const face = faces[token]
  const [name, arrow] = token.split(' ')
  const direction = directions[arrow] ? arrow : directions[token] ? token : ''
  const side = name[0] === 'L' ? 'Left' : 'Right'
  let kind = 'key'
  let legend = token
  let spoken = token + ' key'

  if (face) {
    kind = 'face'
    legend = face
    spoken = face + ' (' + token + ' button)'
  } else if (/^[LR][S3]$/.test(name)) {
    kind = 'stick'
    legend = name
    spoken = (name.endsWith('3') ? 'Press ' : '') + side + ' stick'
    if (direction) spoken += ' ' + directions[direction]
  } else if (direction) {
    if (name === 'D' || pad) kind = 'dpad'
    legend = ''
    spoken = kind === 'dpad' ? 'D-pad ' + directions[direction] : directions[direction] + ' arrow key'
  } else if (/^[LR][BT]$/.test(name)) {
    kind = name.endsWith('B') ? 'bumper' : 'trigger'
    spoken = side + ' ' + kind
  } else if (name === 'Select' || name === 'Start' || /^B\d+$/.test(name)) {
    kind = 'button'
    spoken = name.startsWith('B') ? 'Button ' + name.slice(1) : name + ' button'
  } else if (name === 'Hat' || name === 'Axis') {
    kind = 'axis'
    spoken = token.replace('−', 'minus').replace('+', 'plus')
  }

  icon.className = 'glyph glyph-' + kind
  icon.setAttribute('role', 'img')
  icon.setAttribute('aria-label', spoken)
  icon.dataset.legend = legend
  if (direction) icon.dataset.direction = direction
  // Keep the original binding for textContent and unstyled fallback. Avoid
  // nested spans, which are the HUD's label nodes.
  const source = doc.createElement('b')
  source.textContent = token
  icon.append(source)
  return icon
}

/** Update a prompt inside the game Mount. Keep descriptions and separators verbatim. */
export function glyph(node: HTMLElement, value: string): void {
  if (node.dataset.glyph === value) return
  node.dataset.glyph = value
  if (!value) {
    node.replaceChildren()
    return
  }

  // Only the captured (odd) parts are controls. A bare arrow in a gamepad
  // shortcut such as '↓ + South' denotes pad navigation, not a keyboard key.
  const parts = value.split(binding)
  const pad = parts.some((part, i) => i % 2 === 1 && controller.test(part))
  node.replaceChildren(...parts.map((part, i) => (i % 2 ? control(node.ownerDocument, part, pad) : part)))
}
