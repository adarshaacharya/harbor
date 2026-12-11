import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  // The API server's port, from the repo's .env (PORT), so it can move off 3000.
  const api = `localhost:${loadEnv(mode, fileURLToPath(new URL('../..', import.meta.url)), '').PORT || 3000}`
  return {
    plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true }), react(), tailwindcss()],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': `http://${api}`,
        '/webhooks': `http://${api}`,
        '/uploads': `http://${api}`,
        // The shop's public pages, so they open on the web app's address in development too.
        '^/s/': `http://${api}`,
        '^/tools': `http://${api}`,
        '^/invoice/': `http://${api}`,
        // Share links to saved reports' files.
        '^/f/': `http://${api}`,
        '^/statement/': `http://${api}`,
        '/widget-wordpress.zip': `http://${api}`,
        '/ws': { target: `ws://${api}`, ws: true },
      },
    },
  }
})
