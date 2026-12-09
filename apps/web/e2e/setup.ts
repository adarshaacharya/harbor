import { execSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium, type FullConfig } from '@playwright/test'

const root = new URL('../../..', import.meta.url).pathname
const run = (dir: string, script: string) =>
  execSync(`npx tsx --env-file=${root}.env ${script}`, { cwd: `${root}${dir}`, stdio: 'inherit' })

/** Sample posting and AI's day data and the test owner, then one sign-in kept for every test. */
export default async function setup(config: FullConfig) {
  run('packages/posts', 'scripts/demo.ts')
  run('apps/server', 'scripts/ai-day-demo.ts')
  const owner = execSync(`npx tsx --env-file=${root}.env scripts/e2e-owner.ts`, {
    cwd: `${root}apps/server`,
    encoding: 'utf8',
  })
  process.stdout.write(owner)
  const shopId = owner.match(/E2E_SHOP=(\S+)/)?.[1]
  const baseURL = config.projects[0]?.use.baseURL ?? 'http://localhost:5173'
  mkdirSync(new URL('./.auth', import.meta.url), { recursive: true })
  const browser = await chromium.launch()
  const page = await browser.newPage({ baseURL })
  await page.goto('/sign-in')
  await page.getByLabel('Email').fill('e2e-owner@harbor.test')
  await page.getByLabel('Password').fill(process.env.E2E_PASSWORD ?? 'e2e-owner-local-only')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/sign-in'), { timeout: 20_000 })
  // Every test works in the dev shop, even when the test owner has others (copy-to-shop makes one).
  if (shopId)
    await page.request.post('/api/auth/organization/set-active', {
      data: { organizationId: shopId },
      headers: { origin: new URL(baseURL).origin },
    })
  await page.context().storageState({ path: new URL('./.auth/owner.json', import.meta.url).pathname })
  await browser.close()
}
