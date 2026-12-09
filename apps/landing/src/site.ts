// Links the marketing site points at. The app's own address comes from the build (PUBLIC_APP_URL),
// since every install has its own; without it, "Sign in" leads to the install steps.
const repo = 'https://github.com/adarshaacharya/harbor'

export const site = {
  name: 'Harbor',
  url: 'https://getharbor.fyi',
  tagline: 'Sell while you sleep.',
  description:
    'Sell while you sleep. Harbor answers, sells, takes payment and follows up on WhatsApp, Instagram, Messenger, email and your website. You approve what matters.',
  github: repo,
  docs: `${repo}/tree/main/apps/docs`,
  selfHost: `${repo}/blob/main/apps/docs/src/content/docs/self-host/install.md`,
  licence: `${repo}/blob/main/LICENSE`,
  app: import.meta.env.PUBLIC_APP_URL || '/self-host',
  install: 'curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh',
} as const
