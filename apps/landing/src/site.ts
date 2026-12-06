// Links the marketing site points at. The app's own address comes from the build (PUBLIC_APP_URL),
// since every install has its own; without it, "Get started" leads to the install steps.
const repo = 'https://github.com/adarshaacharya/omnichannel'

export const site = {
  name: 'Moss',
  description:
    'Free, open-source AI agents for shops. They sell on WhatsApp, Instagram, Messenger, email and your website, and do the work after the sale.',
  github: repo,
  docs: `${repo}/tree/main/apps/docs`,
  selfHost: `${repo}/blob/main/apps/docs/src/content/docs/self-host/install.md`,
  licence: `${repo}/blob/main/LICENSE`,
  app: import.meta.env.PUBLIC_APP_URL || '#start',
  install: 'curl -fsSL https://raw.githubusercontent.com/adarshaacharya/omnichannel/main/scripts/install.sh | sh',
} as const
