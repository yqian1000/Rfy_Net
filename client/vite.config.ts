import images from './public/card-images.ts'
import { existsSync, readFileSync } from 'node:fs'
import { cardVersion, webpPath } from './web/card-paths.ts'
import { defineConfig } from 'vite'
export default defineConfig({
  // Keep the 22k image index and PNGs outside the React bundle.
  publicDir: 'public',
  plugins: [
    {
      name: 'rfy-card-index',
      enforce: 'pre',
      generateBundle() {
        const root = new URL('./public/', import.meta.url)
        const manifest = new URL('../artifacts/webp/versions.json', import.meta.url)
        const generated = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')) : {}
        const versioned: Record<string, string> = {}
        for (const [id, path] of Object.entries(images)) {
          const version = cardVersion(new URL(path.slice(1), root))
          const src = generated[path] === version ? webpPath(path, 360) : path
          versioned[id] = src + '?v=' + version
        }
        this.emitFile({
          type: 'asset',
          fileName: 'card-images.js',
          source: 'export default ' + JSON.stringify(versioned),
        })
      },
      resolveId(id) {
        if (id.endsWith('/card-images.ts')) return { id: '/card-images.js', external: 'absolute' }
      },
    },
  ],
  build: {
    copyPublicDir: false,
    rolldownOptions: { output: { entryFileNames: 'app.js' } },
    modulePreload: false,
  },
})
