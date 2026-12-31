import { defineConfig } from 'vite'
export default defineConfig({
  // Keep the 22k image index and PNGs outside the React bundle.
  publicDir: 'public',
  plugins: [
    {
      name: 'rfy-card-index',
      enforce: 'pre',
      resolveId(id) {
        if (id.endsWith('/card-images.js')) return { id: '/card-images.js', external: 'absolute' }
      },
    },
  ],
  build: {
    copyPublicDir: false,
    rolldownOptions: { output: { entryFileNames: 'app.js' } },
    modulePreload: false,
  },
})
