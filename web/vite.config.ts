import path from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// Builds the static site into the repo root, which GitHub Pages serves.
// Each trip is a page at <year>/<place>/index.html; add it to `input`.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  build: {
    outDir: '..',
    emptyOutDir: false,
    rollupOptions: {
      input: {
        home: path.resolve(__dirname, 'index.html'),
        naples2026: path.resolve(__dirname, '2026/naples/index.html'),
      },
    },
  },
})
