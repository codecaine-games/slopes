import * as T from 'three'
import { range } from './granite'
import { distant, east, west } from './scenery/rock/assets'
import { foothills } from './foothills'
import { sky } from './lighting/sky'
import { sunDir as sun } from './lighting/sun'

// Image load resolves before WebP decoding. Start the large panorama tiles
// while the skier loads rather than at the first synchronous WebGL upload.
for (const tile of [distant, east, west]) {
  const image = tile.image as HTMLImageElement | null
  void image?.decode?.().catch(() => undefined)
}

export function snowMaterial() {
  const snow = new T.MeshStandardMaterial({ color: 0xf9fcff, roughness: 0.62 })
  snow.userData.lookKind = 'snow'
  snow.userData.groomed = true
  return snow
}

export function alpine(scene: T.Scene, low: boolean) {
  scene.background = new T.Color(0xb9c9e0)
  const panorama = new T.Group()
  const near = range(false, sun)
  const far = range(true, sun)
  const valley = foothills()
  panorama.add(sky(low), near, far, valley)
  scene.add(panorama)
  return (camera: T.Camera) => {
    panorama.position.copy(camera.position)
    // Compress the kilometre-scale approach to fit the camera's far plane.
    // Each range retains its own apparent distance during the descent.
    const { x, y, z } = camera.position
    near.position.set(-x, -0.069 * y - 25, -0.095 * z - 85)
    far.position.set(-x, -0.038 * y - 10, -0.058 * z - 30)
    valley.position.set(-x, -0.039 * y, -0.064 * z - 60)
  }
}
