import { defineConfig } from 'vite'

// Builds one self-contained script that site owners embed with a <script> tag.
export default defineConfig({
  build: {
    lib: { entry: 'src/main.ts', name: 'OmnichannelWidget', formats: ['iife'], fileName: () => 'widget.js' },
    target: 'es2019',
    emptyOutDir: true,
  },
})
