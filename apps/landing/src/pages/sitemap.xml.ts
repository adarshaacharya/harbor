import type { APIRoute } from 'astro'
import { site } from '../site'

// Every page of the site, for search engines; found from the page files, so new pages join on their own.
// Ends in a slash, as the host serves them (/agents redirects to /agents/).
const pages = Object.keys(import.meta.glob('./**/*.astro'))
  .map((file) => `${file.replace(/^\./, '').replace(/(index)?\.astro$/, '').replace(/\/$/, '')}/`)
  .filter((path) => path !== '/404/')
  .sort()

export const GET: APIRoute = () =>
  new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages
      .map((path) => `  <url><loc>${new URL(path, site.url).href}</loc></url>`)
      .join('\n')}\n</urlset>\n`,
    { headers: { 'Content-Type': 'application/xml' } },
  )
