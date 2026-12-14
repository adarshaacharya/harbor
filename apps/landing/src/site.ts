// Links the marketing site points at. The app's own address comes from the build (PUBLIC_APP_URL),
// since every install has its own; without it, "Sign in" leads to the install steps.
const repo = 'https://github.com/adarshaacharya/harbor'

export const site = {
  name: 'Harbor',
  url: 'https://getharbor.fyi',
  tagline: 'Your shop. On autopilot.',
  description: 'Your shop. On autopilot. AI agents that sell, support, and run your shop.',
  github: repo,
  contact: 'contact@getharbor.fyi',
  // The maker. A link left empty is not shown.
  author: {
    name: 'Adarsha',
    site: 'https://adarsha.dev',
    youtube: 'https://www.youtube.com/@ad4rsha',
    linkedin: 'https://www.linkedin.com/in/adarshaacharya/',
  },
  docs: 'https://docs.getharbor.fyi',
  // The film on YouTube (its id), shown on the home page.
  film: '7JCPg9UoZTg',
  // The 45-minute walkthrough, on its own docs page.
  walkthrough: 'https://docs.getharbor.fyi/start/walkthrough/',
  // The walkthrough on YouTube (its id), for links that start at a chapter.
  walkthroughVideo: '2HQQhNH0Scw',
  // Every Get started button: the fastest way to try it, on your own computer.
  getStarted: 'https://docs.getharbor.fyi/deploy/local/',
  licence: `${repo}/blob/main/LICENSE`,
  app: import.meta.env.PUBLIC_APP_URL || '/self-host',
  install: 'curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh',
} as const
