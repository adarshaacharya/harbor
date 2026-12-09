import tailwindcss from '@tailwindcss/vite'
import { defineConfig, passthroughImageService } from 'astro/config'

// The marketing site: plain static files, deployable anywhere. No native image add-on.
export default defineConfig({
  image: { service: passthroughImageService() },
  vite: { plugins: [tailwindcss()] },
})
