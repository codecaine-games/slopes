import { currentMap } from './maps'

// Starts in the document, before the game module waits for the mountain textures.
// Resource sizes only estimate the download. Only the first draw completes the bar.
let observer: PerformanceObserver | undefined
export function showProgress() {
  const boot = document.getElementById('boot')
  const label = boot?.querySelector('.boot-label span')
  if (label && new URLSearchParams(location.search).has('launch')) label.textContent = currentMap.name
  if (!boot || !globalThis.PerformanceObserver?.supportedEntryTypes?.includes('resource')) return
  let bytes = 0
  observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries() as PerformanceResourceTiming[])
      bytes += entry.encodedBodySize || 0
    boot.style.setProperty('--loaded', String(Math.min(0.94, 0.025 + bytes / 38_000_000)))
  })
  // Older implementations can expose resource entries but reject buffered mode.
  try {
    observer.observe({ type: 'resource', buffered: true })
  } catch {
    observer.disconnect()
  }
}

export function bootFailed(error: unknown) {
  observer?.disconnect()
  console.error(error)
  const status = document.querySelector('#boot .boot-load')
  if (!status) return
  const retry = document.createElement('a')
  retry.href = location.href
  retry.textContent = 'Retry'
  status.replaceChildren('Could not load the slope. ', retry)
}

export function finishBoot(doc: Document, instant: boolean) {
  observer?.disconnect()
  const boot = doc.getElementById('boot')
  if (!boot) return
  if (instant || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    boot.remove()
    return
  }
  boot.style.setProperty('--loaded', '1')
  boot.inert = true
  const fade = boot.animate({ opacity: [1, 0] }, { duration: 160, easing: 'ease-out' })
  fade.onfinish = fade.oncancel = () => boot.remove()
}
