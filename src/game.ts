import * as T from 'three'
import { finishBoot } from './boot'
import { createLighting } from './lighting/engine'
import { alpine, snowMaterial } from './alpine'
import { Follow } from './camera'
import { DT, type Controls } from './contracts'
import { loadBest, saveBest } from './best'
import { tally, type Best, type FeelEvent, type Frame, type Phase, type Summary, type UiEvent } from './feel'
import { createHud } from './hud'
import { bindInput, type Action } from './input'
import { ground } from './course'
import { createLens } from './lens'
import { lift } from './piste/lift'
import { buildPiste } from './piste'
import { Run } from './run'
import { activeMap, rememberMap } from './maps'
import { scenery } from './scenery'
import { createScreens } from './screens'
import { createLessonScreen } from './screens/lesson'
import { Tutorial } from './tutorial'
import { loadSkier } from './skier'
import { landmarks, sampleMotion } from './look/motion'
import { portrait, type Portrait } from './look/portrait'
import { Sound } from './sound'
import { trail } from './trail'

const params = new URLSearchParams(location.search)
const manual = params.has('capture')
const low = params.get('quality') === 'low'
const calm = params.get('motion') === 'reduced'

export function startGame(root: HTMLElement) {
  let closed = false
  let dispose = () => {}
  const error = (text: string) => {
    root.querySelector('.loading')!.textContent = text
    finishBoot(root.ownerDocument, true)
  }
  loadSkier().then(
    (skier) => {
      if (closed) {
        skier.dispose()
        return
      }
      try {
        dispose = mount(root, skier)
      } catch (e) {
        error('Could not draw the slope. Check WebGL 2 support.')
        console.error(e)
      }
    },
    () =>
      error(
        'Skier missing or unreadable. Reload the game. If this continues, check look/skier/skier.glb.',
      ),
  )
  return () => {
    closed = true
    dispose()
  }
}

function mount(root: HTMLElement, skier: Awaited<ReturnType<typeof loadSkier>>) {
  const canvas = root.querySelector('canvas')!
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: manual,
  })
  const lens = createLens(renderer, low, skier.root)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const scene = new T.Scene()
  const follow = new Follow()
  const horizon = alpine(scene, low)
  const piste = buildPiste(scene, snowMaterial())
  const forest = scenery(scene)
  const gondolas = lift(scene)
  const snow = trail(scene)
  // Older trail implementations include a painted contact shadow.
  scene.getObjectByName('Ski contact shade')?.layers.disable(0)
  const head = createHud(root, skier.clips)
  const screens = createScreens(root)
  const showLesson = createLessonScreen(root)
  let lesson: Tutorial | undefined
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  const debug = root.querySelector<HTMLElement>('.debug')!
  const sound = new Sound(manual && params.has('audio'))
  const lighting = createLighting(scene, low)
  scene.add(skier.root)
  lighting.install(skier.root, true)
  let phase: Phase = 'title',
    prior: Phase = 'title'
  let mapFrom: Phase = 'title'
  let run = new Run(false, skier.markerTimes)
  let last = 0,
    frame = 0,
    accumulator = 0,
    fps = 60,
    scale = 1,
    slow = 0
  // Review camera for look stills. Only the capture API sets it.
  let view: Portrait | null = null
  // One presentation clock drives the HUD, the screens and the sound cues.
  // It runs in every phase. Capture steps it, so a recording shows the real motion.
  let now = 0,
    finishedAt: number | null = null,
    skipped = false,
    newBest = false
  let summary: Summary | null = null
  let best: Best | null = loadBest()
  let pending: FeelEvent[] = []
  let ui: UiEvent[] = []

  function resize() {
    const w = root.clientWidth,
      h = root.clientHeight
    follow.resize(w, h)
    renderer.setPixelRatio(Math.min(1, Math.sqrt(1600000 / (w * h))) * scale)
    renderer.setSize(w, h, false)
    lens.resize(canvas.width, canvas.height)
    snow.setDepth(lens.depthCopy, follow.camera.near, follow.camera.far, lens.size)
  }
  function enter(next: Phase) {
    phase = next
    root.dataset.phase = phase
    if (phase !== 'ski') sound.mix()
    canvas.focus({ preventScroll: true })
    last = accumulator = 0
  }
  function action(a: Action) {
    if (a === 'skip' && lesson && phase === 'ski') {
      lesson.next()
      syncLesson()
      canvas.focus({ preventScroll: true })
      draw(0)
      return
    }
    if (a === 'maps' || (a === 'start' && phase === 'title')) {
      input.clear()
      input.menu.close()
      mapFrom = phase
      enter('maps')
      input.menu.maps.open()
      return
    }
    if (phase === 'maps') {
      if (a === 'back') {
        input.clear()
        enter(mapFrom)
        return
      }
      if (a === 'start' || a === 'watch') {
        const id = input.menu.maps.id
        if (id !== activeMap) {
          // The scene and terrain workers share one immutable course per load.
          const url = new URL(location.href)
          url.searchParams.delete('bot')
          url.searchParams.set('map', id)
          url.searchParams.set('launch', a)
          if (root.dataset.device === 'pad') url.searchParams.set('padLaunch', '1')
          location.replace(url)
          return
        }
        rememberMap(id)
      }
    }
    if (a === 'debug' && params.has('debug')) debug.hidden = !debug.hidden
    if (a === 'camera') follow.wide = !follow.wide
    if (a === 'sound') {
      sound.enabled = !sound.enabled
      if (sound.enabled && !manual) sound.start()
      else if (!sound.enabled) sound.mix()
      root.querySelector('.sound')!.textContent = sound.enabled ? 'Sound on' : 'Sound off'
    }
    if (a === 'start' && (phase === 'paused' || phase === 'ski')) a = 'pause'
    // The first Enter on the results skips the count. The second starts a run.
    if (
      a === 'start' &&
      phase === 'finish' &&
      summary &&
      !skipped &&
      now - (finishedAt ?? now) < tally(summary).end
    ) {
      skipped = true
      ui.push({ type: 'skip' })
      present(0)
      return
    }
    if (a === 'pause') {
      input.menu.close()
      input.clear()
      ui.push({ type: phase === 'paused' ? 'resume' : 'pause' })
      if (phase === 'paused') enter(prior)
      else {
        prior = phase
        root.querySelector('.back')!.textContent = phase === 'ski' ? 'Resume' : 'Back'
        enter('paused')
      }
    } else if (a === 'start' || a === 'watch' || a === 'restart' || a === 'tutorial') {
      input.menu.close()
      input.clear()
      ui.push({ type: 'confirm' })
      summary = finishedAt = null
      skipped = newBest = false
      best = loadBest()
      pending = []
      lesson = a === 'tutorial' || (a === 'restart' && lesson) ? new Tutorial(skier.markerTimes) : undefined
      root.dataset.tutorial = String(!!lesson)
      delete root.dataset.lesson
      run = lesson?.run ?? new Run(a === 'watch', skier.markerTimes)
      follow.reset()
      sound.reset()
      if (!manual) sound.start()
      enter('ski')
    }
    if (manual || phase !== 'ski') draw(0)
  }
  // Decode the announcer before the first run. The first gesture unlocks the output.
  const wake = () => {
    if (!manual) sound.start()
  }
  wake()
  window.addEventListener('pointerdown', wake)
  window.addEventListener('keydown', wake)
  const input = bindInput(root, () => phase, action, skier.cuts)
  const click = (e: MouseEvent) => {
    const button = (e.target as HTMLElement).closest('button')
    if (button?.dataset.map) {
      input.menu.maps.pick(button.dataset.map)
      return
    }
    if (button?.closest('.pad-editor,.pad-prompt') || button?.dataset.pad) {
      input.menu.edit(button)
      return
    }
    const a = button?.dataset.action
    if (a) action(a as Action)
  }
  root.addEventListener('click', click)
  const resized = () => {
    resize()
    draw(0)
  }
  window.addEventListener('resize', resized)
  function syncLesson() {
    if (!lesson || run === lesson.run) return
    run = lesson.run
    pending = []
    follow.reset()
  }
  function advance(count: number, controls?: Controls) {
    for (let i = 0; i < count && phase === 'ski'; i++) {
      const load = run.rider.load
      const sample = controls ?? input.tick(run.rider.support)
      if (lesson) {
        const stepped = lesson.tick(sample)
        syncLesson()
        if (!stepped) continue
      } else run.tick(sample)
      if (!run.demo && load < 1 && run.rider.load === 1) input.buzz('charge')
      const rider = run.rider
      for (const e of run.score.drain()) {
        if (lesson) continue
        pending.push(e)
        if (e.type === 'finish') {
          summary = e.summary
          finishedAt = now
          newBest = !run.demo && saveBest(e.summary)
        }
      }
      for (const e of rider.events) {
        if (e.type === 'reset') {
          follow.reset()
          // A reset can fall between draws. Clear the crash pose before
          // the next physics tick consumes the one-tick reset event.
          skier.update(rider, run.input, run.motion.layers, 0)
        }
        if (e.type === 'land' || e.type === 'crash' || e.type === 'lock') {
          const force = e.value ?? 0
          const crash = e.type === 'crash'
          if (e.type !== 'lock') {
            follow.contact(force)
            snow.impact(rider, force)
          }
          sound.contact(force, crash)
          if (!run.demo) input.buzz(e.type, force)
        }
      }
      if (!lesson && run.rider.finished) enter('finish')
    }
  }
  function present(step: number) {
    now += step
    const f: Frame = {
      now,
      dt: step,
      phase,
      prior,
      demo: run.demo,
      rider: run.rider,
      view: run.score.view(run.rider),
      events: pending,
      ui,
      summary,
      finishedAt,
      skipped,
      best,
      newBest,
      reduced: calm || Boolean(reduced?.matches),
      muted: !sound.enabled,
    }
    pending = []
    ui = []
    head.frame(f, run, { fps: manual ? 0 : fps, ...renderer.info.render })
    screens.frame(f)
    if (phase === 'ski') {
      input.menu.hints(run.rider.support, run.rider.load, run.demo || !!lesson)
      if (lesson) {
        if (root.dataset.lesson !== lesson.cue) root.dataset.lesson = lesson.cue
        showLesson(lesson.frame(input.menu.prompts))
      }
    }
    sound.frame(f)
  }
  // `dt` moves the camera and effects. `step` moves the presentation clock.
  function draw(dt: number, step = dt, still = manual) {
    const { rider: r, motion } = run
    const showTitle = phase === 'title' || (phase === 'paused' && prior === 'title')
    follow.frame(r, dt, showTitle)
    if (view) portrait(follow.camera, r, view)
    horizon(follow.camera)
    piste(r.s)
    forest(r.s)
    gondolas(r.s, r.time)
    snow.frame(r, dt)
    skier.update(r, run.input, motion.layers, dt)
    lighting.update(follow.camera, dt)
    lens.draw(scene, follow.camera, dt, still)
    present(step)
    if (!debug.hidden) debug.append('\n' + lens.counts.describe())
    if (phase === 'ski') sound.mix(lesson?.waiting ? undefined : r)
  }
  const checkCamera = new T.PerspectiveCamera(40, 1, 0.1, follow.camera.far)
  const checkHead = skier.root.getObjectByName('Head')
  const focus = new T.Vector3()
  let checkName = '',
    elapsed = 0
  function inspectClip(dt: number) {
    const check = input.menu.check
    const cut = check.cut
    if (!cut) {
      if (checkName) {
        checkName = ''
        draw(0)
      }
      return
    }
    // The selected cut loops on the same model with its ordinary locks.
    // No tick, physics, tally, course timer or bot input is consumed here.
    elapsed = checkName === cut.name ? elapsed + dt : 0
    if (elapsed > cut.duration + 0.45) elapsed = 0
    checkName = cut.name
    const r = sampleMotion(
      skier,
      cut.id,
      cut.side,
      Math.min(elapsed, cut.duration),
      cut.id === 'carve_left' ? cut.side * 0.6 : 0,
    )
    const camera = checkCamera,
      w = root.clientWidth,
      h = root.clientHeight
    const a = Math.PI * (0.85 + check.angle * 0.5)
    // A side fall can carry the helmet almost two metres from the skis.
    // Keep both ends of the rider in the uncovered part of the frame.
    const down = r.support === 'fallen' || cut.id === 'get_up_side' || cut.id === 'slide_pop_up_left'
    const reach = (down ? 5.5 : 4.2) * Math.max(1, ((w < h ? 0.84 : 1.45) * h) / w)
    camera.position.set(r.x + reach * Math.sin(a), r.y + 1.35, -r.s + reach * Math.cos(a))
    if (down && checkHead) {
      checkHead.getWorldPosition(focus).lerp(skier.root.position, 0.6)
      camera.lookAt(focus.x, r.y + 0.55, focus.z)
    } else camera.lookAt(r.x, r.y + 0.8, -r.s)
    camera.setViewOffset(w, h, w < h ? 0 : -0.21 * w, w < h ? 0.23 * h : 0, w, h)
    horizon(camera)
    piste(r.s)
    forest(r.s)
    gondolas(r.s, r.time)
    lighting.update(camera, dt)
    lens.draw(scene, camera, dt, manual)
  }
  function animate(now: number) {
    const elapsed = last ? (now - last) * 0.001 : 0
    last = now
    input.poll()
    const dt = Math.min(elapsed, 0.12)
    if (phase === 'ski') {
      accumulator += dt
      const steps = Math.floor(accumulator / DT)
      accumulator -= steps * DT
      advance(steps)
      if (elapsed > 0) fps = T.MathUtils.damp(fps, 1 / elapsed, 2, dt)
      if (fps < 50 && scale > 0.68) slow += dt
      else slow = 0
      if (slow > 2.5) {
        scale *= 0.88
        resize()
        slow = 0
      }
      draw(dt)
    } else if (phase === 'title') draw(dt)
    else {
      if (phase === 'paused') inspectClip(dt)
      present(dt)
    }
    if (phase !== 'paused') checkName = ''
    frame = requestAnimationFrame(animate)
  }
  resize()
  root.dataset.map = activeMap
  enter('title')
  draw(0)
  const launch = params.get('launch')
  if (launch === 'start' || launch === 'watch') {
    const url = new URL(location.href)
    url.searchParams.delete('launch')
    url.searchParams.delete('padLaunch')
    history.replaceState(history.state, '', url)
    input.poll(params.has('padLaunch') ? 'pad' : 'keyboard')
    action(launch === 'start' ? 'restart' : 'watch')
    if (!manual) draw(0)
    rememberMap(activeMap)
  } else if (params.has('bot')) action('watch')
  root.dataset.ready = 'true'
  finishBoot(root.ownerDocument, manual || calm)
  if (!manual) frame = requestAnimationFrame(animate)
  else {
    Object.assign(window, {
      skiCapture: {
        poll: input.poll,
        // Sample without drawing between the requested contact sheet frames.
        motion(
          id: string,
          side: number,
          elapsed: number,
          angle: number | 'chase' | null,
          lean = 0,
          travelSpeed?: number,
        ) {
          const r = sampleMotion(skier, id, side, elapsed, lean, travelSpeed)
          if (angle !== null) {
            follow.reset()
            follow.frame(r, 0, false)
            const camera = follow.camera
            if (angle !== 'chase') {
              camera.position.set(r.x + 3.8 * Math.sin(angle), r.y + 1.25, -r.s + 3.8 * Math.cos(angle))
              camera.lookAt(r.x, r.y + (r.support === 'fallen' ? 0.45 : 0.8), -r.s)
              camera.fov = 41
              camera.updateProjectionMatrix()
            }
            horizon(camera)
            piste(r.s)
            forest(r.s)
            gondolas(r.s, r.time)
            lighting.update(camera, 0)
            lens.draw(scene, camera, 0, true)
          }
          return { clip: skier.clip, ...landmarks(skier.root) }
        },
        // Fixed close cameras for look stills. Pass null to return to the chase view.
        view(next: Portrait | null) {
          view = next
          if (!next) follow.reset()
          draw(0)
        },
        // Start from the left deck to inspect wall physics without a full approach.
        pipe() {
          action('restart')
          Object.assign(run.rider, {
            x: 24,
            s: 1060,
            y: ground(24, 1060),
            vx: 6,
            vs: 13,
            speed: Math.hypot(6, 13),
            checkpoint: 3,
          })
          follow.reset()
          draw(0)
        },
        async audio(seconds: number, offset = 0) {
          const pcm = await sound.render(seconds, offset)
          const reader = new FileReader()
          const data = new Promise<string>((resolve, reject) => {
            reader.onload = () => resolve(String(reader.result).split(',')[1])
            reader.onerror = () => reject(reader.error)
          })
          reader.readAsDataURL(new Blob([pcm.buffer]))
          return data
        },
        // Step the presentation clock without the simulation: title, pause and results.
        present(seconds: number) {
          if (phase === 'title') draw(seconds)
          else {
            if (phase === 'paused') inspectClip(seconds)
            present(seconds)
          }
          return { phase, now, clip: skier.clip }
        },
        advance(ticks: number, controls?: Controls) {
          if (!controls) input.poll()
          // Lesson prompts can freeze the skier or start a fresh run. Count
          // requested clock steps separately from the current run's ticks.
          let elapsed = 0
          const trace = []
          let rendered = 0
          if (ticks > 100) follow.reset()
          while (elapsed < ticks && phase === 'ski') {
            advance(1, controls)
            elapsed++
            const r = run.rider
            if (r.events.length) trace.push({ tick: run.ticks, s: r.s, events: r.events.slice() })
            if (elapsed > ticks - 100 && elapsed < ticks && elapsed - rendered >= 2) {
              rendered = elapsed
              follow.frame(r, 2 * DT, false)
              skier.update(r, run.input, run.motion.layers, 2 * DT)
              snow.frame(r, 2 * DT)
            }
          }
          // A two-tick step drives live 60 Hz replays and the performance harness.
          // Settle sparse seeks and stills without advancing the simulation.
          draw(Math.min(elapsed - rendered, 2) * DT, elapsed * DT, ticks !== 2)
          const r = run.rider
          return {
            phase,
            ticks: run.ticks,
            s: r.s,
            speed: r.speed,
            x: r.x,
            y: r.y,
            yaw: r.yaw,
            spin: r.spin,
            flip: r.flip,
            grab: r.grab,
            lean: r.lean,
            support: r.support,
            feature: r.feature?.id,
            falls: run.score.falls,
            slides: run.score.slides,
            score: run.score.total,
            now,
            trace,
            wide: follow.wide,
            clip: skier.clip,
            channels: run.motion.layers,
            history: run.motion.history,
            ...renderer.info.render,
            passes: lens.counts.passes,
          }
        },
      },
    })
  }
  return () => {
    cancelAnimationFrame(frame)
    root.removeEventListener('click', click)
    window.removeEventListener('resize', resized)
    input.dispose()
    window.removeEventListener('pointerdown', wake)
    window.removeEventListener('keydown', wake)
    head.dispose()
    screens.dispose()
    sound.dispose()
    Reflect.deleteProperty(window, 'skiCapture')
    lighting.dispose()
    skier.dispose()
    const materials = new Set<T.Material>(),
      geometries = new Set<T.BufferGeometry>()
    scene.traverse((obj) => {
      if (obj instanceof T.Mesh || obj instanceof T.Points || obj instanceof T.Line) {
        geometries.add(obj.geometry)
        for (const m of [obj.material].flat()) materials.add(m)
        if (obj instanceof T.InstancedMesh) obj.dispose()
      }
      if (obj instanceof T.DirectionalLight) obj.dispose()
    })
    for (const m of materials) m.dispose()
    for (const geo of geometries) geo.dispose()
    lens.dispose()
    renderer.dispose()
  }
}
