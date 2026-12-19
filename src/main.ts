import '@codecaine-ai/design-system/fonts.css'
import '@codecaine-ai/design-system/tokens-dark-first.css'
import '@codecaine-ai/design-system/layout.css'
import './style.css'
import { BrowserHost } from '@effect/ui/html'
import { Effect, Layer } from 'effect'
import { App } from './App'
const app = BrowserHost.mount(App, {}, document.getElementById('root')!)
Layer.launch(app).pipe(Effect.runFork)
