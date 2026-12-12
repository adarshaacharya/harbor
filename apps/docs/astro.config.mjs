import starlight from '@astrojs/starlight'
import { defineConfig, passthroughImageService } from 'astro/config'
import starlightImageZoom from 'starlight-image-zoom'
import starlightLinksValidator from 'starlight-links-validator'
import starlightPageContextAction from 'starlight-page-context-action'
import starlightSidebarTopics from 'starlight-sidebar-topics'

// The docs site: plain files, deployable anywhere (Cloudflare Pages, GitHub Pages). No native image add-on.
export default defineConfig({
  site: 'https://docs.getharbor.fyi',
  image: { service: passthroughImageService() },
  // The section was /self-host/ until December 2026; old links keep working.
  redirects: {
    '/self-host/install': '/deploy/install/',
    '/self-host/server': '/deploy/server/',
    '/self-host/hosted': '/deploy/hosted/',
    '/self-host/files-and-email': '/deploy/storage/',
    '/self-host/google': '/deploy/google/',
    '/self-host/sandbox': '/deploy/sandbox/',
    '/self-host/settings': '/deploy/settings/',
    '/self-host/system': '/deploy/system/',
    '/self-host/upgrade-and-backup': '/deploy/upgrade-and-backup/',
    // Today became Home in December 2026.
    '/run/today': '/run/home/',
  },
  integrations: [
    starlight({
      title: 'Harbor',
      description: 'AI agents that sell, support customers and run your shop. Open source, on your own server.',
      // The website's header: the bare mark and a lowercase wordmark (apps/landing/src/components/Logo.astro).
      logo: { light: './src/assets/logo-light.svg', dark: './src/assets/logo-dark.svg' },
      // Link previews: the same picture as the website (made in video/src/github/Preview.tsx).
      head: [
        { tag: 'meta', attrs: { property: 'og:image', content: 'https://docs.getharbor.fyi/share.jpg' } },
        { tag: 'meta', attrs: { property: 'og:image:width', content: '1280' } },
        { tag: 'meta', attrs: { property: 'og:image:height', content: '640' } },
        { tag: 'meta', attrs: { property: 'og:image:alt', content: 'Harbor: Your shop. On autopilot.' } },
        { tag: 'meta', attrs: { name: 'twitter:image', content: 'https://docs.getharbor.fyi/share.jpg' } },
        { tag: 'link', attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' } },
      ],
      customCss: ['@fontsource-variable/geist', '@fontsource-variable/geist-mono', './src/styles/theme.css'],
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/adarshaacharya/harbor' }],
      components: {
        SocialIcons: './src/components/SocialIcons.astro',
        TableOfContents: './src/components/TableOfContents.astro',
        Footer: './src/components/Footer.astro',
      },
      editLink: { baseUrl: 'https://github.com/adarshaacharya/harbor/edit/main/apps/docs/' },
      plugins: [
        starlightImageZoom(),
        starlightLinksValidator(),
        // Copy page / Open in ChatGPT or Claude above each page's contents, plus llms.txt for AI tools.
        starlightPageContextAction({
          prompt: 'Read {url}. I want to ask questions about it.',
          layout: 'compact',
          llmsTxt: true,
          actions: { copy: true, viewMarkdown: false, chatgpt: true, claude: true, t3chat: false, scrollTop: false },
        }),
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
            label: 'Deployment',
            link: '/deploy/',
            icon: 'laptop',
            items: [
              { label: 'Start here', items: ['deploy', 'deploy/local', 'deploy/install'] },
              {
                label: 'Where to run it',
                items: [
                  'deploy/server',
                  'deploy/hetzner',
                  'deploy/digitalocean',
                  'deploy/aws',
                  'deploy/hosted',
                  'deploy/dokploy',
                  'deploy/coolify',
                ],
              },
              {
                label: 'Set it up',
                items: ['deploy/domain-and-https', 'deploy/email', 'deploy/storage', 'deploy/google', 'deploy/sandbox'],
              },
              {
                label: 'Keep it running',
                items: [
                  'deploy/upgrade-and-backup',
                  'deploy/security',
                  'deploy/system',
                  'deploy/troubleshooting',
                  'deploy/settings',
                ],
              },
            ],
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
