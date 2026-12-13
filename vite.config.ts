import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Two pages: the student exam page (index.html) and the invigilator window (admin.html).
export default defineConfig({
  root: 'ui',
  base: './',
  plugins: [react()],
  build: {
    outDir: resolve(__dirname, 'dist/ui'),
    emptyOutDir: true,
    // Lab PCs often run old browsers.
    target: ['es2019', 'chrome79', 'firefox78', 'edge88', 'safari13'],
    rollupOptions: { input: { index: resolve(__dirname, 'ui/index.html'), admin: resolve(__dirname, 'ui/admin.html') } },
  },
})
