import { defineConfig } from 'vite'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { packGraph } from './src/motion/pack-graph.ts'

export default defineConfig({
  base: './',
  envPrefix: ['VITE_', 'EFFECT_UI_'],
  build: {
    target: 'es2022',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'core', test: /three[\/]build[\/]three.core/ },
            { name: 'renderer', test: /three[\/]build[\/]three.module/ },
            { name: 'ui', test: /node_modules[\/](@effect|effect)[\/]/ },
          ],
        },
      },
    },
  },
  plugins: [
    {
      name: 'runtime-motion-graph',
      enforce: 'pre',
      apply: 'build',
      resolveId(id) {
        if (id.endsWith('/data/graph.json')) return '\0motion-graph'
      },
      async load(id) {
        if (id !== '\0motion-graph') return
        const path = resolve('src/data/graph.json')
        this.addWatchFile(path)
        const graph = JSON.parse(await readFile(path, 'utf8'))
        const packed = graph.schema === 2
        const ref = this.emitFile({
          type: 'asset',
          name: 'motion.json',
          source: JSON.stringify(packed ? packGraph(graph) : graph),
        })
        return `
          import {unpackGraph} from '/src/motion/pack-graph.ts'
          const res = await fetch(import.meta.ROLLUP_FILE_URL_${ref})
          if (!res.ok) throw Error('Missing motion graph')
          const data = await res.json()
          export default ${packed ? 'unpackGraph(data)' : 'data'}
        `
      },
    },
  ],
})
