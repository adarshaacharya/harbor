import starlight from '@astrojs/starlight'
import { defineConfig, passthroughImageService } from 'astro/config'
import starlightImageZoom from 'starlight-image-zoom'
import starlightLinksValidator from 'starlight-links-validator'
import starlightSidebarTopics from 'starlight-sidebar-topics'

// The docs site: plain files, deployable anywhere (Cloudflare Pages, GitHub Pages). No native image add-on.
export default defineConfig({
  site: 'https://docs.getharbor.fyi',
  image: { service: passthroughImageService() },
  integrations: [
    starlight({
      title: 'Harbor',
      description: 'An open-source shop inbox where an AI sells and supports, run on your own server.',
      logo: { src: './src/assets/logo.svg' },
      customCss: ['@fontsource-variable/geist', '@fontsource-variable/geist-mono', './src/styles/theme.css'],
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/adarshaacharya/harbor' }],
      editLink: { baseUrl: 'https://github.com/adarshaacharya/harbor/edit/main/apps/docs/' },
      plugins: [
        starlightImageZoom(),
        starlightLinksValidator(),
        // Three readers, three sidebars: someone running a shop, someone installing it, someone changing the code.
        starlightSidebarTopics([
          {
            label: 'Run your shop',
            link: '/start/quick-start/',
            icon: 'open-book',
            items: [
              { label: 'Start', items: [{ autogenerate: { directory: 'start' } }] },
              { label: 'Channels', items: [{ autogenerate: { directory: 'channels' } }] },
              { label: 'Sell', items: [{ autogenerate: { directory: 'sell' } }] },
              { label: 'Your AI team', items: [{ autogenerate: { directory: 'team' } }] },
              { label: 'Run the shop', items: [{ autogenerate: { directory: 'run' } }] },
              { label: 'Grow', items: [{ autogenerate: { directory: 'grow' } }] },
              { label: 'Connect', items: [{ autogenerate: { directory: 'connect' } }] },
            ],
          },
          {
            label: 'Self-hosting',
            link: '/self-host/install/',
            icon: 'laptop',
            items: [{ label: 'Self-hosting', items: [{ autogenerate: { directory: 'self-host' } }] }],
          },
          {
            label: 'Developers',
            link: '/developers/run-locally/',
            icon: 'seti:json',
            items: [{ label: 'Developers', items: [{ autogenerate: { directory: 'developers' } }] }],
          },
        ]),
      ],
    }),
  ],
})
