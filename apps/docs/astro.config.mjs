import starlight from '@astrojs/starlight'
import { defineConfig, passthroughImageService } from 'astro/config'

// The docs site: plain files, deployable anywhere (Cloudflare Pages, GitHub Pages). No native image add-on.
export default defineConfig({
  image: { service: passthroughImageService() },
  integrations: [
    starlight({
      title: 'Omnichannel',
      description: 'An open-source shop inbox where an AI sells and supports, run on your own server.',
      sidebar: [
        { label: 'For shop owners', items: [{ autogenerate: { directory: 'owners' } }] },
        { label: 'Self-hosting', items: [{ autogenerate: { directory: 'self-host' } }] },
        { label: 'For developers', items: [{ autogenerate: { directory: 'developers' } }] },
      ],
    }),
  ],
})
